"""Add a Node-RED Home Automation channel from the Home Assistant UI."""

from __future__ import annotations

from typing import Any

import probatio

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult

from .channel import NodeDevice, derive_base_topic, node_devices, valid_base_topic
from .const import CHANNEL_THEATRE, CONF_BASE_TOPIC, CONF_CHANNEL, CONF_DEVICE_ID, CONF_NODE_IDENTIFIER, DOMAIN


class NodeRedHomeAutomationConfigFlow(ConfigFlow, domain=DOMAIN):
    """One config entry per node channel."""

    VERSION = 1

    def __init__(self) -> None:
        self._device: NodeDevice | None = None

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        configured = {entry.unique_id for entry in self._async_current_entries(include_ignore=False)}
        available = {d.device_id: d for d in node_devices(self.hass) if d.node_identifier not in configured}
        if not available:
            return self.async_abort(reason="no_devices")

        if user_input is not None:
            self._device = available[user_input[CONF_DEVICE_ID]]
            await self.async_set_unique_id(self._device.node_identifier)
            self._abort_if_unique_id_configured()
            if self._device.channel == CHANNEL_THEATRE:
                return self._create(None)
            base = derive_base_topic(self.hass, self._device.device_id, self._device.node_identifier, self._device.channel)
            if base is None:
                return await self.async_step_topic()
            return self._create(base)

        return self.async_show_form(
            step_id="user",
            data_schema=probatio.Schema({probatio.Required(CONF_DEVICE_ID): probatio.In({d.device_id: d.name for d in available.values()})}),
        )

    async def async_step_topic(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        """Ask for the base topic when the discovery data doesn't give it."""
        assert self._device is not None
        errors: dict[str, str] = {}
        if user_input is not None:
            topic = user_input[CONF_BASE_TOPIC]
            if valid_base_topic(topic):
                return self._create(topic)
            errors[CONF_BASE_TOPIC] = "invalid_topic"
        return self.async_show_form(
            step_id="topic",
            data_schema=probatio.Schema({probatio.Required(CONF_BASE_TOPIC): str}),
            errors=errors,
            description_placeholders={"device": self._device.name},
        )

    def _create(self, base_topic: str | None) -> ConfigFlowResult:
        """A channel entry; a theatre has no base topic, since its card uses the node's activity select."""
        assert self._device is not None
        data = {
            CONF_DEVICE_ID: self._device.device_id,
            CONF_NODE_IDENTIFIER: self._device.node_identifier,
            CONF_CHANNEL: self._device.channel,
        }
        if base_topic is not None:
            data[CONF_BASE_TOPIC] = base_topic
        return self.async_create_entry(title=self._device.name, data=data)
