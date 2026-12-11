class GuestAccessPanel extends HTMLElement {
  connectedCallback() {
    if (this._frame) return;
    this.style.display = 'block';
    this.style.width = '100%';
    this.style.height = '100%';
    this._frame = document.createElement('iframe');
    this._frame.src = '/guest-access/admin';
    this._frame.title = 'Guest Access dashboard';
    this._frame.style.cssText = 'display:block;width:100%;height:100%;min-height:100vh;border:0';
    this.append(this._frame);
  }
}

customElements.define('guest-access-panel', GuestAccessPanel);
