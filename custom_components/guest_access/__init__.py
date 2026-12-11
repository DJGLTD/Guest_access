from __future__ import annotations

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, STORE_KEY, STORE_VERSION
from .http import GuestAdminPageView, GuestAdminScriptView, GuestAdminView, GuestActionView, GuestAssetView, GuestPageView, GuestSessionView


async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    hass.data.setdefault(DOMAIN, {})
    return True


async def async_setup_entry(hass: HomeAssistant, entry) -> bool:
    store = Store(hass, STORE_VERSION, STORE_KEY)
    data = await store.async_load() or {"guests": {}, "actions": {}, "sessions": {}, "audit": []}
    data.setdefault("guests", {})
    data.setdefault("actions", {})
    data.setdefault("sessions", {})
    data.setdefault("audit", [])
    hass.data[DOMAIN][entry.entry_id] = {"store": store, "data": data}
    if not hass.data[DOMAIN].get("_views_registered"):
        for view in (GuestPageView, GuestAssetView, GuestAdminPageView, GuestAdminScriptView, GuestAdminView, GuestSessionView, GuestActionView):
            hass.http.register_view(view())
        hass.data[DOMAIN]["_views_registered"] = True
    return True


async def async_unload_entry(hass: HomeAssistant, entry) -> bool:
    hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
    return True
