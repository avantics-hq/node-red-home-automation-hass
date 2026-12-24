"""Fixtures: a node channel published over MQTT discovery, as the 8.0 nodes publish it."""

from __future__ import annotations

from collections.abc import Callable

import pytest

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er
from pytest_homeassistant_custom_component.common import MockConfigEntry

from custom_components.node_red_home_automation.const import (
    CONF_BASE_TOPIC,
    CONF_CHANNEL,
    CONF_DEVICE_ID,
    CONF_NODE_IDENTIFIER,
    DOMAIN,
)

HEATING_ROLES = {
    "mode_control": "select",
    "target": "number",
    "mode": "sensor",
    "boost": "binary_sensor",
    "boost_minutes_left": "sensor",
    "end_boost": "button",
    "last_reported": "sensor",
    "reporting": "binary_sensor",
    "next_schedule_change": "sensor",
}
HOT_WATER_ROLES = {
    "mode_control": "select",
    "mode": "sensor",
    "boost": "binary_sensor",
    "end_boost": "button",
    "cylinder_temperature": "sensor",
    "ready": "binary_sensor",
}


# A theatre state contract's entities, as 8.2 publishes them under the area ID scheme.
THEATRE_ROLES = {
    "activity": "select",
    "current": "sensor",
    "phase": "sensor",
    "availability": "sensor",
    "failure": "sensor",
    "display_health": "sensor",
    "avr_health": "sensor",
    "source_health": "sensor",
    "lighting_health": "sensor",
    "backlighting_health": "sensor",
    "slo_breach": "binary_sensor",
}


@pytest.fixture(autouse=True)
def auto_enable_custom_integrations(enable_custom_integrations: None) -> None:
    """Load integrations from custom_components."""


@pytest.fixture
def expected_lingering_timers() -> bool:
    """The mocked MQTT client never closes its socket, so MQTT's one-second misc
    timer outlives each test. It is Home Assistant's, not this integration's:
    the harness warns and cancels it instead of failing."""
    return True


@pytest.fixture
def mqtt_entry(hass: HomeAssistant, mqtt_mock) -> ConfigEntry:
    """The mocked MQTT integration's entry, which owns the discovered devices."""
    return hass.config_entries.async_entries("mqtt")[0]


NodeChannelFactory = Callable[[str, str, dict[str, str]], dr.DeviceEntry]


@pytest.fixture
def node_channel(hass: HomeAssistant, mqtt_entry: ConfigEntry) -> NodeChannelFactory:
    """Create a node channel device and its entities, as MQTT discovery would."""

    def create(node: str, channel: str, roles: dict[str, str]) -> dr.DeviceEntry:
        identifier = f"nrha_{node}_{channel}"
        device = dr.async_get(hass).async_get_or_create(
            config_entry_id=mqtt_entry.entry_id,
            identifiers={("mqtt", identifier)},
            name=f"{node} {'Heating' if channel == 'heating' else 'Hot water'}",
        )
        registry = er.async_get(hass)
        for role, platform in roles.items():
            registry.async_get_or_create(
                platform,
                "mqtt",
                f"{identifier}_{channel}_{role}",
                device_id=device.id,
                config_entry=mqtt_entry,
                suggested_object_id=f"{node}_{channel}_{role}",
            )
        return device

    return create


@pytest.fixture
def theatre_device(hass: HomeAssistant, mqtt_entry: ConfigEntry) -> Callable[[str], dr.DeviceEntry]:
    """Create a theatre controller device and its entities, as the state contract's discovery would."""

    def create(area: str) -> dr.DeviceEntry:
        device = dr.async_get(hass).async_get_or_create(
            config_entry_id=mqtt_entry.entry_id,
            identifiers={("mqtt", f"nodered_{area}_theatre")},
            name=f"{area.title()} Theatre Controller",
        )
        registry = er.async_get(hass)
        for role, platform in THEATRE_ROLES.items():
            registry.async_get_or_create(
                platform, "mqtt", f"{area}_theatre_{role}", device_id=device.id, config_entry=mqtt_entry,
                suggested_object_id=f"{area}_theatre_{role}",
            )
        return device

    return create


@pytest.fixture
def channel_entry(hass: HomeAssistant) -> Callable[[dr.DeviceEntry, str, str], MockConfigEntry]:
    """A set-up channel config entry for a node channel device."""

    def create(device: dr.DeviceEntry, channel: str, base_topic: str) -> MockConfigEntry:
        identifier = next(i for d, i in device.identifiers if d == "mqtt")
        entry = MockConfigEntry(
            domain=DOMAIN,
            unique_id=identifier,
            title=device.name,
            data={
                CONF_DEVICE_ID: device.id,
                CONF_NODE_IDENTIFIER: identifier,
                CONF_CHANNEL: channel,
                CONF_BASE_TOPIC: base_topic,
            },
        )
        entry.add_to_hass(hass)
        return entry

    return create
