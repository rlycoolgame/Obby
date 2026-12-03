import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  PHYS, PLAYER_COLORS, CHECKPOINTS, PLATES, SAC_PLATE, RESCUE_ZONE,
  CANNON, FINISH_ZONE,
} from './shared/course.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.static(path.join(__dirname, 'public')));
app.use('/shared', express.static(path.join(__dirname, 'shared')));
app.get('/vendor/three.module.js', (_req, res) => {
  res.sendFile(path.join(__dirname, 'node_modules/three/build/three.module.js'));
});

const server = createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3300;

const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const now = () => Date.now();
const rnd = (a, b) => a + Math.random() * (b - a);

function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function spawnAt(cp) {
  return { x: cp.x + rnd(-1.4, 1.4), y: cp.y + 0.1, z: cp.z + rnd(-1.4, 1.4) };
}

function newPlayer(id, name, ws, isHost) {
  const cp = CHECKPOINTS[0];
  const s = spawnAt(cp);
  return {
    id, name: (name || 'Obbyist').slice(0, 16), ws, isHost,
    color: 0, x: s.x, y: s.y, z: s.z, yaw: Math.PI, vx: 0, vy: 0, vz: 0,
    state: 'alive', checkpoint: 0, deaths: 0, grim: false,
    respawnAt: 0, smiteAt: 0, reviveAt: 0, phaseAt: 0, selfAt: 0,
    place: 0, finishTime: 0, launchEnd: 0,
  };
}

function createRoom(mode) {
  const room = {
    code: mode === 'solo' ? 'SOLO' : makeCode(),
    mode, // 'solo' | 'party'
    phase: 'lobby', // 'lobby' | 'play' | 'podium'
    players: new Map(),
    hostId: null,
    startTime: 0,
    finishCount: 0,
    podiumAt: 0,
    grimAt: 0,
    gates: null,
    cannonLoaded: null,
    cannonAutoAt: 0,
    lastTick: now(),
  };
  room.gates = freshGates();
  return room;
}

function freshGates() {
  return {
    platesOpen: false,
    platesTimer: 0,
    sacOpen: false,
    sacRescued: false,
    stairs: false,
    finalOpen: false,
    phaseUntil: 0,
  };
}

function publicPlayer(p) {
  return {
    id: p.id, name: p.name, color: p.color, x: p.x, y: p.y, z: p.z, yaw: p.yaw,
    vx: p.vx, vy: p.vy, vz: p.vz, state: p.state, checkpoint: p.checkpoint,
    deaths: p.deaths, grim: p.grim, place: p.place, finishTime: p.finishTime,
    isHost: p.isHost,
  };
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg) {
  const data = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.ws.readyState === 1) p.ws.send(data);
  }
}

function announce(room, text, color) {
  broadcast(room, { type: 'event', kind: 'announce', text, color });
}

function sound(room, name, x, y, z) {
  broadcast(room, { type: 'event', kind: 'sound', name, x, y, z });
}

function gatesMsg(room) {
  return {
    type: 'gates',
    platesOpen: room.gates.platesOpen,
    sacOpen: room.gates.sacOpen,
    sacRescued: room.gates.sacRescued,
    stairs: room.gates.stairs,
    finalOpen: room.gates.finalOpen,
    phaseRemaining: Math.max(0, room.gates.phaseUntil - now()),
    cannonLoaded: room.cannonLoaded,
  };
}

function syncGates(room) {
  broadcast(room, gatesMsg(room));
}

function alivePlayers(room) {
  return [...room.players.values()].filter((p) => p.state === 'alive');
}

function killPlayer(room, p, reason, extra = {}) {
  if (p.state === 'dead' || room.phase !== 'play') return;
  p.state = 'dead';
  p.deaths++;
  p.respawnAt = now() + 2600;
  const vx = extra.vx ?? p.vx ?? 0;
  const vy = extra.vy ?? Math.max(p.vy ?? 0, 2);
  const vz = extra.vz ?? p.vz ?? 0;
  broadcast(room, {
    type: 'event', kind: 'death', id: p.id, reason,
    x: p.x, y: p.y, z: p.z, vx, vy, vz, by: extra.by || null,
  });
  sound(room, reason === 'smite' ? 'bonk' : 'boing', p.x, p.y, p.z);
}

function respawnPlayer(room, p, x, y, z, rescued = false) {
  const cp = CHECKPOINTS[p.checkpoint];
  const s = x === undefined ? spawnAt(cp) : { x, y, z };
  p.x = s.x; p.y = s.y; p.z = s.z; p.vx = 0; p.vy = 0; p.vz = 0;
  p.state = 'alive';
  p.respawnAt = 0;
  broadcast(room, { type: 'event', kind: 'respawn', id: p.id, x: p.x, y: p.y, z: p.z, rescued });
}

function setGrim(room, p) {
  for (const q of room.players.values()) q.grim = false;
  if (p) {
    p.grim = true;
    room.grimAt = now() + 45000;
    broadcast(room, { type: 'event', kind: 'grim', id: p.id });
    announce(room, `💀 ${p.name} now holds the power between LIFE and DEATH. Try to be cool about it.`, '#d9a0ff');
    sound(room, 'grim');
  } else {
    broadcast(room, { type: 'event', kind: 'grim', id: null });
  }
}

function startGame(room) {
  room.phase = 'play';
  room.startTime = now();
  room.finishCount = 0;
  room.podiumAt = 0;
  room.gates = freshGates();
  room.cannonLoaded = null;
  room.cannonAutoAt = 0;
  let i = 0;
  for (const p of room.players.values()) {
    p.color = i++;
    p.checkpoint = 0;
    p.deaths = 0;
    p.place = 0;
    p.finishTime = 0;
    p.grim = false;
    const s = spawnAt(CHECKPOINTS[0]);
    p.x = s.x; p.y = s.y; p.z = s.z; p.state = 'alive';
    p.smiteAt = p.reviveAt = p.phaseAt = p.selfAt = 0;
  }
  broadcast(room, {
    type: 'start',
    mode: room.mode,
    serverNow: now(),
    players: [...room.players.values()].map(publicPlayer),
  });
  syncGates(room);
  if (room.mode === 'solo') {
    const p = [...room.players.values()][0];
    p.grim = true;
    broadcast(room, { type: 'event', kind: 'grim', id: p.id });
    announce(room, 'Solo mode: you are your own Grim Reaper. F toggles the ghost bridge. Q bonks you. For fun.', '#d9a0ff');
  } else {
    room.grimAt = now() + 12000;
  }
}

function endGame(room) {
  room.phase = 'podium';
  const standings = [...room.players.values()]
    .map((p) => ({ id: p.id, name: p.name, color: p.color, deaths: p.deaths, place: p.place, finishTime: p.finishTime }))
    .sort((a, b) => (a.place || 99) - (b.place || 99) || a.deaths - b.deaths);
  broadcast(room, { type: 'event', kind: 'podium', standings });
  sound(room, 'win');
}

function resetToLobby(room) {
  room.phase = 'lobby';
  room.gates = freshGates();
  for (const p of room.players.values()) {
    p.grim = false;
    p.state = 'alive';
    p.checkpoint = 0;
    p.place = 0;
  }
  broadcast(room, { type: 'lobby', ...lobbyInfo(room) });
}

function lobbyInfo(room) {
  return {
    code: room.code,
    mode: room.mode,
    hostId: room.hostId,
    players: [...room.players.values()].map((p) => ({ id: p.id, name: p.name, color: p.color, isHost: p.isHost })),
  };
}

function dist2D(a, b) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function onSacPlate(p) {
  return Math.abs(p.x - SAC_PLATE.x) < 1.2 && Math.abs(p.z - SAC_PLATE.z) < 1.2 && Math.abs(p.y - SAC_PLATE.y) < 1.4;
}

function inRescueZone(p) {
  return p.x > RESCUE_ZONE.minX && p.x < RESCUE_ZONE.maxX &&
    p.z > RESCUE_ZONE.minZ && p.z < RESCUE_ZONE.maxZ &&
    Math.abs(p.y - RESCUE_ZONE.y) < 2;
}

function tick(room) {
  const t = now();
  const dt = Math.min(0.2, (t - room.lastTick) / 1000);
  room.lastTick = t;
  if (room.phase !== 'play') return;

  const players = [...room.players.values()];
  const alive = players.filter((p) => p.state === 'alive' || p.state === 'launched');

  // Respawn timers
  for (const p of players) {
    if (p.state === 'dead' && p.respawnAt && t >= p.respawnAt) respawnPlayer(room, p);
    if (p.state === 'dead' && p.y < PHYS.killY - 10) { p.y = PHYS.killY; }
    // Launched flight
    if (p.state === 'launched' && t >= p.launchEnd) {
      p.state = 'alive';
      p.x = CANNON.to.x; p.y = CANNON.to.y; p.z = CANNON.to.z;
      broadcast(room, { type: 'event', kind: 'land', id: p.id, x: p.x, y: p.y, z: p.z });
    }
  }

  // Checkpoints
  for (const p of alive) {
    const next = CHECKPOINTS[p.checkpoint + 1];
    if (!next) continue;
    if (Math.hypot(p.x - next.x, p.z - next.z) < 2.4 && Math.abs(p.y - next.y) < 2.5) {
      p.checkpoint = next.id;
      if (next.finish && !p.place) {
        p.place = ++room.finishCount;
        p.finishTime = t - room.startTime;
        broadcast(room, {
          type: 'event', kind: 'finish', id: p.id, name: p.name,
          place: p.place, time: p.finishTime, deaths: p.deaths,
        });
        sound(room, 'win');
        if (room.mode === 'solo' || room.finishCount >= players.length) {
          room.podiumAt = t + 1500;
        } else if (!room.podiumAt) {
          room.podiumAt = t + 30000;
          announce(room, `${p.name} finished! 30 seconds for everyone else, then the podium.`, '#90e0a0');
        }
      } else if (!next.finish) {
        broadcast(room, { type: 'event', kind: 'checkpoint', id: p.id, cp: next.id, name: next.name });
        sound(room, 'checkpoint', next.x, next.y, next.z);
      }
    }
  }

  // Plate gate (Buddy Buttons)
  if (!room.gates.platesOpen) {
    const active = room.mode === 'solo' ? [PLATES[0]] : PLATES;
    const needed = room.mode === 'solo' ? 1 : Math.min(alive.length, active.length);
    const occupied = new Set();
    for (const p of alive) {
      for (const plate of active) {
        if (Math.abs(p.x - plate.x) < 1.15 && Math.abs(p.z - plate.z) < 1.15 && Math.abs(p.y - plate.y) < 1.3) {
          occupied.add(plate.id);
        }
      }
    }
    if (occupied.size >= needed && needed > 0) {
      room.gates.platesTimer += dt;
      if (room.gates.platesTimer >= 0.8) {
        room.gates.platesOpen = true;
        announce(room, '🔔 Buddy buttons satisfied! The door is open. Friendship wins.', '#90e0a0');
        sound(room, 'door');
        syncGates(room);
      }
    } else {
      room.gates.platesTimer = 0;
    }
  }

  // Sacrifice gate
  if (!room.gates.sacRescued) {
    const holders = alive.filter(onSacPlate);
    if (room.mode === 'solo') {
      if (holders.length > 0) {
        room.gates.sacRescued = true;
        room.gates.sacOpen = true;
        announce(room, '🚪 Solo privilege: the sacrifice door just opens. You’re welcome.', '#90e0a0');
        sound(room, 'door');
        syncGates(room);
      }
    } else {
      const wasOpen = room.gates.sacOpen;
      room.gates.sacOpen = holders.length > 0;
      if (wasOpen !== room.gates.sacOpen) syncGates(room);
      if (holders.length > 0) {
        const others = alive.filter((p) => !holders.includes(p));
        if (others.length > 0 && others.every(inRescueZone)) {
          room.gates.sacRescued = true;
          room.gates.sacOpen = true;
          const names = holders.map((h) => h.name).join(' & ');
          for (const h of holders) respawnPlayer(room, h, CHECKPOINTS[3].x, CHECKPOINTS[3].y + 0.2, CHECKPOINTS[3].z, true);
          announce(room, `🦸 ${names} held the plate like an absolute legend. GARY HAS BEEN RESCUED.`, '#ffd25d');
          sound(room, 'rescue');
          syncGates(room);
        }
      }
    }
  }

  // Cannon loading + launch
  if (room.cannonLoaded) {
    const p = room.players.get(room.cannonLoaded);
    if (!p || p.state !== 'alive' || dist2D(p, CANNON.load) > CANNON.load.r + 0.6) {
      room.cannonLoaded = null;
      room.cannonAutoAt = 0;
      syncGates(room);
    }
  }
  if (!room.cannonLoaded) {
    const p = alive.find((q) => q.state === 'alive' && dist2D(q, CANNON.load) < CANNON.load.r && Math.abs(q.y - CANNON.load.y) < 1.2);
    if (p) {
      room.cannonLoaded = p.id;
      room.cannonAutoAt = room.mode === 'solo' ? t + 1400 : 0;
      announce(room, `🧨 ${p.name} is in the cannon. ${room.mode === 'solo' ? 'Auto-yeet in 1.4 seconds.' : 'Someone hit the big red button!'}`);
      syncGates(room);
    }
  } else {
    const loaded = room.players.get(room.cannonLoaded);
    const buttonPushed = alive.some((q) => q.id !== room.cannonLoaded && q.state === 'alive' &&
      dist2D(q, CANNON.button) < CANNON.button.r && Math.abs(q.y - CANNON.button.y) < 1.2);
    const auto = room.cannonAutoAt && t >= room.cannonAutoAt;
    if (loaded && loaded.state === 'alive' && (buttonPushed || auto)) {
      loaded.state = 'launched';
      loaded.launchEnd = t + CANNON.flightTime * 1000;
      room.cannonLoaded = null;
      room.cannonAutoAt = 0;
      broadcast(room, {
        type: 'event', kind: 'launch', id: loaded.id,
        from: CANNON.from, to: CANNON.to, duration: CANNON.flightTime,
      });
      announce(room, `🚀 ${loaded.name} has been YEETED. Physics is a suggestion.`, '#ffd25d');
      sound(room, 'yeet');
      syncGates(room);
    }
  }

  // Sky plate -> stairs + final door
  if (!room.gates.stairs) {
    const onSky = alive.some((p) => Math.hypot(p.x - CANNON.skyPlate.x, p.z - CANNON.skyPlate.z) < CANNON.skyPlate.r &&
      Math.abs(p.y - CANNON.skyPlate.y) < 1.5);
    if (onSky) {
      room.gates.stairs = true;
      room.gates.finalOpen = true;
      announce(room, '🪜 Stairs deployed for the peasants. Final door open!', '#90e0a0');
      sound(room, 'door');
      syncGates(room);
    }
  }

  // Grim rotation
  if (room.mode !== 'solo' && room.grimAt && t >= room.grimAt) {
    const candidates = alive.filter((p) => p.state === 'alive');
    if (candidates.length) {
      const next = candidates[Math.floor(Math.random() * candidates.length)];
      setGrim(room, next);
    } else {
      room.grimAt = t + 5000;
    }
  }

  // Podium
  if (room.podiumAt && t >= room.podiumAt) {
    room.podiumAt = 0;
    endGame(room);
  }

  // Snapshot
  broadcast(room, {
    type: 'snapshot',
    serverNow: t,
    players: players.map(publicPlayer),
    cannonLoaded: room.cannonLoaded,
    phaseRemaining: Math.max(0, room.gates.phaseUntil - t),
  });
}

// --- WebSocket handling ---
let nextId = 1;

wss.on('connection', (ws) => {
  const id = 'p' + nextId++;
  let room = null;
  let player = null;

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'join') {
      if (room) return;
      const name = String(msg.name || 'Obbyist').slice(0, 16);
      if (msg.mode === 'solo') {
        room = createRoom('solo');
        room.code = 'SOLO-' + id;
        rooms.set(room.code, room);
        player = newPlayer(id, name, ws, true);
        room.players.set(id, player);
        room.hostId = id;
        player.color = 0;
        send(ws, { type: 'welcome', id, code: room.code, mode: 'solo' });
        startGame(room);
        room.lastTick = now();
        room.timer = setInterval(() => tick(room), 50);
        return;
      }

      if (msg.mode === 'create') {
        room = createRoom('party');
        rooms.set(room.code, room);
      } else {
        const code = String(msg.code || '').toUpperCase().trim();
        room = rooms.get(code);
        if (!room || room.mode !== 'party') {
          send(ws, { type: 'error', message: 'Room not found. Check the code?' });
          room = null;
          return;
        }
        if (room.phase !== 'lobby') {
          send(ws, { type: 'error', message: 'That game already started. Spectating is not a thing yet.' });
          room = null;
          return;
        }
        if (room.players.size >= 4) {
          send(ws, { type: 'error', message: 'Room is full (4 max). Go make your own bad decisions.' });
          room = null;
          return;
        }
      }

      player = newPlayer(id, name, ws, room.players.size === 0);
      player.color = room.players.size;
      room.players.set(id, player);
      if (!room.hostId) room.hostId = id;
      send(ws, { type: 'welcome', id, code: room.code, mode: 'party' });
      broadcast(room, { type: 'lobby', ...lobbyInfo(room) });
      if (!room.timer) {
        room.lastTick = now();
        room.timer = setInterval(() => tick(room), 50);
      }
      return;
    }

    if (!room || !player) return;

    if (msg.type === 'start') {
      if (room.mode !== 'party' || player.id !== room.hostId || room.phase !== 'lobby') return;
      if (room.players.size < 2) {
        send(ws, { type: 'error', message: 'Need at least 2 players. Open another browser tab, you coward.' });
        return;
      }
      startGame(room);
      return;
    }

    if (msg.type === 'again') {
      if (room.mode === 'party' && player.id === room.hostId && room.phase === 'podium') {
        resetToLobby(room);
      } else if (room.mode === 'solo' && room.phase === 'podium') {
        startGame(room);
      }
      return;
    }

    if (msg.type === 'state') {
      if (room.phase !== 'play') return;
      if (player.state === 'launched') return;
      const nums = ['x', 'y', 'z', 'yaw', 'vx', 'vy', 'vz'];
      for (const k of nums) {
        if (typeof msg[k] !== 'number' || !Number.isFinite(msg[k])) return;
      }
      player.x = msg.x; player.y = msg.y; player.z = msg.z; player.yaw = msg.yaw;
      player.vx = msg.vx; player.vy = msg.vy; player.vz = msg.vz;
      return;
    }

    if (msg.type === 'died') {
      if (room.phase !== 'play' || player.state !== 'alive') return;
      killPlayer(room, player, String(msg.reason || 'gravity'), {
        vx: Number(msg.vx) || 0, vy: Number(msg.vy) || 0, vz: Number(msg.vz) || 0,
      });
      return;
    }

    if (msg.type === 'power') {
      if (room.phase !== 'play') return;
      const t = now();
      if (msg.power === 'self') {
        if (t < player.selfAt) return;
        player.selfAt = t + 5000;
        if (player.state === 'alive') {
          killPlayer(room, player, 'self', { vy: 6 });
          announce(room, `🤦 ${player.name} bonked themselves. Incredible scenes.`, '#ffb3c6');
        }
        return;
      }
      if (!player.grim) return;
      if (msg.power === 'smite') {
        if (t < player.smiteAt || player.state !== 'alive') return;
        let target = null;
        let best = 5;
        for (const q of room.players.values()) {
          if (q.id === player.id || q.state !== 'alive') continue;
          const d = Math.hypot(q.x - player.x, q.y - player.y, q.z - player.z);
          if (d < best) { best = d; target = q; }
        }
        if (target) {
          player.smiteAt = t + 6000;
          killPlayer(room, target, 'smite', { by: player.id, vy: 8, vx: target.x - player.x, vz: target.z - player.z });
          announce(room, `💀 ${player.name} bonked ${target.name} into next week. (${Math.round(best)}m of pure rudeness)`, '#d9a0ff');
        } else {
          send(player.ws, { type: 'event', kind: 'hint', text: 'No one close enough to smite. Friendship is safe. For now.' });
        }
        return;
      }
      if (msg.power === 'revive') {
        if (t < player.reviveAt) return;
        let target = null;
        let best = 7;
        for (const q of room.players.values()) {
          if (q.id === player.id || q.state !== 'dead') continue;
          const d = Math.hypot(q.x - player.x, q.y - player.y, q.z - player.z);
          if (d < best) { best = d; target = q; }
        }
        if (target) {
          player.reviveAt = t + 4000;
          if (target.y < PHYS.killY + 2) {
            // Reviving someone who fell into the void: put them somewhere sensible.
            respawnPlayer(room, target);
          } else {
            respawnPlayer(room, target, target.x, target.y + 0.4, target.z);
          }
          announce(room, `✨ ${player.name} has mercy on ${target.name}. Back from the void!`, '#90e0a0');
          sound(room, 'revive', target.x, target.y, target.z);
        } else {
          send(player.ws, { type: 'event', kind: 'hint', text: 'No corpses in range. Suspiciously wholesome.' });
        }
        return;
      }
      if (msg.power === 'phase') {
        if (t < player.phaseAt || player.state !== 'alive') return;
        player.phaseAt = t + (room.mode === 'solo' ? 1500 : 12000);
        room.gates.phaseUntil = t + 5000;
        announce(room, `👻 ${player.name} made the ghost bridge real for 5 seconds. What could go wrong?`, '#c9a0ff');
        sound(room, 'phase');
        syncGates(room);
        return;
      }
    }
  });

  ws.on('close', () => {
    if (!room || !player) return;
    const wasHost = room.hostId === player.id;
    room.players.delete(player.id);
    if (room.players.size === 0) {
      clearInterval(room.timer);
      rooms.delete(room.code);
      return;
    }
    if (wasHost) {
      const next = room.players.values().next().value;
      room.hostId = next.id;
      next.isHost = true;
      announce(room, `👑 ${next.name} is now the host.`, '#ffd25d');
      broadcast(room, { type: 'host', hostId: room.hostId });
    }
    if (room.phase === 'lobby') {
      let i = 0;
      for (const p of room.players.values()) p.color = i++;
      broadcast(room, { type: 'lobby', ...lobbyInfo(room) });
    }
    if (room.cannonLoaded === player.id) room.cannonLoaded = null;
    if (player.grim && room.phase === 'play') setGrim(room, null);
    syncGates(room);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Obby? More like... OH NO. running on http://0.0.0.0:${PORT}`);
});