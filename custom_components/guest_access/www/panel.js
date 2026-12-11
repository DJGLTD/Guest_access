class GuestAccessPanel extends HTMLElement {
  set hass(hass) {
    this._hass = hass;
    this._sendAuthorization();
  }

  connectedCallback() {
    if (this._frame) return;
    this.style.display = 'block';
    this.style.width = '100%';
    this.style.height = '100%';
    this._frame = document.createElement('iframe');
    this._frame.src = '/guest-access/admin';
    this._frame.title = 'Guest Access dashboard';
    this._frame.style.cssText = 'display:block;width:100%;height:100%;min-height:100vh;border:0';
    this._frame.addEventListener('load', () => this._sendAuthorization());
    this.append(this._frame);
  }

  _sendAuthorization() {
    const token = this._hass?.auth?.data?.access_token;
    if (token && this._frame?.contentWindow) {
      this._frame.contentWindow.postMessage(
        { type: 'guest_access_authorization', access_token: token },
        window.location.origin,
      );
    }
  }
}

customElements.define('guest-access-panel', GuestAccessPanel);
