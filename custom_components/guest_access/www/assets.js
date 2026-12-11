(() => {
  'use strict';

  const status = document.querySelector('#status');
  const controls = document.querySelector('#controls');
  const api = '/api/guest_access';

  function say(text, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
    status.hidden = false;
  }

  function device() {
    let id = localStorage.getItem('guest_access_device_v1');
    if (!/^[a-f0-9]{64}$/.test(id || '')) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      id = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('guest_access_device_v1', id);
    }
    return id;
  }

  function addActionButton(action, label, command) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const response = await fetch(`${api}/action`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action_id: action.id, ...(command ? { command } : {}) }),
        });
        if (!response.ok) throw Error('This action is no longer available');
        say(`${label} completed`);
      } catch (error) {
        say(error.message, true);
      } finally {
        button.disabled = false;
      }
    });
    controls.append(button);
  }

  function show(data) {
    document.querySelector('#greeting').textContent = `Welcome, ${data.name || 'Guest'}`;
    controls.replaceChildren();
    for (const action of data.actions || []) {
      if (action.service === 'light.control') {
        addActionButton(action, `Turn on · ${action.label}`, 'turn_on');
        addActionButton(action, `Turn off · ${action.label}`, 'turn_off');
      } else {
        addActionButton(action, action.label, null);
      }
    }
    controls.hidden = false;
    status.hidden = true;
  }

  async function main() {
    try {
      let response = await fetch(`${api}/action`, { credentials: 'same-origin' });
      if (response.ok) {
        show(await response.json());
        return;
      }
      const [guestId, secret] = decodeURIComponent(location.hash.slice(1)).split('.', 2);
      if (!guestId || !secret) {
        say('Open the guest link provided by your host.', true);
        return;
      }
      history.replaceState(null, '', location.pathname);
      response = await fetch(`${api}/session`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guest_id: guestId,
          secret,
          device_id: device(),
          platform: navigator.userAgentData?.platform || navigator.platform || 'Browser',
        }),
      });
      const result = await response.json();
      if (result.pending) {
        say('This browser is waiting for host approval. Ask your host to approve it.');
        return;
      }
      if (!response.ok) throw Error(result.error || 'This guest link is invalid or has been revoked');
      show(result);
    } catch (error) {
      say(error.message || 'Unable to open guest access', true);
    }
  }

  void main();
})();
