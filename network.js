import { SUPABASE_URL, SUPABASE_ANON_KEY, supabaseConfigured } from './config.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const roomKey = 'deathrun_rooms_v1';
const now = () => Date.now();
const staleMs = 45000;

function code5() {
  return Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
}

function playerId() {
  // Per-tab identity: two tabs on one device must be two different players.
  // sessionStorage survives reloads/backgrounding but is not shared by tabs.
  let id = sessionStorage.getItem('deathrun_pid');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `p${Math.random().toString(36).slice(2)}${Date.now()}`);
    sessionStorage.setItem('deathrun_pid', id);
  }
  return id;
}

function publicRoom(r) {
  return {
    code: r.code, name: r.name, hostId: r.hostId, hostName: r.hostName,
    mapId: r.mapId, maxPlayers: r.maxPlayers, isPublic: r.isPublic,
    status: r.status, rounds: r.rounds, playerCount: r.playerCount || 1,
    updatedAt: r.updatedAt,
  };
}

class BaseNet {
  constructor() {
    this.playerId = playerId();
    this.handlers = {};
    this.room = null;
    this.isHost = false;
    this.mode = 'none';
    this.heartbeatTimer = null;
    this.maintenanceTimer = null;
  }
  on(name, fn) { this.handlers[name] = fn; }
  emit(name, ...args) { this.handlers[name]?.(...args); }
  async init() {}
  async listRooms() { return []; }
  async verifyRoom() { return true; }
  async createRoom() { throw new Error('Not implemented'); }
  async joinRoom() { throw new Error('Not implemented'); }
  async leaveRoom() {}
  async updateRoom() {}
  send() {}
  async destroy() { await this.leaveRoom(); }
  startTimers() {
    clearInterval(this.heartbeatTimer);
    clearInterval(this.maintenanceTimer);
    this.heartbeatTimer = setInterval(() => this.heartbeat(), 4000);
    this.maintenanceTimer = setInterval(() => this.maintenance(), 2500);
  }
}

// ---------------------------------------------------------------------------
// Local demo transport: same-origin tabs only. It mirrors the Supabase API so
// hosting, joining, rounds and traps can be tested without any setup.
// ---------------------------------------------------------------------------
class LocalNet extends BaseNet {
  constructor() {
    super();
    this.mode = 'local';
    this.bus = new BroadcastChannel('deathrun-local-bus');
    this.bus.onmessage = () => {};
    this.roomBC = null;
    this.presence = new Map();
    this.name = 'Player';
    this.color = '#ff5d8f';
  }
  setProfile(name, color) { this.name = name; this.color = color; }
  readAll() {
    try { return JSON.parse(localStorage.getItem(roomKey) || '{}'); } catch { return {}; }
  }
  writeAll(all) { localStorage.setItem(roomKey, JSON.stringify(all)); }
  async verifyRoom() {
    if (!this.room) return false;
    const r = this.readAll()[this.room.code];
    return !!(r && r.players && r.players[this.playerId]);
  }
  async listRooms() {
    const all = this.readAll();
    return Object.values(all)
      .filter((r) => r.isPublic && now() - r.updatedAt < staleMs && Object.keys(r.players || {}).length)
      .map(publicRoom)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }
  async createRoom(opts) {
    const code = code5();
    const room = {
      code, name: opts.name, hostId: this.playerId, hostName: opts.playerName,
      mapId: opts.mapId, maxPlayers: opts.maxPlayers, isPublic: opts.isPublic,
      status: 'waiting', rounds: opts.rounds, updatedAt: now(), playerCount: 1,
      players: { [this.playerId]: { id: this.playerId, name: opts.playerName, color: opts.color, lastSeen: now() } },
    };
    const all = this.readAll();
    all[code] = room;
    this.writeAll(all);
    this.room = publicRoom(room);
    this.isHost = true;
    this.openRoomChannel();
    this.startTimers();
    return this.room;
  }
  async joinRoom(code) {
    code = code.toUpperCase();
    const all = this.readAll();
    const room = all[code];
    if (!room) throw new Error('Room not found. Check the code?');
    if (room.status !== 'waiting') throw new Error('That round already started. Try another room.');
    if (Object.keys(room.players || {}).length >= room.maxPlayers) throw new Error('Room is full.');
    room.players[this.playerId] = { id: this.playerId, name: this.name, color: this.color, lastSeen: now() };
    room.updatedAt = now();
    all[code] = room;
    this.writeAll(all);
    this.room = publicRoom(room);
    this.isHost = room.hostId === this.playerId;
    this.openRoomChannel();
    this.startTimers();
    this.roomBC.postMessage({ kind: 'roomUpdate' });
    return this.room;
  }
  openRoomChannel() {
    this.roomBC?.close();
    this.roomBC = new BroadcastChannel(`deathrun-room-${this.room.code}`);
    this.roomBC.onmessage = (e) => {
      const m = e.data;
      if (m.kind === 'msg') this.emit('message', m.msg);
      else if (m.kind === 'roomUpdate') this.refreshRoom();
      else if (m.kind === 'ping') {
        this.presence.set(m.player.id, { ...m.player, lastSeen: now() });
        this.emit('presence', [...this.presence.values()]);
      }
    };
    this.presence.set(this.playerId, { id: this.playerId, name: this.name, color: this.color, lastSeen: now() });
    this.emit('presence', [...this.presence.values()]);
  }
  refreshRoom() {
    if (!this.room) return;
    const r = this.readAll()[this.room.code];
    if (!r) {
      this.emit('error', 'The room closed.');
      return;
    }
    this.room = publicRoom(r);
    this.isHost = r.hostId === this.playerId;
    this.emit('room', this.room);
    const players = Object.values(r.players || {}).map((p) => ({ ...p, lastSeen: now() }));
    this.presence = new Map(players.map((p) => [p.id, p]));
    this.emit('presence', players);
  }
  async heartbeat() {
    if (!this.room) return;
    const all = this.readAll();
    const r = all[this.room.code];
    if (!r) return;
    if (r.players[this.playerId]) r.players[this.playerId].lastSeen = now();
    r.playerCount = Object.keys(r.players).length;
    if (this.isHost) {
      r.updatedAt = now();
      r.name = this.room.name;
      r.mapId = this.room.mapId;
      r.rounds = this.room.rounds;
      r.maxPlayers = this.room.maxPlayers;
      r.status = this.room.status;
      r.hostId = this.playerId;
      r.hostName = this.name;
    }
    all[this.room.code] = r;
    this.writeAll(all);
    this.roomBC?.postMessage({ kind: 'ping', player: { id: this.playerId, name: this.name, color: this.color } });
    this.roomBC?.postMessage({ kind: 'roomUpdate' });
  }
  async maintenance() {
    if (!this.room) return;
    const all = this.readAll();
    const r = all[this.room.code];
    if (!r) return;
    let changed = false;
    for (const [id, p] of Object.entries(r.players || {})) {
      if (now() - p.lastSeen > 10000) { delete r.players[id]; changed = true; }
    }
    const ids = Object.keys(r.players || {}).sort();
    if (ids.length && (!r.players[r.hostId] || now() - r.players[r.hostId].lastSeen > 10000)) {
      const newHost = ids[0];
      r.hostId = newHost;
      r.hostName = r.players[newHost].name;
      r.updatedAt = now();
      changed = true;
    }
    if (!ids.length) { delete all[this.room.code]; this.writeAll(all); return; }
    if (changed) {
      all[this.room.code] = r;
      this.writeAll(all);
      this.roomBC?.postMessage({ kind: 'roomUpdate' });
    }
    this.refreshRoom();
  }
  async updateRoom(patch) {
    if (!this.room) return;
    Object.assign(this.room, patch);
    const all = this.readAll();
    const r = all[this.room.code];
    if (r) {
      Object.assign(r, patch, { updatedAt: now() });
      all[this.room.code] = r;
      this.writeAll(all);
    }
    this.roomBC?.postMessage({ kind: 'roomUpdate' });
  }
  send(msg) {
    this.roomBC?.postMessage({ kind: 'msg', msg: { ...msg, from: this.playerId } });
  }
  async leaveRoom() {
    if (!this.room) return;
    const code = this.room.code;
    const all = this.readAll();
    const r = all[code];
    if (r) {
      delete r.players[this.playerId];
      const ids = Object.keys(r.players || {});
      if (!ids.length) delete all[code];
      else {
        if (r.hostId === this.playerId) {
          r.hostId = ids.sort()[0];
          r.hostName = r.players[r.hostId].name;
        }
        r.updatedAt = now();
        all[code] = r;
      }
      this.writeAll(all);
    }
    this.roomBC?.postMessage({ kind: 'roomUpdate' });
    this.roomBC?.close();
    this.roomBC = null;
    this.room = null;
    this.isHost = false;
    this.presence.clear();
    clearInterval(this.heartbeatTimer);
    clearInterval(this.maintenanceTimer);
  }
}

// ---------------------------------------------------------------------------
// Supabase transport: rooms and heartbeats live in Postgres; gameplay messages
// use Realtime broadcast/presence. All clients are static GitHub Pages files.
// ---------------------------------------------------------------------------
class SupabaseNet extends BaseNet {
  constructor() {
    super();
    this.mode = 'supabase';
    this.client = null;
    this.channel = null;
    this.name = 'Player';
    this.color = '#ff5d8f';
    this.presence = new Map();
    this.hostMissingSince = 0;
    this.lastRoomPatch = {};
  }
  async init() {
    const { createClient } = await import('./vendor/supabase.js');
    this.client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 30 } },
    });
  }
  setProfile(name, color) { this.name = name; this.color = color; }
  mapRow(r) {
    return {
      code: r.id, name: r.name, hostId: r.host_id, hostName: r.host_name,
      mapId: r.map_id, maxPlayers: r.max_players, isPublic: r.is_public,
      status: r.status, rounds: r.rounds, playerCount: r.player_count,
      updatedAt: new Date(r.updated_at).getTime(),
    };
  }
  rowPatch(patch) {
    const out = {};
    const map = {
      name: 'name', hostId: 'host_id', hostName: 'host_name', mapId: 'map_id',
      maxPlayers: 'max_players', isPublic: 'is_public', status: 'status',
      rounds: 'rounds', playerCount: 'player_count',
    };
    for (const [k, v] of Object.entries(patch)) if (map[k]) out[map[k]] = v;
    out.updated_at = new Date().toISOString();
    return out;
  }
  async verifyRoom() {
    if (!this.room || !this.client) return false;
    const { data, error } = await this.client.from('rooms').select('id').eq('id', this.room.code).maybeSingle();
    return !error && !!data;
  }
  async listRooms() {
    const cutoff = new Date(now() - staleMs).toISOString();
    const { data, error } = await this.client.from('rooms').select('*')
      .eq('is_public', true).gte('updated_at', cutoff).order('updated_at', { ascending: false }).limit(50);
    if (error) throw error;
    return (data || []).map((r) => this.mapRow(r));
  }
  async createRoom(opts) {
    const code = code5();
    const row = {
      id: code, name: opts.name, host_id: this.playerId, host_name: opts.playerName,
      map_id: opts.mapId, max_players: opts.maxPlayers, is_public: opts.isPublic,
      status: 'waiting', rounds: opts.rounds, player_count: 1,
      updated_at: new Date().toISOString(),
    };
    const { error } = await this.client.from('rooms').insert(row);
    if (error) throw error;
    await this.client.from('room_players').insert({ room_id: code, player_id: this.playerId, name: opts.playerName, color: opts.color });
    this.room = this.mapRow(row);
    this.isHost = true;
    await this.subscribeRoom();
    this.startTimers();
    return this.room;
  }
  async joinRoom(code) {
    code = code.toUpperCase();
    const { data, error } = await this.client.from('rooms').select('*').eq('id', code).maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('Room not found. Check the code?');
    const room = this.mapRow(data);
    if (room.status !== 'waiting') throw new Error('That round already started. Try another room.');
    if (room.playerCount >= room.maxPlayers) throw new Error('Room is full.');
    const { error: pErr } = await this.client.from('room_players').upsert({
      room_id: code, player_id: this.playerId, name: this.name, color: this.color,
      last_seen: new Date().toISOString(),
    });
    if (pErr) throw pErr;
    this.room = room;
    this.isHost = room.hostId === this.playerId;
    await this.subscribeRoom();
    this.startTimers();
    return this.room;
  }
  async subscribeRoom() {
    this.channel = this.client.channel(`room:${this.room.code}`, {
      config: { broadcast: { self: false }, presence: { key: this.playerId } },
    });
    this.channel.on('broadcast', { event: 'msg' }, ({ payload }) => this.emit('message', payload));
    this.channel.on('presence', { event: 'sync' }, () => this.syncPresence());
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Realtime connection timed out')), 12000);
      this.channel.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timer);
          await this.channel.track({ id: this.playerId, name: this.name, color: this.color });
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timer);
          reject(new Error('Could not connect to the room.'));
        }
      });
    });
    this.syncPresence();
  }
  syncPresence() {
    if (!this.channel || !this.room) return;
    const state = this.channel.presenceState();
    const players = [];
    for (const [id, metas] of Object.entries(state)) {
      const m = metas[0] || {};
      players.push({ id, name: m.name || 'Player', color: m.color || '#ff5d8f', isHost: id === this.room.hostId });
    }
    this.presence = new Map(players.map((p) => [p.id, p]));
    this.emit('presence', players);
  }
  async heartbeat() {
    if (!this.room || !this.client) return;
    await this.client.from('room_players').upsert({
      room_id: this.room.code, player_id: this.playerId, name: this.name, color: this.color,
      last_seen: new Date().toISOString(),
    });
    if (this.isHost) {
      const patch = {
        updated_at: new Date().toISOString(),
        player_count: Math.max(1, this.presence.size),
        status: this.room.status,
        map_id: this.room.mapId,
        rounds: this.room.rounds,
        max_players: this.room.maxPlayers,
        host_id: this.playerId,
        host_name: this.name,
      };
      await this.client.from('rooms').update(patch).eq('id', this.room.code);
    }
  }
  async maintenance() {
    if (!this.room) return;
    const host = this.presence.get(this.room.hostId);
    if (host) { this.hostMissingSince = 0; return; }
    if (!this.hostMissingSince) this.hostMissingSince = now();
    if (now() - this.hostMissingSince < 7000) return;
    const ids = [...this.presence.keys()].sort();
    if (ids[0] !== this.playerId) return;
    this.isHost = true;
    this.room.hostId = this.playerId;
    this.room.hostName = this.name;
    this.room.status = 'waiting';
    await this.updateRoom({ hostId: this.playerId, hostName: this.name, status: 'waiting' });
    this.send({ type: 'roomReset', reason: 'Host left — new host, back to the lobby.' });
    this.emit('room', this.room);
  }
  async updateRoom(patch) {
    if (!this.room) return;
    Object.assign(this.room, patch);
    this.lastRoomPatch = { ...this.lastRoomPatch, ...patch };
    const { error } = await this.client.from('rooms').update(this.rowPatch(patch)).eq('id', this.room.code);
    if (error) this.emit('error', error.message);
  }
  send(msg) {
    this.channel?.send({ type: 'broadcast', event: 'msg', payload: { ...msg, from: this.playerId } });
  }
  async leaveRoom() {
    if (!this.room) return;
    const code = this.room.code;
    const wasHost = this.isHost;
    const others = [...this.presence.values()].filter((p) => p.id !== this.playerId);
    try {
      await this.client.from('room_players').delete().eq('room_id', code).eq('player_id', this.playerId);
      if (wasHost) {
        if (others.length) {
          const next = others.sort((a, b) => a.id.localeCompare(b.id))[0];
          await this.client.from('rooms').update({
            host_id: next.id, host_name: next.name, player_count: others.length,
            updated_at: new Date().toISOString(),
          }).eq('id', code);
        } else {
          await this.client.from('rooms').delete().eq('id', code);
        }
      }
      await this.channel?.untrack();
      await this.client.removeChannel(this.channel);
    } catch { /* page may be unloading */ }
    this.channel = null;
    this.room = null;
    this.isHost = false;
    this.presence.clear();
    clearInterval(this.heartbeatTimer);
    clearInterval(this.maintenanceTimer);
  }
}

export async function createNet() {
  if (supabaseConfigured()) {
    const net = new SupabaseNet();
    await net.init();
    return net;
  }
  return new LocalNet();
}

export { supabaseConfigured };
