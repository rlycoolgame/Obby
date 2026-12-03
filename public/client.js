import * as THREE from 'three';
import { PHYS, PLAYER_COLORS, CHECKPOINTS, PLATES, SAC_PLATE, STAGE_HINTS } from '../shared/course.js';
import { World } from './world.js';
import { Ragdoll, Confetti } from './ragdoll.js';
import { Audio } from './audio.js';
import { clamp, damp, lerpAngle, makeTextSprite } from './util.js';
import { createGameServer } from '../shared/game-server.js';
import { localPair, PeerSocket } from './transport.js';

const $ = (id) => document.getElementById(id);
const audio = new Audio();

// --- Renderer / scene ---
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 500);
const world = new World(scene);

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// --- Game state ---
let ws = null;
let myId = null;
let mode = 'party';
let roomCode = '';
let isHost = false;
let inGame = false;
let startTimeLocal = 0;
let startServerTime = 0;
let podiumShown = false;

const gates = {
  platesOpen: false, sacOpen: false, sacRescued: false,
  stairs: false, finalOpen: false, cannonLoaded: null,
  phaseActive: false, phaseUntilLocal: 0,
};

const local = {
  pos: new THREE.Vector3(0, 0, 6),
  vel: new THREE.Vector3(),
  yaw: Math.PI,
  grounded: false,
  groundMovingId: null,
  coyote: 0,
  jumpBuffer: 0,
  state: 'alive',
  checkpoint: 0,
  deaths: 0,
  grim: false,
  launch: null,
  deathAt: 0,
  bob: 0,
};

const avatars = new Map(); // id -> avatar
const ragdolls = new Map(); // id -> Ragdoll
const confetti = [];
const keys = new Set();
const isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
if (isTouch) document.body.classList.add('touch');
const touchInput = { x: 0, y: 0 };
let sprintTouch = false;
let camYaw = 0;
let camPitch = 0.34;
let camDist = 7;
let lastSnapshot = [];
let lastPlayerListAt = 0;
let stateAccum = 0;

// --- Avatar construction ---
function createAvatar(colorIndex, name) {
  const color = new THREE.Color(PLAYER_COLORS[colorIndex % PLAYER_COLORS.length]);
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color });
  const darkMat = new THREE.MeshLambertMaterial({ color: color.clone().multiplyScalar(0.6) });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.38, 0.72, 6, 12), bodyMat);
  body.position.y = 0.85;
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), bodyMat);
  head.position.y = 1.62;
  group.add(head);

  // Eyes on +Z face
  const eyeWhite = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x141414 });
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), eyeWhite);
    eye.position.set(side * 0.12, 1.68, 0.25);
    group.add(eye);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), pupilMat);
    pupil.position.set(side * 0.12, 1.68, 0.325);
    group.add(pupil);
  }
  const footGeo = new THREE.BoxGeometry(0.24, 0.16, 0.36);
  for (const side of [-1, 1]) {
    const foot = new THREE.Mesh(footGeo, darkMat);
    foot.position.set(side * 0.2, 0.08, 0.08);
    group.add(foot);
  }

  // Grim reaper outfit
  const grim = new THREE.Group();
  const hood = new THREE.Mesh(
    new THREE.ConeGeometry(0.46, 0.85, 16),
    new THREE.MeshLambertMaterial({ color: 0x191322 })
  );
  hood.position.y = 1.85;
  grim.add(hood);
  const cloak = new THREE.Mesh(
    new THREE.ConeGeometry(0.6, 1.3, 16),
    new THREE.MeshLambertMaterial({ color: 0x241a35, transparent: true, opacity: 0.92 })
  );
  cloak.position.y = 0.75;
  grim.add(cloak);
  const scythe = new THREE.Group();
  const stick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 1.7, 8),
    new THREE.MeshLambertMaterial({ color: 0x6b4a2a })
  );
  scythe.add(stick);
  const blade = new THREE.Mesh(
    new THREE.BoxGeometry(0.75, 0.1, 0.12),
    new THREE.MeshLambertMaterial({ color: 0xc0c8d0, emissive: 0x222222 })
  );
  blade.position.set(0.3, 0.8, 0);
  blade.rotation.z = -0.35;
  scythe.add(blade);
  scythe.position.set(0.65, 0.95, 0.1);
  scythe.rotation.z = -0.25;
  grim.add(scythe);
  const glow = new THREE.PointLight(0xb060ff, 1.1, 6);
  glow.position.y = 1.4;
  grim.add(glow);
  grim.visible = false;
  group.add(grim);

  const nameSprite = makeTextSprite(name, { fontSize: 40, scale: 0.62 });
  nameSprite.position.y = 2.35;
  group.add(nameSprite);

  scene.add(group);
  return { group, body, grim, nameSprite, colorIndex, name, waddle: Math.random() * 10 };
}

function setAvatarGrim(avatar, isGrim) {
  avatar.grim.visible = isGrim;
  const base = avatar.name.replace(/^💀 /, '');
  avatar.name = isGrim ? `💀 ${base}` : base;
  const newSprite = makeTextSprite(avatar.name, { fontSize: 40, scale: 0.62, color: isGrim ? '#e6b3ff' : '#ffffff' });
  newSprite.position.y = 2.35;
  avatar.group.remove(avatar.nameSprite);
  avatar.nameSprite.material.map.dispose();
  avatar.nameSprite.material.dispose();
  avatar.group.add(newSprite);
  avatar.nameSprite = newSprite;
}

function removeAvatar(id) {
  const a = avatars.get(id);
  if (!a) return;
  scene.remove(a.group);
  a.group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      if (o.material.map) o.material.map.dispose();
      o.material.dispose();
    }
  });
  avatars.delete(id);
  const r = ragdolls.get(id);
  if (r) { r.dispose(); ragdolls.delete(id); }
}

// --- Networking ---
// Solo runs the authoritative server in this tab. Multiplayer is peer-hosted:
// the host's tab runs the server and guests connect with PeerJS. No backend
// required, so the published GitHub Pages site is fully playable.
let localGame = null;
let hostPeer = null;

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode() {
  return Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
}

function bindSocket(socket) {
  ws = socket;
  ws.onmessage = (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }
    handleMessage(msg);
  };
  ws.onclose = () => {
    if (inGame) toast('Disconnected from the room. Refresh to rejoin the chaos.');
  };
}

function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new window.Peer(id) : new window.Peer();
    let opened = false;
    peer.on('open', () => { opened = true; resolve(peer); });
    peer.on('error', (err) => {
      if (!opened) reject(err);
      else if (err.type !== 'peer-unavailable') toast(`Peer trouble: ${err.type}`);
    });
  });
}

async function openHostPeer() {
  for (let i = 0; i < 8; i++) {
    const code = randomCode();
    try {
      const peer = await openPeer(`obby-${code}`);
      return { peer, code };
    } catch (err) {
      if (err.type !== 'unavailable-id') throw err;
    }
  }
  throw new Error('Could not allocate a room code');
}

async function connect(mode, code) {
  if (ws && ws.readyState === 1) return code;

  if (mode === 'solo') {
    localGame = createGameServer();
    const [serverSide, clientSide] = localPair();
    localGame.handleConnection(serverSide);
    bindSocket(clientSide);
    return null;
  }

  if (mode === 'create') {
    const hosted = await openHostPeer();
    hostPeer = hosted.peer;
    localGame = createGameServer();
    const [serverSide, clientSide] = localPair();
    localGame.handleConnection(serverSide);
    bindSocket(clientSide);
    hostPeer.on('connection', (conn) => {
      localGame.handleConnection(new PeerSocket(conn));
    });
    return hosted.code;
  }

  if (mode === 'join') {
    hostPeer = await openPeer(null);
    const conn = await new Promise((resolve, reject) => {
      const c = hostPeer.connect(`obby-${code}`, { reliable: true });
      const timer = setTimeout(() => reject(new Error('Connection timed out')), 9000);
      c.on('open', () => { clearTimeout(timer); resolve(c); });
      c.on('error', (err) => { clearTimeout(timer); reject(err); });
      hostPeer.on('error', (err) => { clearTimeout(timer); reject(err); });
    });
    bindSocket(new PeerSocket(conn));
    return code;
  }

  throw new Error('Unknown mode');
}

function send(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'welcome':
      myId = msg.id;
      mode = msg.mode;
      roomCode = msg.code;
      break;
    case 'error':
      toast(msg.message);
      audio.play('bonk');
      break;
    case 'lobby':
      showLobby(msg);
      break;
    case 'host':
      isHost = msg.hostId === myId;
      if (podiumShown) {
        const canAgain = mode === 'solo' || isHost;
        $('againBtn').classList.toggle('hidden', !canAgain);
        $('againHint').textContent = canAgain ? 'Run it back?' : 'Waiting for the host to demand a rematch...';
      }
      break;
    case 'start':
      onStart(msg);
      break;
    case 'gates':
      gates.platesOpen = msg.platesOpen;
      gates.sacOpen = msg.sacOpen;
      gates.sacRescued = msg.sacRescued;
      gates.stairs = msg.stairs;
      gates.finalOpen = msg.finalOpen;
      gates.cannonLoaded = msg.cannonLoaded;
      if (msg.phaseRemaining > 0) gates.phaseUntilLocal = performance.now() + msg.phaseRemaining;
      break;
    case 'snapshot':
      onSnapshot(msg);
      break;
    case 'event':
      onEvent(msg);
      break;
    default:
      break;
  }
}

function onEvent(msg) {
  switch (msg.kind) {
    case 'announce':
      announce(msg.text, msg.color);
      break;
    case 'sound':
      audio.play(msg.name);
      break;
    case 'hint':
      toast(msg.text);
      break;
    case 'death': {
      const a = avatars.get(msg.id);
      const color = a ? a.colorIndex : 0;
      const pos = new THREE.Vector3(msg.x, msg.y, msg.z);
      const vel = new THREE.Vector3(msg.vx, msg.vy, msg.vz);
      const r = new Ragdoll(scene, pos, vel, new THREE.Color(PLAYER_COLORS[color % 4]).getHex(), a ? a.group.rotation.y : 0);
      ragdolls.set(msg.id, r);
      if (a) a.group.visible = false;
      if (msg.id === myId) {
        local.state = 'dead';
        local.deathAt = performance.now();
        local.deaths++;
        $('deathReason').textContent = deathReason(msg.reason);
        $('deathOverlay').classList.add('show');
        audio.play(msg.reason === 'smite' ? 'bonk' : 'boing');
      }
      break;
    }
    case 'respawn': {
      const a = avatars.get(msg.id);
      const r = ragdolls.get(msg.id);
      if (r) { r.dispose(); ragdolls.delete(msg.id); }
      if (msg.id === myId) {
        local.pos.set(msg.x, msg.y, msg.z);
        local.vel.set(0, 0, 0);
        local.state = 'alive';
        local.launch = null;
        $('deathOverlay').classList.remove('show');
        if (a) a.group.visible = true;
      } else if (a) {
        a.group.visible = true;
        a.target.set(msg.x, msg.y, msg.z);
      }
      if (msg.rescued) {
        confetti.push(new Confetti(scene, new THREE.Vector3(msg.x, msg.y + 1.5, msg.z), 0xffd25d));
        audio.play('rescue');
      }
      break;
    }
    case 'checkpoint': {
      if (msg.id === myId) {
        local.checkpoint = msg.cp;
        announce(`Checkpoint ${msg.cp}: ${msg.name}`, '#fff36b');
        confetti.push(new Confetti(scene, local.pos.clone().add(new THREE.Vector3(0, 2, 0)), 0xfff36b));
        audio.play('checkpoint');
      } else {
        const a = avatars.get(msg.id);
        announce(`${a ? a.name.replace('💀 ', '') : 'Someone'} reached ${msg.name}`, '#ffffff');
      }
      break;
    }
    case 'grim': {
      for (const [id, a] of avatars) setAvatarGrim(a, id === msg.id);
      if (msg.id === myId) {
        local.grim = true;
        toast('You are GRIM. Q: smite. E: revive. F: ghost bridge. R: bonk yourself.');
      } else {
        local.grim = false;
      }
      updateGrimBar();
      break;
    }
    case 'launch': {
      audio.play('yeet');
      if (msg.id === myId) {
        local.state = 'launched';
        local.launch = { t: 0, from: msg.from, to: msg.to, duration: msg.duration };
      } else {
        const a = avatars.get(msg.id);
        if (a) {
          a.group.visible = true;
          a.launch = { t: 0, from: msg.from, to: msg.to, duration: msg.duration };
        }
      }
      break;
    }
    case 'land': {
      if (msg.id === myId) {
        local.state = 'alive';
        local.launch = null;
        local.pos.set(msg.x, msg.y, msg.z);
        local.vel.set(0, 0, 0);
      } else {
        const a = avatars.get(msg.id);
        if (a) { a.launch = null; a.target.set(msg.x, msg.y, msg.z); }
      }
      break;
    }
    case 'finish': {
      const a = avatars.get(msg.id);
      const pos = a ? a.group.position.clone() : new THREE.Vector3(0, 6, -134);
      confetti.push(new Confetti(scene, pos.add(new THREE.Vector3(0, 2, 0)), 0x7cff6b));
      announce(`🏁 ${msg.name} finished #${msg.place} in ${formatTime(msg.time)} with ${msg.deaths} deaths!`, '#7cff6b');
      if (msg.id === myId) {
        local.checkpoint = CHECKPOINTS.length - 1;
        toast(`You finished #${msg.place}! Spectate the suffering or wait for the podium.`);
      }
      break;
    }
    case 'podium':
      showPodium(msg.standings);
      break;
    default:
      break;
  }
}

function onSnapshot(msg) {
  lastSnapshot = msg.players;
  const ids = new Set();
  for (const p of msg.players) {
    ids.add(p.id);
    if (p.id === myId) continue;
    let a = avatars.get(p.id);
    if (!a) {
      a = createAvatar(p.color, p.name);
      a.target = new THREE.Vector3(p.x, p.y, p.z);
      a.targetYaw = p.yaw;
      a.state = p.state;
      avatars.set(p.id, a);
    }
    a.target.set(p.x, p.y, p.z);
    a.targetYaw = p.yaw;
    a.state = p.state;
    if (a.grim.visible !== p.grim && !a.launch) setAvatarGrim(a, p.grim);
    if (p.state === 'dead') a.group.visible = false;
    else if (p.state === 'alive' && !a.launch) a.group.visible = true;
  }
  for (const id of [...avatars.keys()]) {
    if (!ids.has(id) && id !== myId) removeAvatar(id);
  }
  if (performance.now() - lastPlayerListAt > 250) {
    updatePlayerList(msg.players);
    lastPlayerListAt = performance.now();
  }
}

// --- UI ---
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('show'), 4500);
}

function announce(text, color = '#fff') {
  const feed = $('feed');
  const line = document.createElement('div');
  line.className = 'feedLine';
  line.textContent = text;
  line.style.color = color;
  feed.prepend(line);
  while (feed.children.length > 6) feed.lastChild.remove();
  setTimeout(() => line.classList.add('fade'), 5000);
  setTimeout(() => line.remove(), 7000);
}

function deathReason(reason) {
  return ({
    fell: 'Gravity: 1 — You: 0.',
    gravity: 'You fell into the lava of consequences.',
    sweeper: 'Bonked by the sweeper. It has no remorse.',
    smite: 'Smote by Grim. Extremely rude.',
    self: 'You bonked yourself. Incredible scenes.',
  })[reason] || 'You died. It was probably hilarious.';
}

function formatTime(ms) {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  const sec = (s % 60).toFixed(1).padStart(4, '0');
  return `${m}:${sec}`;
}

function showLobby(msg) {
  $('menu').classList.add('hidden');
  $('podium').classList.add('hidden');
  $('lobby').classList.remove('hidden');
  $('hud').classList.add('hidden');
  inGame = false;
  document.body.classList.remove('playing');
  roomCode = msg.code;
  isHost = msg.hostId === myId;
  $('lobbyCode').textContent = msg.code;
  const list = $('lobbyPlayers');
  list.innerHTML = '';
  for (const p of msg.players) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="dot" style="background:${playerCss(p.color)}"></span>${escapeHtml(p.name)}${p.isHost ? ' 👑' : ''}`;
    list.appendChild(li);
  }
  $('startBtn').classList.toggle('hidden', !isHost);
  $('startBtn').textContent = `Start game (${msg.players.length}/4)`;
  $('lobbyHint').textContent = isHost
    ? 'You are the host. Start with 2–4 players. Open more browser tabs to add friends (or yourself).'
    : 'Waiting for the host to press the big start button...';
}

function playerCss(i) {
  return PLAYER_COLORS[i % PLAYER_COLORS.length];
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function onStart(msg) {
  $('menu').classList.add('hidden');
  $('lobby').classList.add('hidden');
  $('podium').classList.add('hidden');
  $('hud').classList.remove('hidden');
  inGame = true;
  document.body.classList.add('playing');
  podiumShown = false;
  mode = msg.mode;
  startTimeLocal = performance.now();
  startServerTime = msg.serverNow;
  for (const id of [...avatars.keys()]) removeAvatar(id);
  for (const [id, r] of ragdolls) { r.dispose(); ragdolls.delete(id); }
  for (const c of confetti) c.dispose();
  confetti.length = 0;
  world.setSolo(mode === 'solo');
  Object.assign(gates, {
    platesOpen: false, sacOpen: false, sacRescued: false,
    stairs: false, finalOpen: false, cannonLoaded: null,
    phaseActive: false, phaseUntilLocal: 0,
  });

  for (const p of msg.players) {
    const a = createAvatar(p.color, p.name);
    if (p.id === myId) {
      local.pos.set(p.x, p.y, p.z);
      local.vel.set(0, 0, 0);
      local.state = 'alive';
      local.checkpoint = 0;
      local.deaths = 0;
      local.grim = p.grim;
      local.yaw = Math.PI;
      a.group.position.copy(local.pos);
      avatars.set(p.id, a);
      setAvatarGrim(a, p.grim);
    } else {
      a.target = new THREE.Vector3(p.x, p.y, p.z);
      a.targetYaw = p.yaw;
      a.state = p.state;
      a.group.position.copy(a.target);
      avatars.set(p.id, a);
    }
  }
  camYaw = 0;
  camPitch = 0.34;
  $('deathOverlay').classList.remove('show');
  updateGrimBar();
  announce(mode === 'solo' ? 'Solo obby! The plates are simpler and the cannon is automatic. Gary believes in you.' : 'GO! First to the trophy. Friendship optional.', '#fff36b');
  toast('Click the game to capture your mouse. WASD move, Space jump, Shift sprint, R to ragdoll.');
}

function updateGrimBar() {
  const bar = $('grimBar');
  if (local.grim) {
    bar.classList.remove('hidden');
    bar.innerHTML = mode === 'solo'
      ? '💀 <b>You are Grim</b> — F: ghost bridge (5s) · R: bonk yourself (for science)'
      : '💀 <b>POWER BETWEEN LIFE AND DEATH</b> — Q: smite nearby · E: revive nearby · F: ghost bridge · R: bonk yourself';
  } else {
    bar.classList.add('hidden');
  }
  $('grimTouch').classList.toggle('hidden', !local.grim);
}

function updatePlayerList(players) {
  const ul = $('playerList');
  ul.innerHTML = '';
  for (const p of players) {
    const li = document.createElement('li');
    const status = p.place ? `#${p.place}` : p.state === 'dead' ? '💀' : p.state === 'launched' ? '🚀' : '●';
    li.innerHTML = `<span class="dot" style="background:${playerCss(p.color)}"></span>${p.grim ? '💀' : ''}${escapeHtml(p.name)} <span class="muted">${status} · ${p.deaths}☠ · CP${p.checkpoint}</span>`;
    if (p.id === myId) li.classList.add('me');
    ul.appendChild(li);
  }
}

function showPodium(standings) {
  podiumShown = true;
  document.body.classList.remove('playing');
  $('podium').classList.remove('hidden');
  const tbody = $('podiumTable');
  tbody.innerHTML = '';
  for (const s of standings) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${s.place ? '#' + s.place : '—'}</td><td><span class="dot" style="background:${playerCss(s.color)}"></span>${escapeHtml(s.name)}</td><td>${s.finishTime ? formatTime(s.finishTime) : 'DNF'}</td><td>${s.deaths}</td>`;
    tbody.appendChild(tr);
  }
  const canAgain = mode === 'solo' || isHost;
  $('againBtn').classList.toggle('hidden', !canAgain);
  $('againHint').textContent = canAgain
    ? 'Run it back?'
    : 'Waiting for the host to demand a rematch...';
}

// --- Input ---
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  keys.add(e.code);
  if (e.code === 'Space') {
    local.jumpBuffer = 0.14;
    e.preventDefault();
  }
  if (e.repeat || !inGame) return;
  if (e.code === 'KeyQ') send({ type: 'power', power: 'smite' });
  if (e.code === 'KeyE') send({ type: 'power', power: 'revive' });
  if (e.code === 'KeyF') send({ type: 'power', power: 'phase' });
  if (e.code === 'KeyR') send({ type: 'power', power: 'self' });
  if (e.code === 'KeyM') { audio.muted = !audio.muted; toast(audio.muted ? 'Muted. Peace at last.' : 'Unmuted. Chaos resumes.'); }
});
addEventListener('keyup', (e) => keys.delete(e.code));

renderer.domElement.addEventListener('click', () => {
  audio.ensure();
  if (inGame && document.pointerLockElement !== renderer.domElement) {
    renderer.domElement.requestPointerLock?.(); 
  }
});
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== renderer.domElement) return;
  camYaw -= e.movementX * 0.0024;
  camPitch = clamp(camPitch + e.movementY * 0.002, -0.05, 1.15);
});
renderer.domElement.addEventListener('wheel', (e) => {
  camDist = clamp(camDist + e.deltaY * 0.01, 4, 11);
}, { passive: true });

// --- Touch controls (iPad / tablets) ---
if (isTouch) {
  const stickZone = $('stickZone');
  const stickBase = $('stickBase');
  const knob = $('stickKnob');
  let stickId = null;

  const moveStick = (e) => {
    const rect = stickBase.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const max = rect.width * 0.38;
    const len = Math.hypot(dx, dy);
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    touchInput.x = dx / max;
    touchInput.y = dy / max;
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  };
  const releaseStick = (e) => {
    if (e.pointerId !== stickId) return;
    stickId = null;
    touchInput.x = 0;
    touchInput.y = 0;
    knob.style.transform = 'translate(-50%, -50%)';
  };
  stickZone.addEventListener('pointerdown', (e) => {
    if (stickId !== null) return;
    stickId = e.pointerId;
    stickZone.setPointerCapture(e.pointerId);
    moveStick(e);
    e.preventDefault();
  });
  stickZone.addEventListener('pointermove', (e) => {
    if (e.pointerId === stickId) moveStick(e);
  });
  stickZone.addEventListener('pointerup', releaseStick);
  stickZone.addEventListener('pointercancel', releaseStick);

  const lookZone = $('lookZone');
  let lookId = null;
  let lookX = 0;
  let lookY = 0;
  lookZone.addEventListener('pointerdown', (e) => {
    if (lookId !== null) return;
    lookId = e.pointerId;
    lookX = e.clientX;
    lookY = e.clientY;
    lookZone.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookId) return;
    camYaw -= (e.clientX - lookX) * 0.005;
    camPitch = clamp(camPitch + (e.clientY - lookY) * 0.004, -0.05, 1.15);
    lookX = e.clientX;
    lookY = e.clientY;
  });
  const releaseLook = (e) => { if (e.pointerId === lookId) lookId = null; };
  lookZone.addEventListener('pointerup', releaseLook);
  lookZone.addEventListener('pointercancel', releaseLook);

  const bindHold = (id, fn) => {
    $(id).addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      audio.ensure();
      fn();
    });
  };
  bindHold('jumpBtn', () => { local.jumpBuffer = 0.14; });
  bindHold('ragdollBtn', () => send({ type: 'power', power: 'self' }));
  bindHold('sprintBtn', () => {
    sprintTouch = !sprintTouch;
    $('sprintBtn').textContent = `SPRINT: ${sprintTouch ? 'ON' : 'OFF'}`;
    $('sprintBtn').style.background = sprintTouch ? '#90e0a0' : '#fff';
  });
  for (const btn of document.querySelectorAll('#grimTouch button')) {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      send({ type: 'power', power: btn.dataset.power });
    });
  }
}

document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('pointerdown', () => audio.ensure(), { once: true });

// --- Physics ---
const R = PHYS.radius;
const H = PHYS.height;

function overlaps(b) {
  return (
    local.pos.x + R > b.x - b.sx / 2 && local.pos.x - R < b.x + b.sx / 2 &&
    local.pos.z + R > b.z - b.sz / 2 && local.pos.z - R < b.z + b.sz / 2 &&
    local.pos.y + H > b.y - b.sy / 2 && local.pos.y < b.y + b.sy / 2
  );
}

function moveAxis(axis, amount, colliders) {
  if (amount === 0) return;
  local.pos[axis] += amount;
  for (const b of colliders) {
    if (!overlaps(b)) continue;
    if (axis === 'x') {
      local.pos.x = amount > 0 ? b.x - b.sx / 2 - R : b.x + b.sx / 2 + R;
      local.vel.x = 0;
    } else if (axis === 'z') {
      local.pos.z = amount > 0 ? b.z - b.sz / 2 - R : b.z + b.sz / 2 + R;
      local.vel.z = 0;
    } else {
      if (amount > 0) {
        local.pos.y = b.y - b.sy / 2 - H;
        local.vel.y = 0;
      } else {
        local.pos.y = b.y + b.sy / 2;
        local.vel.y = 0;
        local.grounded = true;
        local.groundMovingId = b.movingId || null;
      }
    }
  }
}

function physics(dt, t) {
  if (local.state !== 'alive') return;

  if (local.grounded && local.groundMovingId) {
    const m = world.movingState.find((s) => s.id === local.groundMovingId);
    if (m) {
      local.pos.x += m.dx;
      local.pos.y += m.dy;
      local.pos.z += m.dz;
    }
  }

  const forward = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
  const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));
  const wish = new THREE.Vector3();
  if (keys.has('KeyW') || keys.has('ArrowUp')) wish.add(forward);
  if (keys.has('KeyS') || keys.has('ArrowDown')) wish.sub(forward);
  if (keys.has('KeyD') || keys.has('ArrowRight')) wish.add(right);
  if (keys.has('KeyA') || keys.has('ArrowLeft')) wish.sub(right);
  if (isTouch) {
    wish.addScaledVector(forward, -touchInput.y);
    wish.addScaledVector(right, touchInput.x);
  }
  if (wish.lengthSq() > 1) wish.normalize();
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') || sprintTouch) ? PHYS.sprintSpeed : PHYS.walkSpeed;
  const control = local.grounded ? 14 : 4.5;
  local.vel.x = damp(local.vel.x, wish.x * speed, control, dt);
  local.vel.z = damp(local.vel.z, wish.z * speed, control, dt);

  local.jumpBuffer = Math.max(0, local.jumpBuffer - dt);
  local.coyote = local.grounded ? 0.12 : Math.max(0, local.coyote - dt);
  if (local.jumpBuffer > 0 && (local.grounded || local.coyote > 0)) {
    local.vel.y = PHYS.jumpVel;
    local.grounded = false;
    local.coyote = 0;
    local.jumpBuffer = 0;
    audio.play('jump');
  }
  local.vel.y = Math.max(local.vel.y - PHYS.gravity * dt, -32);

  local.grounded = false;
  local.groundMovingId = null;
  const colliders = world.getColliders(gates);
  const maxMove = Math.max(Math.abs(local.vel.x * dt), Math.abs(local.vel.y * dt), Math.abs(local.vel.z * dt));
  const steps = clamp(Math.ceil(maxMove / 0.2), 1, 12);
  const sd = dt / steps;
  for (let i = 0; i < steps; i++) {
    moveAxis('x', local.vel.x * sd, colliders);
    moveAxis('z', local.vel.z * sd, colliders);
    moveAxis('y', local.vel.y * sd, colliders);
  }

  const flat = Math.hypot(local.vel.x, local.vel.z);
  if (flat > 0.4) {
    const targetYaw = Math.atan2(local.vel.x, local.vel.z);
    local.yaw = lerpAngle(local.yaw, targetYaw, 1 - Math.exp(-12 * dt));
  }

  const hit = world.sweeperHit(local.pos, H, R);
  if (hit.hit) {
    die('sweeper', { x: hit.vx, y: 6, z: hit.vz });
    return;
  }
  if (local.pos.y < PHYS.killY) {
    die('fell', { x: local.vel.x, y: 2, z: local.vel.z });
  }
}

function die(reason, vel) {
  if (local.state !== 'alive') return;
  local.state = 'dead';
  send({ type: 'died', reason, vx: vel.x, vy: vel.y, vz: vel.z });
}

// --- Per-frame updates ---
function updateLocalAvatar(dt, t) {
  const a = avatars.get(myId);
  if (!a) return;
  if (local.state === 'launched' && local.launch) {
    const L = local.launch;
    L.t += dt;
    const u = clamp(L.t / L.duration, 0, 1);
    local.pos.set(
      L.from.x + (L.to.x - L.from.x) * u,
      L.from.y + (L.to.y - L.from.y) * u + Math.sin(u * Math.PI) * 3,
      L.from.z + (L.to.z - L.from.z) * u
    );
    local.yaw += dt * 9;
    a.group.rotation.z = u * Math.PI * 4;
    if (u >= 1) {
      local.state = 'alive';
      local.launch = null;
      local.pos.set(L.to.x, L.to.y, L.to.z);
      local.vel.set(0, 0, 0);
      a.group.rotation.z = 0;
    }
  } else {
    a.group.rotation.z = 0;
  }
  const speed = Math.hypot(local.vel.x, local.vel.z);
  if (local.grounded && speed > 0.5) local.bob += dt * speed * 1.6;
  const bob = local.grounded ? Math.abs(Math.sin(local.bob)) * 0.06 : 0;
  a.group.position.set(local.pos.x, local.pos.y + bob, local.pos.z);
  a.group.rotation.y = local.yaw;
  a.group.visible = local.state !== 'dead';
}

function updateRemoteAvatars(dt) {
  for (const [id, a] of avatars) {
    if (id === myId) continue;
    if (a.launch) {
      const L = a.launch;
      L.t += dt;
      const u = clamp(L.t / L.duration, 0, 1);
      a.group.position.set(
        L.from.x + (L.to.x - L.from.x) * u,
        L.from.y + (L.to.y - L.from.y) * u + Math.sin(u * Math.PI) * 3,
        L.from.z + (L.to.z - L.from.z) * u
      );
      a.group.rotation.y += dt * 9;
      a.group.rotation.z = u * Math.PI * 4;
      if (u >= 1) {
        a.launch = null;
        a.group.rotation.z = 0;
        a.target.set(L.to.x, L.to.y, L.to.z);
      }
      continue;
    }
    const prevX = a.group.position.x;
    const prevZ = a.group.position.z;
    a.group.position.lerp(a.target, 1 - Math.exp(-12 * dt));
    a.group.rotation.y = lerpAngle(a.group.rotation.y, a.targetYaw, 1 - Math.exp(-12 * dt));
    const moved = Math.hypot(a.group.position.x - prevX, a.group.position.z - prevZ) / Math.max(dt, 0.001);
    a.waddle += dt * moved * 1.6;
    if (a.state === 'alive' && moved > 0.5) {
      a.group.position.y += Math.abs(Math.sin(a.waddle)) * 0.06;
    }
  }
}

function updateCamera(dt) {
  if (!inGame) {
    const t = performance.now() / 1000;
    camera.position.set(Math.sin(t * 0.08) * 22, 14, 22 + Math.cos(t * 0.08) * 6);
    camera.lookAt(0, 2, -12);
    return;
  }
  const target = new THREE.Vector3(local.pos.x, local.pos.y + 1.3, local.pos.z);
  const cp = Math.cos(camPitch);
  const offset = new THREE.Vector3(
    Math.sin(camYaw) * cp * camDist,
    Math.sin(camPitch) * camDist + 0.8,
    Math.cos(camYaw) * cp * camDist
  );
  const desired = target.clone().add(offset);
  camera.position.lerp(desired, 1 - Math.exp(-18 * dt));
  camera.lookAt(target);
}

function computePressed() {
  const pressed = new Set();
  const pts = [];
  if (local.state === 'alive') pts.push(local.pos);
  for (const [id, a] of avatars) {
    if (id !== myId && a.state === 'alive') pts.push(a.group.position);
  }
  for (const p of pts) {
    for (const plate of PLATES) {
      if (Math.abs(p.x - plate.x) < 1.15 && Math.abs(p.z - plate.z) < 1.15 && Math.abs(p.y - plate.y) < 1.3) {
        pressed.add(plate.id);
      }
    }
    if (Math.abs(p.x - SAC_PLATE.x) < 1.2 && Math.abs(p.z - SAC_PLATE.z) < 1.2 && Math.abs(p.y - SAC_PLATE.y) < 1.4) {
      pressed.add('sac');
    }
  }
  return pressed;
}

function updateHUD() {
  if (!inGame) return;
  const cp = CHECKPOINTS[local.checkpoint] || CHECKPOINTS[0];
  $('hudStage').textContent = `CP${local.checkpoint} · ${cp.name}`;
  $('hudTimer').textContent = formatTime(performance.now() - startTimeLocal);
  $('hudDeaths').textContent = `${local.deaths} ☠`;
  let hint = STAGE_HINTS[local.checkpoint] || '';
  if (gates.cannonLoaded === myId) hint = 'You are in the cannon. ' + (mode === 'solo' ? 'Auto-yeet imminent.' : 'Beg someone to press the button.');
  if (local.state === 'dead') hint = 'You are a corpse. Please hold.';
  if (local.checkpoint === 5) hint = 'You made it. Touch the trophy energy. Or press R to ragdoll.';
  $('hint').textContent = hint;
  if (local.state === 'dead') {
    const remain = Math.max(0, 2.6 - (performance.now() - local.deathAt) / 1000);
    $('respawnIn').textContent = `Respawning in ${remain.toFixed(1)}s (unless Grim is feeling merciful)`;
  }
}

// --- Buttons ---
$('soloBtn').addEventListener('click', async () => {
  audio.ensure(); audio.play('click');
  try {
    await connect('solo');
    send({ type: 'join', name: $('nameInput').value || 'Solo Obbyist', mode: 'solo' });
  } catch (err) {
    toast(`Could not start solo: ${err.message || err}`);
  }
});
$('createBtn').addEventListener('click', async () => {
  audio.ensure(); audio.play('click');
  try {
    const code = await connect('create');
    send({ type: 'join', name: $('nameInput').value || 'Hostlympics', mode: 'create', code });
  } catch (err) {
    toast(`Could not create party: ${err.message || err.type || err}`);
  }
});
$('joinBtn').addEventListener('click', async () => {
  audio.ensure(); audio.play('click');
  const code = $('codeInput').value.toUpperCase().trim();
  if (code.length !== 4) { toast('Room codes are 4 characters. You knew that.'); return; }
  try {
    await connect('join', code);
    send({ type: 'join', name: $('nameInput').value || 'Obbyist', mode: 'join', code });
  } catch (err) {
    toast(`Could not join ${code}: room not found or peer network blocked.`);
  }
});
$('startBtn').addEventListener('click', () => { audio.play('click'); send({ type: 'start' }); });
$('againBtn').addEventListener('click', () => { audio.play('click'); send({ type: 'again' }); });
$('leaveBtn').addEventListener('click', () => location.reload());
$('leaveLobbyBtn').addEventListener('click', () => location.reload());
$('muteBtn').addEventListener('click', () => {
  audio.muted = !audio.muted;
  $('muteBtn').textContent = audio.muted ? '🔇' : '🔊';
});
$('fullBtn').addEventListener('click', async () => {
  audio.ensure();
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) {
      await (document.exitFullscreen?.() || document.webkitExitFullscreen?.());
    } else {
      const el = document.documentElement;
      await (el.requestFullscreen?.() || el.webkitRequestFullscreen?.());
    }
  } catch {
    toast('Fullscreen is shy on this browser. Rotate to landscape and vibe.');
  }
});
$('nameInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('soloBtn').click();
});

// --- Main loop ---
let last = performance.now();
function animate() {
  requestAnimationFrame(animate);
  const tNow = performance.now();
  const dt = Math.min(0.05, (tNow - last) / 1000);
  last = tNow;
  const t = tNow / 1000;

  gates.phaseActive = tNow < gates.phaseUntilLocal;
  const pressed = inGame ? computePressed() : new Set();
  world.update(t, gates, pressed);

  if (inGame) {
    physics(dt, t);
    updateLocalAvatar(dt, t);
    updateRemoteAvatars(dt);
    updateHUD();

    stateAccum += dt;
    if (stateAccum >= 0.05) {
      stateAccum = 0;
      if (local.state !== 'launched') {
        send({
          type: 'state',
          x: local.pos.x, y: local.pos.y, z: local.pos.z, yaw: local.yaw,
          vx: local.vel.x, vy: local.vel.y, vz: local.vel.z,
        });
      }
    }
  }

  const colliders = world.getColliders(gates);
  for (const [id, r] of ragdolls) {
    if (r.update(dt, colliders) > 5) { r.dispose(); ragdolls.delete(id); }
  }
  for (let i = confetti.length - 1; i >= 0; i--) {
    if (confetti[i].update(dt) > 4) {
      confetti[i].dispose();
      confetti.splice(i, 1);
    }
  }

  updateCamera(dt);
  renderer.render(scene, camera);
}

// Debug handle for automated playtests (harmless in production).
window.__obby = {
  local, gates, avatars, world, camera, keys, touchInput,
  get camYaw() { return camYaw; },
  get camPitch() { return camPitch; },
  get sprintTouch() { return sprintTouch; },
};

// Initial camera for menu backdrop
camera.position.set(18, 14, 24);
camera.lookAt(0, 2, -12);
world.update(0, gates, new Set());
animate();