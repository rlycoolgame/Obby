// Transport adapters so the same client code can talk to:
// - an in-browser GameServer (solo / peer-hosted multiplayer)
// - a remote peer over PeerJS (multiplayer guests)
// - a Node WebSocket server (legacy/test path)

export class LocalSocket {
  constructor() {
    this.readyState = 1;
    this.onmessage = null;
    this.onclose = null;
    this.peer = null;
    this.handlers = {};
  }

  send(data) {
    if (this.readyState !== 1 || !this.peer) return;
    this.peer._receive(data);
  }

  _receive(data) {
    if (this.handlers.message) this.handlers.message(data);
    else if (this.onmessage) this.onmessage({ data });
  }

  on(event, cb) {
    this.handlers[event] = cb;
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.peer && this.peer.handlers.close) this.peer.handlers.close();
    if (this.onclose) this.onclose();
  }
}

export function localPair() {
  const a = new LocalSocket();
  const b = new LocalSocket();
  a.peer = b;
  b.peer = a;
  return [a, b];
}

export class PeerSocket {
  constructor(conn) {
    this.conn = conn;
    this.readyState = 1;
    this.onmessage = null;
    this.onclose = null;
    this.handlers = {};
    conn.on('data', (d) => {
      const data = typeof d === 'string' ? d : JSON.stringify(d);
      if (this.handlers.message) this.handlers.message(data);
      else if (this.onmessage) this.onmessage({ data });
    });
    conn.on('close', () => {
      this.readyState = 3;
      if (this.handlers.close) this.handlers.close();
      if (this.onclose) this.onclose();
    });
    conn.on('error', () => {
      this.readyState = 3;
      if (this.handlers.close) this.handlers.close();
      if (this.onclose) this.onclose();
    });
  }

  send(data) {
    if (this.readyState === 1) this.conn.send(data);
  }

  on(event, cb) {
    this.handlers[event] = cb;
  }

  close() {
    this.readyState = 3;
    try { this.conn.close(); } catch { /* already closed */ }
  }
}