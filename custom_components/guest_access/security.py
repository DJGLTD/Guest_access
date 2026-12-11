"""Security primitives and validation for Guest Access."""
from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timezone

from .const import ALLOWED_SERVICES


def new_secret() -> str:
    # 48 random bytes yield a 64-character URL-safe credential (384 bits).
    return secrets.token_urlsafe(48)


def secret_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def verify_secret(value: str, expected: str) -> bool:
    return bool(value and expected and hmac.compare_digest(secret_hash(value), expected))


def safe_id(value: object) -> str | None:
    candidate = str(value or "").strip().lower()
    return candidate if re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", candidate) else None


def safe_entity(value: object) -> str | None:
    candidate = str(value or "").strip().lower()
    return candidate if re.fullmatch(r"[a-z_]+\.[a-z0-9_]+", candidate) else None


def validate_action(value: object) -> dict | None:
    if not isinstance(value, dict):
        return None
    name, service, entity = safe_id(value.get("id")), str(value.get("service") or "").strip().lower(), safe_entity(value.get("entity_id"))
    if not name or service not in ALLOWED_SERVICES or not entity or entity.split(".", 1)[0] != service.split(".", 1)[0]:
        return None
    # A light grant represents control of the selected light in both directions.
    if service in {"light.turn_on", "light.turn_off"}:
        service = "light.control"
    # A switch grant allows guests to turn the selected switch on and off.
    if service in {"switch.turn_on", "switch.turn_off"}:
        service = "switch.control"
    label = " ".join(str(value.get("label") or name).split())[:64]
    if not label:
        return None
    return {"id": name, "service": service, "entity_id": entity, "label": label}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)
