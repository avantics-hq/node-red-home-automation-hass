"""Node-RED Home Automation: controls and cards for the Node-RED Home Automation nodes."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import probatio

from homeassistant.components import mqtt, websocket_api
from homeassistant.components.websocket_api.connection import ActiveConnection
from homeassistant.components.websocket_api.decorators import websocket_command
from homeassistant.components.http.server import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.typing import ConfigType

from .channel import channel_summary
from .const import (
    ATTR_MINUTES,
    ATTR_MODE,
    ATTR_REQUEST_ID,
    ATTR_TEMPERATURE,
    CHANNEL_HEATING,
    CHANNEL_THEATRE,
    CONF_BASE_TOPIC,
    CONF_CHANNEL,
    CONF_DEVICE_ID,
    DOMAIN,
    FRONTEND_FILE,
    FRONTEND_URL,
    HOT_WATER_BOOST_MINUTES,
    MAX_BOOST_MINUTES,
    MAX_TARGET_C,
    MIN_BOOST_MINUTES,
    MIN_TARGET_C,
    MODES,
    REQUEST_ID_MAX,
    SERVICE_BOOST,
    SERVICE_END_BOOST,
    SERVICE_SET_MODE,
    SERVICE_SET_TARGET,
    WS_CHANNELS,
)

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

# Every action takes the caller's optional request id, which the node echoes with its answer on Last request.
_CHANNEL = {
    probatio.Required(CONF_DEVICE_ID): cv.string,
    probatio.Optional(ATTR_REQUEST_ID): probatio.All(cv.string, probatio.Length(min=1, max=REQUEST_ID_MAX)),
}
BOOST_SCHEMA = probatio.Schema(
    {
        **_CHANNEL,
        probatio.Required(ATTR_MINUTES): probatio.All(probatio.Coerce(int), probatio.Range(min=MIN_BOOST_MINUTES, max=MAX_BOOST_MINUTES)),
        probatio.Optional(ATTR_TEMPERATURE): probatio.Coerce(float),
    }
)
END_BOOST_SCHEMA = probatio.Schema(_CHANNEL)
SET_MODE_SCHEMA = probatio.Schema({**_CHANNEL, probatio.Required(ATTR_MODE): probatio.In(MODES)})
SET_TARGET_SCHEMA = probatio.Schema({**_CHANNEL, probatio.Required(ATTR_TEMPERATURE): probatio.Coerce(float)})


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Register the actions, the websocket command and the card once."""
    websocket_api.async_register_command(hass, ws_channels)
    hass.services.async_register(DOMAIN, SERVICE_BOOST, _boost, schema=BOOST_SCHEMA)
    hass.services.async_register(DOMAIN, SERVICE_END_BOOST, _end_boost, schema=END_BOOST_SCHEMA)
    hass.services.async_register(DOMAIN, SERVICE_SET_MODE, _set_mode, schema=SET_MODE_SCHEMA)
    hass.services.async_register(DOMAIN, SERVICE_SET_TARGET, _set_target, schema=SET_TARGET_SCHEMA)
    await _register_card(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """A channel needs no setup of its own: the node publishes its entities."""
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return True


async def _register_card(hass: HomeAssistant) -> None:
    """Serve the card and load it on every dashboard.

    The URL carries a digest of the bundle, so a changed card reaches browsers
    that cached the old one (it is served with long-lived cache headers).
    """
    path = Path(__file__).parent / "frontend" / FRONTEND_FILE
    await hass.http.async_register_static_paths([StaticPathConfig(FRONTEND_URL, str(path), cache_headers=True)])
    if "frontend" not in hass.config.components:
        return
    from homeassistant.components.frontend import add_extra_js_url  # noqa: PLC0415

    digest = await hass.async_add_executor_job(_digest, path)
    add_extra_js_url(hass, f"{FRONTEND_URL}?v={digest}")


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()[:12]


@callback
def _channel_entry(hass: HomeAssistant, device_id: str) -> ConfigEntry:
    """The heating or hot water channel set up for a device; boosts mean nothing to a theatre."""
    for entry in hass.config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED and entry.data[CONF_DEVICE_ID] == device_id:
            if entry.data[CONF_CHANNEL] == CHANNEL_THEATRE:
                raise ServiceValidationError(f"{entry.title} is a theatre, not a heating or hot water channel")
            return entry
    raise ServiceValidationError(f"No Node-RED Home Automation channel is set up for device {device_id}")


def _half_degrees(value: float) -> bool:
    return MIN_TARGET_C <= value <= MAX_TARGET_C and (value * 2).is_integer()


def _check_temperature(temperature: float, what: str) -> None:
    if not _half_degrees(temperature):
        raise ServiceValidationError(f"{what} is {MIN_TARGET_C:g} to {MAX_TARGET_C:g} °C in half degrees, not {temperature:g}")


async def _publish(call: ServiceCall, entry: ConfigEntry, control: str, fields: dict[str, Any], plain: str) -> None:
    """Send a control's set message: JSON with the caller's request id when there is one, else its plain form."""
    request_id: str | None = call.data.get(ATTR_REQUEST_ID)
    payload = json.dumps({**fields, "requestId": request_id}, separators=(",", ":")) if request_id is not None else plain
    await mqtt.async_publish(call.hass, f"{entry.data[CONF_BASE_TOPIC]}/{control}/set", payload, qos=1, retain=False)


async def _boost(call: ServiceCall) -> None:
    """Ask the node for a boost: heating needs a temperature and minutes, hot water its 60 minutes only."""
    entry = _channel_entry(call.hass, call.data[CONF_DEVICE_ID])
    minutes: int = call.data[ATTR_MINUTES]
    temperature: float | None = call.data.get(ATTR_TEMPERATURE)
    if entry.data[CONF_CHANNEL] == CHANNEL_HEATING:
        if temperature is None:
            raise ServiceValidationError("A heating boost needs a temperature as well as minutes")
        _check_temperature(temperature, "A boost temperature")
        boost = {"minutes": minutes, "setpointC": temperature}
        # A heating boost is JSON only: the node refuses a bare number.
        await _publish(call, entry, "boost", boost, json.dumps(boost, separators=(",", ":")))
        return
    if temperature is not None:
        raise ServiceValidationError("A hot water boost takes minutes only: its receiver target is fixed")
    if minutes != HOT_WATER_BOOST_MINUTES:
        raise ServiceValidationError(f"A hot water boost is exactly {HOT_WATER_BOOST_MINUTES} minutes: this receiver runs no other length")
    await _publish(call, entry, "boost", {"minutes": minutes}, str(minutes))


async def _end_boost(call: ServiceCall) -> None:
    entry = _channel_entry(call.hass, call.data[CONF_DEVICE_ID])
    await _publish(call, entry, "end-boost", {}, "PRESS")


async def _set_mode(call: ServiceCall) -> None:
    """Ask the node for a mode: auto follows the schedule, heat (on for hot water) holds, off stays off."""
    entry = _channel_entry(call.hass, call.data[CONF_DEVICE_ID])
    mode: str = call.data[ATTR_MODE]
    await _publish(call, entry, "mode", {"mode": mode}, mode)


async def _set_target(call: ServiceCall) -> None:
    """Ask the node for a heating target; in auto the node holds it until the schedule's next change."""
    entry = _channel_entry(call.hass, call.data[CONF_DEVICE_ID])
    if entry.data[CONF_CHANNEL] != CHANNEL_HEATING:
        raise ServiceValidationError("Hot water has no target: its receiver's setpoint is fixed")
    temperature: float = call.data[ATTR_TEMPERATURE]
    _check_temperature(temperature, "A target")
    await _publish(call, entry, "target", {"target": temperature}, f"{temperature:g}")


@websocket_command({probatio.Required("type"): WS_CHANNELS})
@callback
def ws_channels(hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]) -> None:
    """Every set-up channel, with its roles mapped to entity ids."""
    channels = [
        channel_summary(hass, entry)
        for entry in hass.config_entries.async_entries(DOMAIN)
        if entry.state is ConfigEntryState.LOADED
    ]
    connection.send_result(msg["id"], {"channels": channels})
