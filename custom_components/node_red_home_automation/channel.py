"""Find a node channel's devices, entities and topics in Home Assistant's registries.

A channel is a heating or hot water channel of a heating node, found by its
device identifier, or a theatre state contract, found by its activity select.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .const import (
    CHANNEL_THEATRE,
    CONF_BASE_TOPIC,
    CONF_CHANNEL,
    CONF_DEVICE_ID,
    CONF_NODE_IDENTIFIER,
    NODE_IDENTIFIER,
    THEATRE_ACTIVITY_ROLE,
    THEATRE_ACTIVITY_SUFFIX,
)

MODE_SET_SUFFIX = "/mode/set"
MODE_STATE_SUFFIX = "/mode/state"


@dataclass(frozen=True)
class NodeDevice:
    """A node channel published over MQTT discovery."""

    device_id: str
    name: str
    node_identifier: str
    channel: str


@callback
def node_identifier(device: dr.DeviceEntry) -> tuple[str, str] | None:
    """The device's nrha identifier and channel, or None for any other device."""
    for domain, identifier in device.identifiers:
        if domain == "mqtt" and (match := NODE_IDENTIFIER.match(identifier)):
            return identifier, match["channel"]
    return None


@callback
def theatre_prefix(hass: HomeAssistant, device_id: str) -> str | None:
    """The unique_id prefix of a theatre's entities, from its activity select; None for any other device."""
    for entry in er.async_entries_for_device(er.async_get(hass), device_id):
        if entry.platform == "mqtt" and entry.domain == "select" and entry.unique_id.endswith(THEATRE_ACTIVITY_SUFFIX):
            return entry.unique_id.removesuffix(THEATRE_ACTIVITY_ROLE)
    return None


@callback
def _mqtt_identifier(device: dr.DeviceEntry) -> str | None:
    return next((identifier for domain, identifier in device.identifiers if domain == "mqtt"), None)


@callback
def node_devices(hass: HomeAssistant) -> list[NodeDevice]:
    """Every heating, hot water and theatre device in the device registry, sorted by name."""
    found: list[NodeDevice] = []
    for device in dr.async_get(hass).devices:
        if (ident := node_identifier(device)) is not None:
            found.append(NodeDevice(device.id, device.name_by_user or device.name or ident[0], ident[0], ident[1]))
        elif (identifier := _mqtt_identifier(device)) is not None and theatre_prefix(hass, device.id) is not None:
            found.append(NodeDevice(device.id, device.name_by_user or device.name or identifier, identifier, CHANNEL_THEATRE))
    return sorted(found, key=lambda d: d.name.casefold())


@callback
def channel_roles(hass: HomeAssistant, device_id: str, identifier: str, channel: str) -> dict[str, str]:
    """Map each role the node publishes for this channel to its entity id.

    A role is the unique_id after the channel's prefix ("<identifier>_<channel>_",
    or a theatre's "<area>_theatre_"), so renaming an entity id does not break
    the mapping.
    """
    prefix = theatre_prefix(hass, device_id) if channel == CHANNEL_THEATRE else f"{identifier}_{channel}_"
    if prefix is None:
        return {}
    roles: dict[str, str] = {}
    for entry in er.async_entries_for_device(er.async_get(hass), device_id):
        if entry.platform == "mqtt" and entry.unique_id.startswith(prefix):
            roles[entry.unique_id.removeprefix(prefix)] = entry.entity_id
    return roles


def _topic_base(topic: Any, suffix: str) -> str | None:
    if isinstance(topic, str) and topic.endswith(suffix) and len(topic) > len(suffix):
        return topic.removesuffix(suffix)
    return None


@callback
def derive_base_topic(hass: HomeAssistant, device_id: str, identifier: str, channel: str) -> str | None:
    """The channel's base topic, read from its mode control's MQTT discovery data.

    Uses the MQTT integration's debug information, which is not a stable public
    API; returns None when it is unavailable so the caller can ask instead.
    """
    mode_control = channel_roles(hass, device_id, identifier, channel).get("mode_control")
    if mode_control is None:
        return None
    try:
        from homeassistant.components.mqtt import debug_info  # noqa: PLC0415

        info = debug_info.info_for_device(hass, device_id)
    except (ImportError, KeyError, AttributeError):
        return None
    for entity in info.get("entities", []):
        if entity.get("entity_id") != mode_control:
            continue
        payload = entity.get("discovery_data", {}).get("payload") or {}
        if base := _topic_base(payload.get("command_topic"), MODE_SET_SUFFIX):
            return base
        for subscription in entity.get("subscriptions", []):
            if base := _topic_base(subscription.get("topic"), MODE_STATE_SUFFIX):
                return base
    return None


def valid_base_topic(topic: str) -> bool:
    """A concrete MQTT topic prefix: not empty, no wildcards, no trailing slash."""
    return bool(topic) and not any(c in topic for c in "#+") and not topic.endswith("/") and topic == topic.strip()


@callback
def channel_summary(hass: HomeAssistant, entry: ConfigEntry) -> dict[str, Any]:
    """One configured channel as the card sees it."""
    data = entry.data
    return {
        "entry_id": entry.entry_id,
        "title": entry.title,
        "device_id": data[CONF_DEVICE_ID],
        "channel": data[CONF_CHANNEL],
        # A theatre has none: the card sends its requests through the node's activity select.
        "base_topic": data.get(CONF_BASE_TOPIC),
        "entities": channel_roles(hass, data[CONF_DEVICE_ID], data[CONF_NODE_IDENTIFIER], data[CONF_CHANNEL]),
    }
