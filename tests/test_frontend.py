"""The card bundle is served from the integration."""

from __future__ import annotations

from pathlib import Path

from homeassistant.core import HomeAssistant
from homeassistant.setup import async_setup_component

from custom_components.node_red_home_automation.const import DOMAIN, FRONTEND_FILE, FRONTEND_URL

BUNDLE = Path(__file__).parents[1] / "custom_components" / DOMAIN / "frontend" / FRONTEND_FILE


async def test_serves_the_built_card(hass: HomeAssistant, hass_client, mqtt_mock) -> None:
    assert await async_setup_component(hass, DOMAIN, {})
    client = await hass_client()
    response = await client.get(f"{FRONTEND_URL}?v=0.1.0")
    assert response.status == 200
    assert response.content_type in {"application/javascript", "text/javascript"}
    body = await response.text()
    assert body == BUNDLE.read_text(encoding="utf-8")
    assert 'customElements.define("nrha-channel-card"' in body
