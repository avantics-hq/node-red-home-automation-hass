"""Constants for the Node-RED Home Automation integration."""

from __future__ import annotations

import re
from typing import Final

DOMAIN: Final = "node_red_home_automation"

CONF_DEVICE_ID: Final = "device_id"
CONF_NODE_IDENTIFIER: Final = "node_identifier"
CONF_CHANNEL: Final = "channel"
CONF_BASE_TOPIC: Final = "base_topic"

CHANNEL_HEATING: Final = "heating"
CHANNEL_HOT_WATER: Final = "hot_water"

# A node channel's MQTT device identifier: nrha_<node>_<channel>.
NODE_IDENTIFIER: Final = re.compile(r"^nrha_(?P<node>.+)_(?P<channel>heating|hot_water)$")

ATTR_MINUTES: Final = "minutes"
ATTR_TEMPERATURE: Final = "temperature"
# The caller's own id for a request, echoed on the node's Last request (node 8.2).
ATTR_REQUEST_ID: Final = "request_id"
REQUEST_ID_MAX: Final = 64

SERVICE_BOOST: Final = "boost"
SERVICE_END_BOOST: Final = "end_boost"

MIN_BOOST_MINUTES: Final = 1
MAX_BOOST_MINUTES: Final = 360
# The node (8.1.1) refuses a shorter hot water boost: this receiver turns one into 60.
# Refused here too, so the caller sees why at once rather than an unconfirmed request.
MIN_HOT_WATER_BOOST_MINUTES: Final = 60
MIN_TARGET_C: Final = 5.0
MAX_TARGET_C: Final = 32.0

WS_CHANNELS: Final = f"{DOMAIN}/channels"

FRONTEND_FILE: Final = "nrha-channel-card.js"
FRONTEND_URL: Final = f"/{DOMAIN}/{FRONTEND_FILE}"
