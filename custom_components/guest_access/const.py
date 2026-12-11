DOMAIN = "guest_access"
STORE_VERSION = 1
STORE_KEY = "guest_access_data"
SESSION_COOKIE = "guest_access_session"
SESSION_TTL_SECONDS = 1800
MAX_DEVICES = 3
MAX_BODY_BYTES = 16_384
ALLOWED_SERVICES = {
    "switch.turn_on", "switch.turn_off", "switch.control", "light.turn_on", "light.turn_off", "light.control",
    "cover.open_cover", "cover.close_cover", "script.turn_on", "automation.trigger",
    "button.press",
}
