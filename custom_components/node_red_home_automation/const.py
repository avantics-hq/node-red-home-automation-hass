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
CHANNEL_THEATRE: Final = "theatre"

# A node channel's MQTT device identifier: nrha_<node>_<channel>.
NODE_IDENTIFIER: Final = re.compile(r"^nrha_(?P<node>.+)_(?P<channel>heating|hot_water)$")
# A theatre state contract's activity select: unique_id <area>_theatre_activity, or
# nrha_<node>_theatre_activity under the node ID scheme. Its other entities share the prefix.
THEATRE_ACTIVITY_ROLE: Final = "activity"
THEATRE_ACTIVITY_SUFFIX: Final = f"theatre_{THEATRE_ACTIVITY_ROLE}"

ATTR_MINUTES: Final = "minutes"
ATTR_TEMPERATURE: Final = "temperature"
ATTR_MODE: Final = "mode"
# The caller's own id for a request, echoed on the node's Last request (every control from node 8.2.1).
ATTR_REQUEST_ID: Final = "request_id"
REQUEST_ID_MAX: Final = 64

SERVICE_BOOST: Final = "boost"
SERVICE_END_BOOST: Final = "end_boost"
SERVICE_SET_MODE: Final = "set_mode"
SERVICE_SET_TARGET: Final = "set_target"

MODES: Final = ("auto", "heat", "off")
MIN_BOOST_MINUTES: Final = 1
MAX_BOOST_MINUTES: Final = 360
# This receiver boosts hot water for exactly 60 minutes whatever is written, and the
# node (8.2.1) refuses any other length. Refused here too, so the caller sees why at once.
HOT_WATER_BOOST_MINUTES: Final = 60
MIN_TARGET_C: Final = 5.0
MAX_TARGET_C: Final = 32.0

WS_CHANNELS: Final = f"{DOMAIN}/channels"

FRONTEND_FILE: Final = "nrha-channel-card.js"
FRONTEND_URL: Final = f"/{DOMAIN}/{FRONTEND_FILE}"
