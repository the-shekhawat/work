// A WebSocket look-alike that talks to the server over plain HTTP (send + poll).
// Vercel can't keep WebSocket connections open, so this is the default. It exposes the same
// small surface the board uses (readyState, send, close, onopen, onmessage, onclose).
// Set VITE_WS_URL at build time to use a real WebSocket server instead.

const BASE = import.meta.env.VITE_API_URL || '';
const FAST_MS = 350; // while in a video call, so connection setup is quick
const NORMAL_MS = 800;
const HIDDEN_MS = 4000; // background tabs poll slowly
const MAX_FAILS = 4;

export function createSocket({ code, token }) {
  const wsUrl = import.meta.env.VITE_WS_URL;
  if (wsUrl) return new WebSocket(`${wsUrl}?token=${encodeURIComponent(token)}`);
  return new HttpSocket(token);
}

class HttpSocket {
  constructor(token) {
    this.token = token;
    this.readyState = 0; // 0 connecting, 1 open, 3 closed (same numbers as WebSocket)
    this.peerId = null;
    this.cursor = 0;
    this.seen = new Set(); // event numbers already delivered (polls overlap on purpose)
    this.fails = 0;
    this.fast = false;
    this.timer = null;
    this.queue = Promise.resolve(); // one request at a time, so messages arrive in order
    this.onopen = this.onmessage = this.onclose = null;
    setTimeout(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.();
    }, 0);
  }

  async request(path, { method = 'POST', body } = {}) {
    const res = await fetch(`${BASE}/api/rt${path}`, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      keepalive: path === '/leave',
    });
    if (res.status === 401) throw Object.assign(new Error('unauthorized'), { code: 4401 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  deliver(messages) {
    for (const data of messages ?? []) this.onmessage?.({ data: JSON.stringify(data) });
  }

  fail(err) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    clearTimeout(this.timer);
    this.onclose?.({ code: err?.code === 4401 ? 4401 : 1006 });
  }

  send(raw) {
    if (this.readyState !== 1) return;
    const msg = JSON.parse(raw);
    this.queue = this.queue
      .then(() => this.dispatch(msg))
      .catch((err) => this.fail(err));
  }

  async dispatch(msg) {
    if (this.readyState !== 1) return;
    if (msg.type === 'join') {
      const out = await this.request('/join', { body: { code: msg.code } });
      if (out.peerId) {
        this.peerId = out.peerId;
        this.cursor = out.cursor;
      }
      this.deliver(out.messages);
      if (out.peerId) this.schedule();
      return;
    }
    if (!this.peerId) return;
    if (msg.type === 'call_join') this.fast = true;
    if (msg.type === 'call_leave') this.fast = false;
    const out = await this.request('/send', { body: { peerId: this.peerId, msg } });
    if (out.gone) return this.fail();
    this.deliver(out.messages);
  }

  schedule() {
    clearTimeout(this.timer);
    if (this.readyState !== 1) return;
    const delay = document.hidden ? HIDDEN_MS : this.fast ? FAST_MS : NORMAL_MS;
    this.timer = setTimeout(() => this.poll(), delay);
  }

  async poll() {
    try {
      const out = await this.request(`/poll?peerId=${encodeURIComponent(this.peerId)}&cursor=${this.cursor}`, { method: 'GET' });
      if (this.readyState !== 1) return;
      if (out.gone) return this.fail(); // session expired (for example the laptop slept): reconnect
      this.fails = 0;
      this.cursor = out.cursor;
      const fresh = [];
      for (const e of out.events) {
        if (this.seen.has(e.seq)) continue;
        this.seen.add(e.seq);
        fresh.push(e.data);
      }
      for (const seq of this.seen) if (seq < this.cursor - 100) this.seen.delete(seq);
      this.deliver(fresh);
    } catch (err) {
      if (err.code === 4401) return this.fail(err);
      if (++this.fails >= MAX_FAILS) return this.fail(err);
    }
    this.schedule();
  }

  close() {
    if (this.readyState === 3) return;
    const peerId = this.peerId;
    this.readyState = 3;
    clearTimeout(this.timer);
    if (peerId) this.request('/leave', { body: { peerId } }).catch(() => {});
    // A deliberate close does not call onclose, matching how the board treats its own cleanup.
  }
}
