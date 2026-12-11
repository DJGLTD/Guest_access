from __future__ import annotations

from pathlib import Path

from homeassistant.core import HomeAssistant
from homeassistant.helpers.storage import Store

from .const import DOMAIN, STORE_KEY, STORE_VERSION
async def async_setup(hass: HomeAssistant, config: dict) -> bool:
    hass.data.setdefault(DOMAIN, {})
    return True


async def async_setup_entry(hass: HomeAssistant, entry) -> bool:
    from homeassistant.components import frontend, panel_custom
    from homeassistant.components.http import StaticPathConfig

    from .http import (
        GuestActionView,
        GuestAdminPageView,
        GuestAdminScriptView,
        GuestAdminView,
        GuestAssetView,
        GuestPageView,
        GuestSessionView,
    )

    store = Store(hass, STORE_VERSION, STORE_KEY)
    data = await store.async_load() or {"guests": {}, "actions": {}, "sessions": {}, "audit": []}
    data.setdefault("guests", {})
    data.setdefault("actions", {})
    data.setdefault("sessions", {})
    data.setdefault("audit", [])
    hass.data[DOMAIN][entry.entry_id] = {"store": store, "data": data}
    if not hass.data[DOMAIN].get("_views_registered"):
        for view in (
            GuestPageView,
            GuestAssetView,
            GuestAdminPageView,
            GuestAdminScriptView,
            GuestAdminView,
            GuestSessionView,
            GuestActionView,
        ):
            hass.http.register_view(view())
        await hass.http.async_register_static_paths([
            StaticPathConfig(
                "/guest_access/panel.js",
                str(Path(__file__).parent / "www" / "panel.js"),
                cache_headers=False,
            )
        ])
        hass.data[DOMAIN]["_views_registered"] = True
    if not frontend.async_panel_exists(hass, "guest-access-dashboard"):
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path="guest-access-dashboard",
            webcomponent_name="guest-access-panel",
            sidebar_title="Guest Access",
            sidebar_icon="mdi:account-key",
            module_url="/guest_access/panel.js",
            require_admin=True,
        )
    return True


async def async_unload_entry(hass: HomeAssistant, entry) -> bool:
    from homeassistant.components.frontend import async_remove_panel

    async_remove_panel(hass, "guest-access-dashboard", warn_if_unknown=False)
    hass.data.get(DOMAIN, {}).pop(entry.entry_id, None)
    return True
