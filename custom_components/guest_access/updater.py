"""Securely check and install Guest Access releases from GitHub."""
from __future__ import annotations

import asyncio
import io
import json
import re
import shutil
import stat
import tempfile
import time
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any

from aiohttp import ClientError, ClientTimeout
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import DOMAIN

_REPO = "DJGLTD/Guest_access"
_LATEST_URL = f"https://api.github.com/repos/{_REPO}/releases/latest"
_MAX_ARCHIVE_BYTES = 15 * 1024 * 1024
_MAX_PACKAGE_BYTES = 30 * 1024 * 1024
_MAX_PACKAGE_FILES = 300
_REQUIRED_FILES = {
    "__init__.py", "manifest.json", "config_flow.py", "const.py", "http.py",
    "security.py", "updater.py", "www/admin.html", "www/admin.js",
    "www/assets.js", "www/index.html", "www/panel.js", "strings.json",
}


def _version(value: object) -> tuple[int, int, int] | None:
    match = re.fullmatch(r"v?(\d+)\.(\d+)\.(\d+)", str(value or "").strip())
    return tuple(map(int, match.groups())) if match else None


def _version_text(value: tuple[int, int, int]) -> str:
    return ".".join(map(str, value))


def installed_version() -> str:
    path = Path(__file__).with_name("manifest.json")
    try:
        manifest = json.loads(path.read_text(encoding="utf-8"))
        version = str(manifest.get("version", ""))
    except (OSError, json.JSONDecodeError) as err:
        raise HomeAssistantError("Could not read the Guest Access installed version") from err
    if not _version(version):
        raise HomeAssistantError("The installed Guest Access version is invalid")
    return version


async def _read_limited(response, limit: int) -> bytes:
    length = response.content_length
    if length is not None and length > limit:
        raise HomeAssistantError("GitHub package exceeds the download size limit")
    chunks: list[bytes] = []
    size = 0
    async for chunk in response.content.iter_chunked(64 * 1024):
        size += len(chunk)
        if size > limit:
            raise HomeAssistantError("GitHub package exceeds the download size limit")
        chunks.append(chunk)
    return b"".join(chunks)


async def check_latest(hass) -> dict[str, Any]:
    """Fetch release metadata and compare it to the installed manifest."""
    session = async_get_clientsession(hass)
    try:
        async with session.get(
            _LATEST_URL,
            headers={"Accept": "application/vnd.github+json", "User-Agent": "Guest-Access-Home-Assistant"},
            timeout=ClientTimeout(total=30),
        ) as response:
            if response.status != 200:
                raise HomeAssistantError(f"GitHub returned HTTP {response.status} while checking for updates")
            payload = json.loads((await _read_limited(response, 1024 * 1024)).decode("utf-8"))
    except (ClientError, asyncio.TimeoutError, UnicodeDecodeError, json.JSONDecodeError) as err:
        raise HomeAssistantError(f"Could not check GitHub for Guest Access updates: {err}") from err

    if not isinstance(payload, dict):
        raise HomeAssistantError("GitHub returned invalid Guest Access release metadata")
    latest = _version(payload.get("tag_name"))
    current = _version(installed_version())
    if not latest or not current or payload.get("draft") or payload.get("prerelease"):
        raise HomeAssistantError("GitHub returned an invalid Guest Access release")
    release_tag = str(payload.get("tag_name"))
    archive_url = f"https://api.github.com/repos/{_REPO}/zipball/{release_tag}"
    release_url = payload.get("html_url", f"https://github.com/{_REPO}/releases")
    if not isinstance(release_url, str) or not release_url.startswith(f"https://github.com/{_REPO}/releases/"):
        release_url = f"https://github.com/{_REPO}/releases"
    return {
        "installed_version": _version_text(current),
        "latest_version": _version_text(latest),
        "update_available": latest > current,
        "release_url": release_url,
        "release_notes": str(payload.get("body") or "")[:12000],
        "archive_url": archive_url,
        "checked_at": time.time(),
    }


def _install_archive(archive: bytes, target: Path, expected_version: str) -> str:
    """Validate a GitHub source archive and atomically replace the integration."""
    if target.is_symlink() or not target.is_dir():
        raise HomeAssistantError("Guest Access install folder is missing or is a symbolic link")
    components_dir = target.parent.resolve()
    if target.resolve().parent != components_dir or target.name != DOMAIN:
        raise HomeAssistantError("Guest Access install path is not safe")

    stage_root = Path(tempfile.mkdtemp(prefix=".guest_access_update_", dir=components_dir))
    staged_package = stage_root / DOMAIN
    staged_package.mkdir()
    extracted_size = 0
    extracted_files = 0
    seen_files: set[str] = set()
    try:
        try:
            package = zipfile.ZipFile(io.BytesIO(archive))
        except zipfile.BadZipFile as err:
            raise HomeAssistantError("GitHub returned an invalid ZIP package") from err
        with package:
            for item in package.infolist():
                path_text = item.filename.replace("\\", "/")
                parts = PurePosixPath(path_text).parts
                if "custom_components" not in parts:
                    continue
                base = parts.index("custom_components")
                if len(parts) <= base + 1 or parts[base + 1] != DOMAIN:
                    continue
                relative = parts[base + 2:]
                if not relative:
                    continue
                if any(part in {"", ".", ".."} or ":" in part for part in relative) or PurePosixPath(path_text).is_absolute():
                    raise HomeAssistantError("GitHub package contains an unsafe path")
                mode = item.external_attr >> 16
                if stat.S_ISLNK(mode):
                    raise HomeAssistantError("GitHub package contains a symbolic link")
                if item.is_dir():
                    continue
                extracted_files += 1
                extracted_size += item.file_size
                if extracted_files > _MAX_PACKAGE_FILES or extracted_size > _MAX_PACKAGE_BYTES:
                    raise HomeAssistantError("Guest Access package exceeds extraction limits")
                relative_path = PurePosixPath(*relative)
                destination = staged_package.joinpath(*relative_path.parts)
                destination.parent.mkdir(parents=True, exist_ok=True)
                with package.open(item) as source, destination.open("wb") as output:
                    shutil.copyfileobj(source, output, length=64 * 1024)
                seen_files.add(relative_path.as_posix())

        if not _REQUIRED_FILES.issubset(seen_files):
            missing = ", ".join(sorted(_REQUIRED_FILES - seen_files))
            raise HomeAssistantError(f"Guest Access package is missing required files: {missing}")
        manifest = json.loads((staged_package / "manifest.json").read_text(encoding="utf-8"))
        if manifest.get("domain") != DOMAIN or manifest.get("version") != expected_version:
            raise HomeAssistantError("GitHub package version or integration domain did not match the release")

        backup_root = components_dir / ".guest_access_backups"
        backup_root.mkdir(exist_ok=True)
        backup = backup_root / f"guest_access-{installed_version()}-{int(time.time())}"
        target.rename(backup)
        try:
            staged_package.rename(target)
        except OSError:
            backup.rename(target)
            raise
        return str(backup)
    finally:
        shutil.rmtree(stage_root, ignore_errors=True)


async def install_latest(hass, release: dict[str, Any]) -> dict[str, str]:
    """Download and install the already checked latest stable release."""
    if not release.get("update_available"):
        raise HomeAssistantError("Check for a Guest Access update before installing")
    expected = release.get("latest_version")
    if not _version(expected):
        raise HomeAssistantError("The checked Guest Access version is invalid")
    session = async_get_clientsession(hass)
    try:
        async with session.get(
            release["archive_url"],
            headers={"Accept": "application/vnd.github+json", "User-Agent": "Guest-Access-Home-Assistant"},
            timeout=ClientTimeout(total=90),
        ) as response:
            if response.url.scheme != "https" or response.url.host not in {"api.github.com", "codeload.github.com"}:
                raise HomeAssistantError("GitHub redirected to an unexpected package host")
            if response.status != 200:
                raise HomeAssistantError(f"GitHub returned HTTP {response.status} while downloading the update")
            archive = await _read_limited(response, _MAX_ARCHIVE_BYTES)
    except (ClientError, asyncio.TimeoutError) as err:
        raise HomeAssistantError(f"Could not download Guest Access: {err}") from err

    target = Path(__file__).resolve().parent
    await hass.async_add_executor_job(_install_archive, archive, target, expected)
    return {"installed_version": expected}
