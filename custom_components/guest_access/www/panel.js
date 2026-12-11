class GuestAccessPanel extends HTMLElement {
  set hass(hass) {
    this._hass = hass;
  }

  connectedCallback() {
    if (!this._handleMessage) {
      this._handleMessage = (event) => {
        if (event.origin !== window.location.origin || event.source !== this._frame?.contentWindow) return;
        const message = event.data;
        if (message?.type !== 'guest_access_api_request' || typeof message.request_id !== 'string') return;
        if (message.endpoint !== '/api/guest_access/admin' || !['GET', 'POST'].includes(message.method)) return;
        void this._proxyApiRequest(message);
      };
      window.addEventListener('message', this._handleMessage);
    }
    if (this._frame) {
      this._sendPanelConnected();
      return;
    }
    this.style.display = 'block';
    this.style.width = '100%';
    this.style.height = '100%';
    this._frame = document.createElement('iframe');
    this._frame.src = '/guest-access/admin';
    this._frame.title = 'Guest Access dashboard';
    this._frame.style.cssText = 'display:block;width:100%;height:100%;min-height:100vh;border:0';
    this._frame.addEventListener('load', () => this._sendPanelConnected());
    this.append(this._frame);
  }

  disconnectedCallback() {
    if (this._handleMessage) window.removeEventListener('message', this._handleMessage);
    this._handleMessage = null;
  }

  _sendPanelConnected() {
    this._frame?.contentWindow?.postMessage(
      { type: 'guest_access_panel_connected' },
      window.location.origin,
    );
  }

  async _proxyApiRequest(message) {
    let status = 0;
    let body = '';
    try {
      if (typeof this._hass?.fetchWithAuth !== 'function') throw new Error('Home Assistant authentication is not ready');
      const options = { method: message.method };
      if (message.method === 'POST') {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(message.body ?? {});
      }
      const response = await this._hass.fetchWithAuth(message.endpoint, options);
      status = response.status;
      body = await response.text();
    } catch (error) {
      body = error?.message || 'Home Assistant request failed';
    }
    this._frame?.contentWindow?.postMessage(
      { type: 'guest_access_api_response', request_id: message.request_id, status, body },
      window.location.origin,
    );
  }
}

customElements.define('guest-access-panel', GuestAccessPanel);
