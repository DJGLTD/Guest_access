"""Authenticated administration and narrowly scoped public guest endpoints."""
from __future__ import annotations

import asyncio
import json
import re
import secrets
from datetime import timedelta

from aiohttp import web
from homeassistant.components.http import HomeAssistantView, KEY_HASS_USER
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import area_registry, device_registry, entity_registry

from .const import DOMAIN, MAX_BODY_BYTES, MAX_DEVICES, SESSION_COOKIE, SESSION_TTL_SECONDS
from .security import new_secret, safe_entity, safe_id, secret_hash, utc_now, validate_action, verify_secret
from .updater import check_latest, install_latest, installed_version


def _state(request):
    entries = request.app["hass"].data.get(DOMAIN, {})
    return next((value for key, value in entries.items() if key != "_views_registered"), None)


async def _save(state):
    await state["store"].async_save(state["data"])


def _same_origin(request):
    origin = request.headers.get("Origin")
    return not origin or origin == f"{request.scheme}://{request.host}"


async def _payload(request):
    if request.content_length and request.content_length > MAX_BODY_BYTES:
        raise web.HTTPRequestEntityTooLarge(max_size=MAX_BODY_BYTES, actual_size=request.content_length)
    try:
        payload = await request.json()
    except (json.JSONDecodeError, UnicodeDecodeError, ValueError):
        raise web.HTTPBadRequest(text="Invalid JSON")
    if not isinstance(payload, dict):
        raise web.HTTPBadRequest(text="Expected an object")
    return payload


def _admin(request):
    user = request.get(KEY_HASS_USER)
    return bool(user and getattr(user, "is_admin", False))


def _session(request, state):
    raw = request.cookies.get(SESSION_COOKIE, "")
    record = state["data"]["sessions"].get(secret_hash(raw)) if raw else None
    if not isinstance(record, dict):
        return None
    try:
        if utc_now().timestamp() >= float(record.get("expires", 0)):
            state["data"]["sessions"].pop(secret_hash(raw), None)
            return None
    except (TypeError, ValueError):
        return None
    guest = state["data"]["guests"].get(record.get("guest_id"), {})
    if not guest.get("enabled") or not guest.get("link_hash"):
        return None
    record["actions"] = sorted(set(record.get("actions", [])) & set(guest.get("actions", [])))
    device = guest.get("devices", {}).get(record.get("device_id"), {})
    if not device.get("approved"):
        return None
    return record


def _guest_pages(data, action_ids):
    """Return page controls intersected with the guest's server-side grants."""
    pages = data.get("pages") or [{"id": "page_1", "name": "Page 1"}]
    default_page_id = pages[0]["id"]
    configured = data.get("actions", {})
    assignments = data.get("action_pages", {})
    permitted = {
        action_id: validate_action(configured.get(action_id))
        for action_id in action_ids
        if action_id in configured
    }
    result = []
    for page in pages:
        page_id = page["id"]
        page_actions = []
        for action_id, action in permitted.items():
            assigned = assignments.get(action_id) or [default_page_id]
            if action and page_id in assigned:
                page_actions.append(action)
        result.append({"id": page_id, "name": page["name"], "actions": page_actions})
    return result


class GuestPageView(HomeAssistantView):
    url = "/guest-access"
    name = "guest_access:page"
    requires_auth = False

    async def get(self, request):
        response = web.FileResponse(__import__("pathlib").Path(__file__).parent / "www" / "index.html")
        response.headers.update({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"})
        return response


class GuestAdminPageView(HomeAssistantView):
    url = "/guest-access/admin"
    name = "guest_access:admin_page"
    # The Home Assistant custom panel authenticates its API requests with a
    # bearer token. The HTML shell itself contains no private data.
    requires_auth = False

    async def get(self, request):
        response = web.FileResponse(__import__("pathlib").Path(__file__).parent / "www" / "admin.html")
        response.headers.update({"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"})
        return response


class GuestAdminScriptView(HomeAssistantView):
    url = "/guest-access/admin.js"
    name = "guest_access:admin_script"
    requires_auth = False

    async def get(self, request):
        response = web.FileResponse(__import__("pathlib").Path(__file__).parent / "www" / "admin.js")
        response.headers.update({"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})
        return response


class GuestAssetView(HomeAssistantView):
    url = "/guest-access/assets.js"
    name = "guest_access:guest_script"
    requires_auth = False

    async def get(self, request):
        response = web.FileResponse(__import__("pathlib").Path(__file__).parent / "www" / "assets.js")
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response


class GuestAdminView(HomeAssistantView):
    url = "/api/guest_access/admin"
    name = "api:guest_access:admin"
    requires_auth = True

    async def get(self, request):
        if not _admin(request):
            raise web.HTTPForbidden()
        state = _state(request)
        if not state:
            raise web.HTTPServiceUnavailable()
        hass = request.app["hass"]
        entity_reg = entity_registry.async_get(hass)
        area_reg = area_registry.async_get(hass)
        device_reg = device_registry.async_get(hass)
        entities = []
        allowed_domains = {"switch", "light", "cover", "script", "automation", "button"}
        for item in hass.states.async_all():
            domain = item.entity_id.split(".", 1)[0]
            if domain not in allowed_domains:
                continue
            registered = entity_reg.async_get(item.entity_id)
            area_id = registered.area_id if registered else None
            if not area_id and registered and registered.device_id:
                device = device_reg.async_get(registered.device_id)
                area_id = device.area_id if device else None
            area = area_reg.async_get_area(area_id) if area_id else None
            entities.append({
                "entity_id": item.entity_id,
                "name": str(item.attributes.get("friendly_name") or item.entity_id),
                "domain": domain,
                "state": item.state,
                "area": area.name if area else "",
            })
        entities.sort(key=lambda item: (item["area"].casefold(), item["name"].casefold(), item["entity_id"]))
        guests = {key: {"name": g.get("name"), "enabled": g.get("enabled"), "actions": g.get("actions", []), "devices": list(g.get("devices", {}).values())} for key, g in state["data"]["guests"].items()}
        update = {
            key: value for key, value in (state.get("update_status") or {}).items()
            if key in {"installed_version", "latest_version", "update_available", "release_url", "release_notes", "checked_at", "restart_required", "restart_requested"}
        }
        try:
            update["installed_version"] = installed_version()
        except HomeAssistantError:
            update.setdefault("installed_version", "unknown")
        update.setdefault("update_available", False)
        update.setdefault("restart_required", False)
        return web.json_response({"guests": guests, "actions": state["data"]["actions"], "action_pages": state["data"].get("action_pages", {}), "pages": state["data"].get("pages", [{"id": "page_1", "name": "Page 1"}]), "entities": entities, "audit": state["data"]["audit"][-100:], "update": update})

    async def post(self, request):
        if not _same_origin(request):
            raise web.HTTPForbidden(text="Origin rejected")
        if not _admin(request):
            raise web.HTTPForbidden(text="Administrator access required")
        state = _state(request)
        if not state:
            raise web.HTTPServiceUnavailable()
        payload = await _payload(request)
        data = state["data"]
        op = str(payload.get("operation", ""))
        hass = request.app["hass"]
        if op in {"check_update", "install_update"}:
            lock = state.setdefault("update_lock", asyncio.Lock())
            async with lock:
                if op == "check_update":
                    try:
                        state["update_status"] = await check_latest(hass)
                    except HomeAssistantError as err:
                        raise web.HTTPBadGateway(text=str(err)) from err
                    state["update_status"].update(restart_required=False, restart_requested=False)
                    return web.json_response({"ok": True, "update": state["update_status"]})
                if request.scheme != "https":
                    raise web.HTTPBadRequest(text="Install updates over HTTPS to protect Home Assistant administrator credentials")
                try:
                    result = await install_latest(hass, state.get("update_status") or {})
                except (HomeAssistantError, OSError) as err:
                    raise web.HTTPBadGateway(text=str(err)) from err
                state["update_status"].update(result, update_available=False, restart_required=True, restart_requested=False)
                return web.json_response({"ok": True, "update": state["update_status"]})
        if op == "restart_home_assistant":
            if request.scheme != "https":
                raise web.HTTPBadRequest(text="Restart Home Assistant over HTTPS to protect administrator credentials")
            if not state.get("update_status", {}).get("restart_required"):
                raise web.HTTPBadRequest(text="Install a Guest Access update before restarting Home Assistant")
            if state["update_status"].get("restart_requested"):
                raise web.HTTPConflict(text="A Home Assistant restart has already been requested")
            state["update_status"]["restart_requested"] = True
            async def restart_after_response():
                await asyncio.sleep(2)
                await hass.services.async_call("homeassistant", "restart", {}, blocking=False)
            hass.async_create_task(restart_after_response())
            return web.json_response({"ok": True, "restarting": True})
        pages = data.setdefault("pages", [{"id": "page_1", "name": "Page 1"}])
        action_pages = data.setdefault("action_pages", {})
        if op == "add_page":
            name = " ".join(str(payload.get("name") or "").split())
            if not name or len(name) > 64:
                raise web.HTTPBadRequest(text="Page names must be 1 to 64 characters")
            if len(pages) >= 20:
                raise web.HTTPBadRequest(text="A maximum of 20 pages is allowed")
            if any(page["name"].casefold() == name.casefold() for page in pages):
                raise web.HTTPBadRequest(text="Choose a page name that is not already in use")
            page = {"id": f"page_{secrets.token_hex(8)}", "name": name}
            pages.append(page)
            await _save(state)
            return web.json_response({"ok": True, "page": page})
        if op in {"rename_page", "remove_page"}:
            page_id = safe_id(payload.get("page_id"))
            page = next((item for item in pages if item.get("id") == page_id), None) if page_id else None
            if not page:
                raise web.HTTPNotFound(text="Page not found")
            if op == "rename_page":
                name = " ".join(str(payload.get("name") or "").split())
                if not name or len(name) > 64:
                    raise web.HTTPBadRequest(text="Page names must be 1 to 64 characters")
                if any(item["id"] != page_id and item["name"].casefold() == name.casefold() for item in pages):
                    raise web.HTTPBadRequest(text="Choose a page name that is not already in use")
                page["name"] = name
            else:
                if len(pages) <= 1:
                    raise web.HTTPBadRequest(text="Guest Access must keep at least one page")
                pages.remove(page)
                fallback_page = pages[0]["id"]
                for action_id, assigned in list(action_pages.items()):
                    remaining = [item for item in assigned if item != page_id]
                    action_pages[action_id] = remaining or [fallback_page]
            await _save(state)
            return web.json_response({"ok": True, "pages": pages})
        if op == "set_action_pages":
            action_id = safe_id(payload.get("action_id"))
            selected = payload.get("page_ids")
            known_page_ids = {page["id"] for page in pages}
            if not action_id or action_id not in data["actions"]:
                raise web.HTTPNotFound(text="Control not found")
            if not isinstance(selected, list) or not selected or any(not isinstance(item, str) or item not in known_page_ids for item in selected):
                raise web.HTTPBadRequest(text="Choose at least one valid guest page")
            selected_set = set(selected)
            action_pages[action_id] = [page["id"] for page in pages if page["id"] in selected_set]
            await _save(state)
            return web.json_response({"ok": True, "page_ids": action_pages[action_id]})
        if op == "set_action":
            action = validate_action(payload.get("action"))
            if not action:
                raise web.HTTPBadRequest(text="Action is outside the supported service and entity allowlist")
            page_ids = payload.get("page_ids")
            known_page_ids = {page["id"] for page in pages}
            if page_ids is not None and (not isinstance(page_ids, list) or not page_ids or any(not isinstance(item, str) or item not in known_page_ids for item in page_ids)):
                raise web.HTTPBadRequest(text="Choose at least one valid guest page")
            data["actions"][action["id"]] = action
            if page_ids is not None:
                selected_pages = set(page_ids)
                action_pages[action["id"]] = [page["id"] for page in pages if page["id"] in selected_pages]
            else:
                action_pages.setdefault(action["id"], [pages[0]["id"]])
            await _save(state)
            return web.json_response({"ok": True, "action": action})
        if op == "remove_action":
            action_id = safe_id(payload.get("action_id"))
            if not action_id:
                raise web.HTTPBadRequest(text="Invalid action ID")
            data["actions"].pop(action_id, None)
            action_pages.pop(action_id, None)
            for guest in data["guests"].values():
                guest["actions"] = [a for a in guest.get("actions", []) if a != action_id]
            await _save(state)
            return web.json_response({"ok": True})
        guest_id = safe_id(payload.get("guest_id"))
        if op == "create_guest":
            if request.scheme != "https":
                raise web.HTTPBadRequest(text="Configure HTTPS before creating guest links")
            name = " ".join(str(payload.get("name") or "").split())[:80]
            if not guest_id or not name or guest_id in data["guests"]:
                raise web.HTTPBadRequest(text="Provide a unique guest ID and name")
            secret = new_secret()
            guest = {"name": name, "enabled": True, "link_hash": secret_hash(secret), "actions": [], "devices": {}}
            data["guests"][guest_id] = guest
            link = f"{request.scheme}://{request.host}/guest-access#{guest_id}.{secret}"
            await _save(state)
            return web.json_response({"ok": True, "guest_id": guest_id, "url": link, "warning": "This bearer link is shown once. Copy it securely."})
        guest = data["guests"].get(guest_id) if guest_id else None
        if not isinstance(guest, dict):
            raise web.HTTPNotFound(text="Guest not found")
        if op == "set_permissions":
            actions = payload.get("actions")
            if not isinstance(actions, list) or any(str(item) not in data["actions"] for item in actions):
                raise web.HTTPBadRequest(text="Choose only configured actions")
            guest["actions"] = sorted(set(map(str, actions)))
        elif op == "rotate_link":
            if request.scheme != "https":
                raise web.HTTPBadRequest(text="Configure HTTPS before rotating guest links")
            secret = new_secret()
            guest["enabled"] = True
            guest["link_hash"] = secret_hash(secret)
            _invalidate_guest_sessions(data, guest_id)
            result = {"url": f"{request.scheme}://{request.host}/guest-access#{guest_id}.{secret}"}
        elif op == "revoke_link":
            guest["enabled"] = False
            guest["link_hash"] = ""
            _invalidate_guest_sessions(data, guest_id)
            result = {}
        elif op in {"approve_device", "revoke_device"}:
            device_id = str(payload.get("device_id") or "")
            device = guest.get("devices", {}).get(device_id)
            if not device:
                raise web.HTTPNotFound(text="Device not found")
            if op == "approve_device":
                device["approved"] = True
            else:
                guest["devices"].pop(device_id, None)
                _invalidate_guest_sessions(data, guest_id, device_id)
        else:
            raise web.HTTPBadRequest(text="Unknown operation")
        await _save(state)
        return web.json_response({"ok": True, **(result if op == "rotate_link" else {})})


def _invalidate_guest_sessions(data, guest_id, device_id=None):
    for key, session in list(data["sessions"].items()):
        if session.get("guest_id") == guest_id and (device_id is None or session.get("device_id") == device_id):
            data["sessions"].pop(key, None)


class GuestSessionView(HomeAssistantView):
    url = "/api/guest_access/session"
    name = "api:guest_access:session"
    requires_auth = False

    async def post(self, request):
        if request.scheme != "https":
            raise web.HTTPForbidden(text="Guest access requires HTTPS")
        if not _same_origin(request):
            raise web.HTTPForbidden(text="Origin rejected")
        state = _state(request)
        if not state:
            raise web.HTTPServiceUnavailable()
        payload = await _payload(request)
        guest_id = safe_id(payload.get("guest_id"))
        device_id = str(payload.get("device_id") or "")
        guest = state["data"]["guests"].get(guest_id) if guest_id else None
        if not guest or not guest.get("enabled") or not verify_secret(str(payload.get("secret") or ""), guest.get("link_hash", "")):
            raise web.HTTPUnauthorized(text="Invalid guest link")
        devices = guest.setdefault("devices", {})
        if device_id not in devices:
            if len(devices) >= MAX_DEVICES:
                raise web.HTTPForbidden(text="This link has reached its browser limit")
            devices[device_id] = {"id": device_id, "approved": False, "label": str(payload.get("platform") or "Browser")[:80], "last_seen": utc_now().isoformat()}
        device = devices[device_id]
        device["last_seen"] = utc_now().isoformat()
        if not device.get("approved"):
            await _save(state)
            return web.json_response({"ok": False, "pending": True}, status=403)
        raw = new_secret()
        state["data"]["sessions"][secret_hash(raw)] = {"guest_id": guest_id, "device_id": device_id, "actions": list(guest.get("actions", [])), "expires": (utc_now() + timedelta(seconds=SESSION_TTL_SECONDS)).timestamp()}
        await _save(state)
        actions = [validate_action(state["data"]["actions"].get(a)) for a in guest.get("actions", [])]
        response = web.json_response({"ok": True, "name": guest["name"], "actions": [action for action in actions if action], "pages": _guest_pages(state["data"], guest.get("actions", []))})
        response.set_cookie(SESSION_COOKIE, raw, max_age=SESSION_TTL_SECONDS, httponly=True, secure=True, samesite="Strict", path="/api/guest_access")
        return response


class GuestActionView(HomeAssistantView):
    url = "/api/guest_access/action"
    name = "api:guest_access:action"
    requires_auth = False

    async def get(self, request):
        state = _state(request)
        session = _session(request, state) if state else None
        if not session:
            raise web.HTTPUnauthorized()
        data = state["data"]
        actions = [validate_action(data["actions"].get(a)) for a in session["actions"]]
        actions = [action for action in actions if action]
        return web.json_response({"ok": True, "name": data["guests"][session["guest_id"]]["name"], "actions": actions, "pages": _guest_pages(data, session["actions"])})

    async def post(self, request):
        if request.scheme != "https" or not _same_origin(request):
            raise web.HTTPForbidden(text="Secure same-origin request required")
        state = _state(request)
        session = _session(request, state) if state else None
        if not session:
            raise web.HTTPUnauthorized()
        payload = await _payload(request)
        action_id = safe_id(payload.get("action_id"))
        if not action_id or action_id not in session["actions"]:
            raise web.HTTPForbidden(text="Action is not granted")
        action = validate_action(state["data"]["actions"].get(action_id))
        if not action:
            raise web.HTTPForbidden(text="Action configuration is invalid")
        command = payload.get("command")
        if action["service"] in {"light.control", "switch.control"}:
            if command not in {"turn_on", "turn_off"}:
                raise web.HTTPBadRequest(text="Choose turn_on or turn_off")
            domain, service = action["entity_id"].split(".", 1)[0], command
        else:
            if command is not None:
                raise web.HTTPBadRequest(text="Commands are only supported for on/off controls")
            domain, service = action["service"].split(".", 1)
        await request.app["hass"].services.async_call(domain, service, {"entity_id": action["entity_id"]}, blocking=True)
        audit = state["data"]["audit"]
        label = f"{action['label']} ({command.replace('_', ' ')})" if command else action["label"]
        audit.append({"at": utc_now().isoformat(), "guest_id": session["guest_id"], "action_id": action_id, "label": label})
        del audit[:-1000]
        await _save(state)
        return web.json_response({"ok": True})
