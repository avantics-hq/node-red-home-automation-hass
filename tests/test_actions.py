"""Boost actions and the channels websocket command."""

from __future__ import annotations

import pytest
import probatio

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.setup import async_setup_component

from custom_components.node_red_home_automation.const import DOMAIN

from .conftest import HEATING_ROLES, HOT_WATER_ROLES


@pytest.fixture
async def channels(hass: HomeAssistant, mqtt_mock, node_channel, channel_entry):
    heating = node_channel("house", "heating", HEATING_ROLES)
    hot_water = node_channel("house", "hot_water", HOT_WATER_ROLES)
    channel_entry(heating, "heating", "home/house/heating")
    channel_entry(hot_water, "hot_water", "home/house/hot-water")
    assert await async_setup_component(hass, DOMAIN, {})
    await hass.async_block_till_done()
    mqtt_mock.async_publish.reset_mock()
    return heating, hot_water


async def _call(hass: HomeAssistant, service: str, data: dict) -> None:
    await hass.services.async_call(DOMAIN, service, data, blocking=True)


def _published_once(mqtt_mock, topic: str, payload: str) -> None:
    """Exactly one publish: topic, payload, QoS 1, not retained."""
    assert mqtt_mock.async_publish.call_count == 1
    assert mqtt_mock.async_publish.call_args.args == (topic, payload, 1, False)


async def test_heating_boost_publishes_temperature_and_minutes(hass: HomeAssistant, mqtt_mock, channels) -> None:
    heating, _ = channels
    await _call(hass, "boost", {"device_id": heating.id, "minutes": 30, "temperature": 22})
    _published_once(mqtt_mock, "home/house/heating/boost/set", '{"minutes":30,"setpointC":22.0}')


@pytest.mark.parametrize(
    ("data", "error"),
    [
        ({"minutes": 30}, ServiceValidationError),
        ({"temperature": 22}, probatio.Invalid),
        ({"minutes": 0, "temperature": 22}, probatio.Invalid),
        ({"minutes": 361, "temperature": 22}, probatio.Invalid),
        ({"minutes": 30, "temperature": 21.3}, ServiceValidationError),
        ({"minutes": 30, "temperature": 4.5}, ServiceValidationError),
        ({"minutes": 30, "temperature": 32.5}, ServiceValidationError),
    ],
)
async def test_heating_boost_refuses_incomplete_or_invalid_requests(
    hass: HomeAssistant, mqtt_mock, channels, data: dict, error: type[Exception]
) -> None:
    heating, _ = channels
    with pytest.raises(error):
        await _call(hass, "boost", {"device_id": heating.id, **data})
    mqtt_mock.async_publish.assert_not_called()


async def test_heating_boost_carries_the_callers_request_id(hass: HomeAssistant, mqtt_mock, channels) -> None:
    heating, _ = channels
    await _call(hass, "boost", {"device_id": heating.id, "minutes": 30, "temperature": 21.5, "request_id": "nrha-0a1b"})
    _published_once(mqtt_mock, "home/house/heating/boost/set", '{"minutes":30,"setpointC":21.5,"requestId":"nrha-0a1b"}')


@pytest.mark.parametrize("request_id", ["", "x" * 65])
async def test_boost_refuses_a_request_id_the_node_would_refuse(
    hass: HomeAssistant, mqtt_mock, channels, request_id: str
) -> None:
    heating, _ = channels
    with pytest.raises(probatio.Invalid):
        await _call(hass, "boost", {"device_id": heating.id, "minutes": 30, "temperature": 21, "request_id": request_id})
    mqtt_mock.async_publish.assert_not_called()


async def test_hot_water_boost_refuses_a_request_id_it_cant_carry(hass: HomeAssistant, mqtt_mock, channels) -> None:
    _, hot_water = channels
    with pytest.raises(ServiceValidationError, match="request id"):
        await _call(hass, "boost", {"device_id": hot_water.id, "minutes": 60, "request_id": "nrha-0a1b"})
    mqtt_mock.async_publish.assert_not_called()


async def test_hot_water_boost_takes_minutes_only(hass: HomeAssistant, mqtt_mock, channels) -> None:
    _, hot_water = channels
    with pytest.raises(ServiceValidationError):
        await _call(hass, "boost", {"device_id": hot_water.id, "minutes": 60, "temperature": 60})
    mqtt_mock.async_publish.assert_not_called()

    await _call(hass, "boost", {"device_id": hot_water.id, "minutes": 60})
    _published_once(mqtt_mock, "home/house/hot-water/boost/set", "60")


@pytest.mark.parametrize("minutes", [30, 59])
async def test_hot_water_boost_refuses_under_an_hour(hass: HomeAssistant, mqtt_mock, channels, minutes: int) -> None:
    _, hot_water = channels
    with pytest.raises(ServiceValidationError, match="at least 60 minutes"):
        await _call(hass, "boost", {"device_id": hot_water.id, "minutes": minutes})
    mqtt_mock.async_publish.assert_not_called()


async def test_end_boost(hass: HomeAssistant, mqtt_mock, channels) -> None:
    heating, _ = channels
    await _call(hass, "end_boost", {"device_id": heating.id})
    _published_once(mqtt_mock, "home/house/heating/end-boost/set", "PRESS")


async def test_actions_refuse_an_unknown_device(hass: HomeAssistant, mqtt_mock, channels) -> None:
    with pytest.raises(ServiceValidationError):
        await _call(hass, "end_boost", {"device_id": "not-a-channel"})
    mqtt_mock.async_publish.assert_not_called()


async def test_channels_maps_published_roles_only(hass: HomeAssistant, hass_ws_client, channels) -> None:
    heating, hot_water = channels
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": f"{DOMAIN}/channels"})
    response = await client.receive_json()
    assert response["success"]
    by_device = {c["device_id"]: c for c in response["result"]["channels"]}

    heating_channel = by_device[heating.id]
    assert heating_channel["channel"] == "heating"
    assert heating_channel["base_topic"] == "home/house/heating"
    assert heating_channel["title"] == "house Heating"
    assert set(heating_channel["entities"]) == set(HEATING_ROLES)
    assert heating_channel["entities"]["mode_control"] == "select.house_heating_mode_control"
    assert "room_temperature" not in heating_channel["entities"]

    assert set(by_device[hot_water.id]["entities"]) == set(HOT_WATER_ROLES)
