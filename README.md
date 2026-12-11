# Guest Access for Home Assistant

An independent Home Assistant custom integration for issuing restricted guest links and exposing a small, administrator-configured set of Home Assistant controls. It has no Akuvox dependency and does not import or communicate with access-control hardware.

## Features

- Create named guest accounts and one-time bearer links.
- Configure actions from a fixed Home Assistant service allowlist, bound to one explicit entity each.
- Organise guest controls across named pages, starting with a default **Page 1**; guests only see controls they have permission to use.
- Grant switch access as one on/off control, matching light access.
- Add controls through a guided flow: choose a Home Assistant action, select a matching script, automation, button, switch, light, or cover, name the guest button, and save.
- Grant actions per guest; changing grants takes effect on the next request.
- Require HTTPS for guest sessions and link creation. Link secrets are placed in the URL fragment, exchanged once, then removed from browser history.
- Generate 64-character URL-safe random link and session secrets. Store only SHA-256 hashes of those secrets. Guest sessions use 30-minute, `HttpOnly`, `Secure`, `SameSite=Strict` cookies.
- Require administrator approval for each browser, cap each link at three registered browsers, and allow browser removal.
- Rotate or revoke links and immediately invalidate their sessions.
- Keep a bounded audit history of guest actions.
- Check GitHub for stable releases from the administrator dashboard, install a validated Guest Access package, then restart Home Assistant in a separate final step.
- Apply a narrow action/service/entity allowlist, same-origin checks, a restrictive Content Security Policy, and request-size limits.

The integration automatically adds a **Guest Access** item to the Home Assistant sidebar after setup. The administrator dashboard is also available at `/guest-access/admin`. It lists supported Home Assistant entities, lets an administrator configure controls from those entities, and grants each control to selected guests. The initial release focuses on independent guest identity, scoped Home Assistant actions, and the core link/session security model. Schedules, geofencing, location reporting, gate-safety interlocks, and external hardware adapters are not included in this first version.

The dashboard update flow is **Check for updates → Install update → Restart Home Assistant**. Installation is limited to stable releases from this repository, validates the downloaded archive and manifest, and keeps the previous integration folder under `custom_components/.guest_access_backups`. Installing and restarting require HTTPS.

## Install

Copy `custom_components/guest_access` into `config/custom_components/guest_access`, restart Home Assistant, then add **Guest Access** under **Settings → Devices & services → Add integration**.

Set up HTTPS through Home Assistant Cloud or a trusted reverse proxy before creating links. The guest page is at `/guest-access`; the administrator page is at `/guest-access/admin` and requires an authenticated Home Assistant administrator.

## Versions

The integration starts at `0.0.1`. Releases are generated from merged pull request numbers using `major = floor(PR / 100)`, `minor = floor(PR / 10) % 10`, and `patch = PR % 10`: PR #1 becomes `0.0.1`, PR #10 becomes `0.1.0`, and PR #100 becomes `1.0.0`. Merging PRs to `main` updates the manifest and publishes a matching `vX.Y.Z` GitHub release. Direct pushes without an associated pull request do not publish releases.

## Configure

1. Open `/guest-access/admin` as a Home Assistant administrator.
2. In the admin dashboard, find a Home Assistant switch, light, cover, script, or automation, select it, choose the action, and add a button label.
3. Create a guest and copy the link shown once. Treat it as a password and send it privately.
4. Grant that guest one or more configured actions.
5. Ask the guest to open the link. Their browser stays pending until you approve it in the administrator page.

Only these services are accepted: `button.press`, `switch.turn_on/off`, `light.turn_on/off`, `cover.open_cover/close_cover`, `script.turn_on`, and `automation.trigger`. Switch and light grants each provide both on and off controls. Each action targets one configured entity; a guest cannot submit an entity or service name.

## Data and limitations

Configuration, link hashes, device approvals, sessions, and audit records use Home Assistant's integration storage. Guest identity is local to this integration and is independent of Home Assistant accounts. There is no Akuvox or other hardware integration. Configure entity safety and Home Assistant backups according to your deployment. Guest actions should be limited to low-risk controls and tested with a non-production entity before use.

## Security reports

Please report vulnerabilities privately to the repository owner rather than posting working exploit details in a public issue.
