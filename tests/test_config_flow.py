"""Adding a node channel from the UI."""

from __future__ import annotations

from unittest.mock import patch

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import device_registry as dr, entity_registry as er

from custom_components.node_red_home_automation.const import (
    CONF_BASE_TOPIC,
    CONF_CHANNEL,
    CONF_DEVICE_ID,
    CONF_NODE_IDENTIFIER,
    DOMAIN,
)

from .conftest import HEATING_ROLES, HOT_WATER_ROLES

DEBUG_INFO = "homeassistant.components.mqtt.debug_info.info_for_device"


def _discovery(hass: HomeAssistant, entity_id: str, command_topic: str) -> dict:
    return {
        "entities": [
            {"entity_id": entity_id, "subscriptions": [], "transmitted": [],
             "discovery_data": {"topic": "homeassistant/select/x/config", "payload": {"command_topic": command_topic}}}
        ],
        "triggers": [],
    }


async def _start(hass: HomeAssistant) -> dict:
    return await hass.config_entries.flow.async_init(DOMAIN, context={"source": config_entries.SOURCE_USER})


async def test_adds_heating_with_topic_from_discovery(hass: HomeAssistant, node_channel) -> None:
    device = node_channel("house", "heating", HEATING_ROLES)
    hot_water = node_channel("house", "hot_water", HOT_WATER_ROLES)
    mode_control = er.async_get(hass).async_get_entity_id("select", "mqtt", "nrha_house_heating_heating_mode_control")

    result = await _start(hass)
    assert result["type"] is FlowResultType.FORM
    assert result["data_schema"].schema[CONF_DEVICE_ID].container == {device.id: "house Heating", hot_water.id: "house Hot water"}

    with patch(DEBUG_INFO, return_value=_discovery(hass, mode_control, "home/house/heating/mode/set")):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_DEVICE_ID: device.id})

    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["title"] == "house Heating"
    assert result["data"] == {
        CONF_DEVICE_ID: device.id,
        CONF_NODE_IDENTIFIER: "nrha_house_heating",
        CONF_CHANNEL: "heating",
        CONF_BASE_TOPIC: "home/house/heating",
    }
    assert result["result"].unique_id == "nrha_house_heating"


async def test_adds_a_theatre_found_by_its_activity_select_without_a_topic(hass: HomeAssistant, node_channel, theatre_device) -> None:
    heating = node_channel("house", "heating", HEATING_ROLES)
    theatre = theatre_device("lounge")
    result = await _start(hass)
    assert result["data_schema"].schema[CONF_DEVICE_ID].container == {heating.id: "house Heating", theatre.id: "Lounge Theatre Controller"}

    with patch(DEBUG_INFO) as debug_info:
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_DEVICE_ID: theatre.id})
    debug_info.assert_not_called()
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"] == {CONF_DEVICE_ID: theatre.id, CONF_NODE_IDENTIFIER: "nodered_lounge_theatre", CONF_CHANNEL: "theatre"}


async def test_ignores_devices_that_are_neither_a_channel_nor_a_theatre(hass: HomeAssistant, mqtt_entry) -> None:
    device = dr.async_get(hass).async_get_or_create(config_entry_id=mqtt_entry.entry_id, identifiers={("mqtt", "nodered_lounge_lighting")}, name="Lounge lighting")
    er.async_get(hass).async_get_or_create("select", "mqtt", "lounge_lighting_scene", device_id=device.id, config_entry=mqtt_entry)
    result = await _start(hass)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_devices"


async def test_asks_for_topic_when_discovery_data_is_missing(hass: HomeAssistant, node_channel) -> None:
    device = node_channel("house", "hot_water", HOT_WATER_ROLES)
    result = await _start(hass)
    with patch(DEBUG_INFO, return_value={"entities": [], "triggers": []}):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_DEVICE_ID: device.id})
    assert result["type"] is FlowResultType.FORM
    assert result["step_id"] == "topic"

    for bad in ("", "home/house/#", "home/+/hot-water", "home/house/hot-water/", " home/house"):
        result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_BASE_TOPIC: bad})
        assert result["type"] is FlowResultType.FORM
        assert result["errors"] == {CONF_BASE_TOPIC: "invalid_topic"}, bad

    result = await hass.config_entries.flow.async_configure(result["flow_id"], {CONF_BASE_TOPIC: "home/house/hot-water"})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert result["data"][CONF_CHANNEL] == "hot_water"
    assert result["data"][CONF_BASE_TOPIC] == "home/house/hot-water"


async def test_aborts_without_node_devices(hass: HomeAssistant, mqtt_entry) -> None:
    result = await _start(hass)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_devices"


async def test_configured_channels_are_not_offered(hass: HomeAssistant, node_channel, channel_entry) -> None:
    heating = node_channel("house", "heating", HEATING_ROLES)
    hot_water = node_channel("house", "hot_water", HOT_WATER_ROLES)
    channel_entry(heating, "heating", "home/house/heating")

    result = await _start(hass)
    assert set(result["data_schema"].schema[CONF_DEVICE_ID].container) == {hot_water.id}

    channel_entry(hot_water, "hot_water", "home/house/hot-water")
    result = await _start(hass)
    assert result["type"] is FlowResultType.ABORT
    assert result["reason"] == "no_devices"
