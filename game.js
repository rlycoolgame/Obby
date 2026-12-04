import * as THREE from './vendor/three.module.js';
import { MAPS, mapById, generateCourse } from './maps.js';
import { TRAP_INFO, triggerTrap } from './traps.js';
import {
  buildWorld, updateWorld, clearWorld, createCharacter, animateCharacter,
  groundAt, collideSolids, hazardHit, effectsAt,
} from './world.js';
import { Controls, loadSettings, saveSettings, isTouchDevice } from './controls.js';
import { createNet, supabaseConfigured } from './network.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let settings = loadSettings();
let profile = { name: '', color: '#ff5d8f' };
try { Object.assign(profile, JSON.parse(localStorage.getItem('deathrun_profile') || '{}')); } catch { /* fresh */ }

let net = null;
let controls = null;
let room = null;
let players = [];
let isHost = false;
let gameState = 'menu';
let world = null;
let course = null;
let local = null;
let role = 'runner';
let remoteStates = new Map();
let remoteNodes = new Map();
let localNode = null;
let camYaw = 0;
let camPitch = 0.3;
let camDistance = 8;
let match = { active: false, round: 0, rounds: 5, scores: { runners: 0, trapper: 0 }, order: [], trapperId: null, mapId: 'candy', seed: 1, startAt: 0, duration: 150 };
let netAccum = 0;
let snapshotAccum = 0;
let lastFrame = performance.now();
let qualityLow = false;
let lastFpsCheck = performance.now();
let fpsFrames = 0;
let menuMode = true;

// Small read-only debug handle for automated playtests.
window.__deathrun = {
  get local() { return local; },
  get world() { return world; },
  get match() { return match; },
  get gameState() { return gameState; },
  get remoteStates() { return remoteStates; },
  get course() { return course; },
};

// ---------- Tiny synthesized sound (unlocked by the first tap) ----------
let audioCtx = null;
function unlockAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx?.state === 'suspended') audioCtx.resume();
}
addEventListener('pointerdown', unlockAudio, { passive: true });
function tone(freq, dur = 0.1, type = 'square', vol = 0.06, slide = 0) {
  if (!settings.sound || !audioCtx) return;
  const t = audioCtx.currentTime;
  const o = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(audioCtx.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}
function sfx(name) {
  if (name === 'jump') tone(300, 0.12, 'square', 0.06, 220);
  else if (name === 'slide') tone(180, 0.2, 'sawtooth', 0.05, 500);
  else if (name === 'death') { tone(170, 0.35, 'square', 0.09, -120); }
  else if (name === 'trap') tone(100, 0.22, 'sawtooth', 0.08, 60);
  else if (name === 'go') { tone(523, .12); setTimeout(() => tone(784, .2), 110); }
  else if (name === 'win') { [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, .22), i * 110)); }
  else tone(600, 0.05, 'square', 0.04);
}

// ---------- Renderer ----------
let renderer, scene, camera;
let previewRenderer, previewScene, previewCamera, previewChar;
const clock = new THREE.Clock();

function initThree() {
  renderer = new THREE.WebGLRenderer({ canvas: $('gameCanvas'), antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(innerWidth, innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 500);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a6d8f, 1.05));
  const sun = new THREE.DirectionalLight(0xffffff, 1.35);
  sun.position.set(20, 35, 15);
  scene.add(sun);
  applyQuality();
  buildMenuWorld();
  addEventListener('resize', onResize);
  visualViewport?.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', onVisibility);
  onResize();
}

function applyQuality() {
  if (!renderer) return;
  const high = settings.quality === 'high' || (settings.quality === 'auto' && !qualityLow);
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, high ? 2 : 1.25));
  document.documentElement.style.setProperty('--touch-scale', settings.touchSize);
  document.body.classList.toggle('joy-right', settings.joystick === 'right');
}
function onResize() {
  if (!renderer) return;
  const w = innerWidth;
  const h = window.visualViewport?.height || innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  document.body.classList.toggle('portrait', h > w);
}
async function onVisibility() {
  if (document.hidden) {
    if (net?.room) net.send({ type: 'away', at: Date.now() });
    return;
  }
  if (!net?.room) return;
  const stillThere = await net.verifyRoom();
  if (!stillThere) {
    await net.leaveRoom();
    showMenu();
    toast('The room ended while you were away.');
    return;
  }
  net.send({ type: 'back', at: Date.now() });
  net.heartbeat();
  toast('Reconnected to the room.');
}

function buildMenuWorld() {
  clearWorld(scene, world);
  world = null;
  course = null;
  const c = generateCourse('candy', 42);
  c.slots = [];
  world = buildWorld(scene, c);
  scene.background = new THREE.Color(c.map.sky);
  scene.fog = new THREE.Fog(c.map.fog, 50, 180);
  menuMode = true;
  camYaw = 0.5;
  camDistance = 16;
}

function enterCourseWorld(mapId, seed) {
  clearWorld(scene, world);
  course = generateCourse(mapId, seed);
  world = buildWorld(scene, course);
  scene.background = new THREE.Color(course.map.sky);
  scene.fog = new THREE.Fog(course.map.fog, 45, 175);
  menuMode = false;
}

function initPreview() {
  if (previewRenderer) return;
  previewRenderer = new THREE.WebGLRenderer({ canvas: $('previewCanvas'), antialias: true, alpha: true });
  previewRenderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  previewRenderer.setSize(320, 250, false);
  previewScene = new THREE.Scene();
  previewCamera = new THREE.PerspectiveCamera(42, 320 / 250, 0.1, 50);
  previewCamera.position.set(3.4, 2.6, 4.4);
  previewCamera.lookAt(0, 1, 0);
  previewScene.add(new THREE.HemisphereLight(0xffffff, 0x8a6d8f, 1.2));
  const light = new THREE.DirectionalLight(0xffffff, 1.4);
  light.position.set(3, 6, 4);
  previewScene.add(light);
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.3, 12), new THREE.MeshLambertMaterial({ color: 0x9b8ce0, flatShading: true }));
  pad.position.y = -0.18;
  previewScene.add(pad);
  previewChar = createCharacter(profile.color);
  previewScene.add(previewChar);
}
function setPreviewColor(hex) {
  if (!previewChar) return;
  const next = new THREE.Color(hex);
  previewChar.traverse((o) => {
    if (!o.isMesh || !o.material?.color) return;
    const c = o.material.color.getHex();
    if (c !== 0x201a2e && c !== 0xffffff) o.material.color.copy(next);
  });
}

// ---------- UI helpers ----------
const screenIds = ['menu', 'playScreen', 'hostScreen', 'joinScreen', 'customizeScreen', 'settingsScreen', 'lobbyScreen', 'roundScreen'];
function showScreen(id) {
  for (const s of screenIds) $(s).classList.toggle('hidden', s !== id);
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
function saveProfile() {
  localStorage.setItem('deathrun_profile', JSON.stringify(profile));
  $('colorChip').style.background = profile.color;
  $('nameInput').value = profile.name;
}
function playerName() {
  return ($('nameInput').value || profile.name || 'Player').trim().slice(0, 16);
}
function setProfileFromUI() {
  profile.name = playerName();
  saveProfile();
  net?.setProfile(profile.name, profile.color);
}
function showMenu() {
  gameState = 'menu';
  menuMode = true;
  document.body.classList.remove('playing', 'trapper');
  $('hud').classList.add('hidden');
  showScreen('menu');
  if (localNode) { scene.remove(localNode); localNode = null; }
  for (const node of remoteNodes.values()) scene.remove(node);
  remoteNodes.clear();
  local = null;
  buildMenuWorld();
}

function fillMapSelects() {
  for (const id of ['mapSelect', 'lobbyMap']) {
    $(id).innerHTML = MAPS.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');
  }
}

function renderRooms(rooms) {
  if (!rooms.length) {
    $('roomList').innerHTML = '<p class="tiny">No public rooms right now. Host one!</p>';
    return;
  }
  $('roomList').innerHTML = '';
  for (const r of rooms) {
    const card = document.createElement('div');
    card.className = 'roomCard';
    const map = mapById(r.mapId);
    card.innerHTML = `<div><h3>${escapeHtml(r.name)}</h3><p>${escapeHtml(r.hostName)} · ${map.name} · ${r.playerCount}/${r.maxPlayers} players</p></div><span class="status ${r.status === 'waiting' ? '' : 'playing'}">${r.status === 'waiting' ? 'Waiting' : 'In game'}</span><button ${r.status !== 'waiting' || r.playerCount >= r.maxPlayers ? 'disabled' : ''}>Join</button>`;
    card.querySelector('button').onclick = async () => {
      setProfileFromUI();
      try { await net.joinRoom(r.code); enterLobby(); }
      catch (e) { toast(e.message || 'Could not join room'); }
    };
    $('roomList').appendChild(card);
  }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
async function refreshRooms() {
  if (!net) return;
  try { renderRooms(await net.listRooms()); }
  catch (e) { $('roomList').innerHTML = `<p class="tiny">${escapeHtml(e.message || 'Could not load rooms')}</p>`; }
}

function enterLobby() {
  gameState = 'lobby';
  room = net.room;
  isHost = net.isHost;
  document.body.classList.remove('playing', 'trapper');
  $('hud').classList.add('hidden');
  showScreen('lobbyScreen');
  if (localNode) { scene.remove(localNode); localNode = null; }
  for (const node of remoteNodes.values()) scene.remove(node);
  remoteNodes.clear();
  local = null;
  buildMenuWorld();
  updateLobby();
}
function updateLobby() {
  if (!room) return;
  isHost = net.isHost;
  $('lobbyCode').textContent = room.code;
  $('lobbyRoomName').textContent = `${room.name} · ${mapById(room.mapId).name}`;
  $('lobbyPlayers').innerHTML = players.map((p) => `<li><span class="dot" style="background:${p.color || '#ff5d8f'}"></span>${escapeHtml(p.name)}${p.id === room.hostId ? ' 👑' : ''}${p.id === net.playerId ? ' (you)' : ''}</li>`).join('');
  document.querySelectorAll('.hostOnly').forEach((el) => el.classList.toggle('hidden', !isHost));
  $('startBtn').classList.toggle('hidden', !isHost);
  $('startBtn').disabled = players.length < 2;
  $('lobbyHint').textContent = isHost
    ? (players.length < 2 ? 'Need at least 2 players. Open another tab or invite a friend.' : `${players.length} players ready. You are host.`)
    : 'Waiting for the host to start…';
  if (isHost) {
    if ($('lobbyMap').value !== room.mapId) $('lobbyMap').value = room.mapId;
    if (Number($('lobbyRounds').value) !== room.rounds) $('lobbyRounds').value = room.rounds;
  }
}
async function updateRoomSettings() {
  if (!isHost || !room) return;
  room.mapId = $('lobbyMap').value;
  room.rounds = clamp(Number($('lobbyRounds').value) || 5, 1, 10);
  await net.updateRoom({ mapId: room.mapId, rounds: room.rounds });
  net.send({ type: 'roomMeta', room: { ...room, mapId: room.mapId, rounds: room.rounds } });
  updateLobby();
}

// ---------- Game setup ----------
function makeLocalPlayer(asRole) {
  const index = Math.max(0, players.findIndex((p) => p.id === net.playerId));
  return {
    id: net.playerId, name: profile.name, color: profile.color, role: asRole,
    pos: new THREE.Vector3(asRole === 'trapper' ? 0 : (index % 4 - 1.5) * 1.1, asRole === 'trapper' ? 13 : 0.05, asRole === 'trapper' ? 14 : 6 + Math.floor(index / 4) * 1.2),
    vel: new THREE.Vector3(), yaw: 0, grounded: false,
    sliding: false, slideTime: 0, slideCooldown: 0, slideDir: new THREE.Vector3(0, 0, -1),
    sprinting: false, alive: true, finished: false, celebrate: false, deathReason: '',
  };
}

function beginRound(data) {
  match = { ...match, ...data, scores: data.scores || match.scores, active: true };
  role = data.trapperId === net.playerId ? 'trapper' : 'runner';
  enterCourseWorld(data.mapId, data.seed);
  local = makeLocalPlayer(role);
  remoteStates = new Map();
  for (const node of remoteNodes.values()) scene.remove(node);
  remoteNodes.clear();
  if (localNode) scene.remove(localNode);
  localNode = createCharacter(profile.color);
  localNode.position.copy(local.pos);
  scene.add(localNode);
  camYaw = 0;
  camPitch = role === 'trapper' ? 0.55 : 0.25;
  camDistance = role === 'trapper' ? 42 : 8;
  gameState = 'countdown';
  showScreen(null);
  $('hud').classList.remove('hidden');
  document.body.classList.add('playing');
  document.body.classList.toggle('trapper', role === 'trapper');
  buildTrapBar();
  updateHUD();
  toast(role === 'trapper' ? 'You are the Trapper. Watch the course!' : 'Reach the finish. Avoid the traps!');
}

function startMatch() {
  if (!isHost || players.length < 2) return;
  match.active = true;
  match.round = 0;
  match.rounds = clamp(Number(room.rounds) || 5, 1, 10);
  match.scores = { runners: 0, trapper: 0 };
  const others = players.map((p) => p.id).filter((id) => id !== room.hostId).sort();
  match.order = [room.hostId, ...others];
  match.mapId = room.mapId;
  net.updateRoom({ status: 'in game' });
  startRound();
}

function startRound() {
  if (!isHost || !match.active) return;
  match.round += 1;
  const trapperId = match.order[(match.round - 1) % match.order.length];
  const seed = Math.floor(Math.random() * 1e9);
  const mapId = match.mapId === 'random' ? MAPS[Math.floor(Math.random() * MAPS.length)].id : match.mapId;
  const data = {
    type: 'roundStart', round: match.round, rounds: match.rounds, trapperId,
    seed, mapId, startAt: Date.now() + 4000, duration: 150, scores: match.scores,
  };
  net.send(data);
  beginRound(data);
}

function finishRound(winner, reason) {
  if (!isHost || (gameState !== 'play' && gameState !== 'countdown')) return;
  match.scores[winner] += 1;
  const over = match.round >= match.rounds;
  const data = { type: 'roundEnd', winner, reason, scores: { ...match.scores }, round: match.round, matchOver: over };
  net.send(data);
  showRoundEnd(data);
  if (!over) setTimeout(() => { if (isHost && match.active) startRound(); }, 6000);
  else net.updateRoom({ status: 'waiting' });
}

function showRoundEnd(data) {
  gameState = 'intermission';
  document.body.classList.remove('playing', 'trapper');
  $('hud').classList.add('hidden');
  showScreen('roundScreen');
  const runnerWin = data.winner === 'runners';
  $('roundTitle').textContent = data.matchOver ? (match.scores.runners > match.scores.trapper ? 'Runners win the match!' : 'Trapper wins the match!') : (runnerWin ? 'Runners win the round!' : 'Trapper wins the round!');
  $('roundReason').textContent = data.reason || '';
  $('scoreBoard').innerHTML = `
    <div class="scoreRow"><span>🏃 Runners</span><b>${data.scores.runners}</b></div>
    <div class="scoreRow"><span>💀 Trapper</span><b>${data.scores.trapper}</b></div>
    <div class="scoreRow"><span>Round</span><b>${data.round} / ${match.rounds}</b></div>`;
  $('nextRoundHint').textContent = data.matchOver ? 'Match complete.' : 'Next round starts in a few seconds…';
  $('continueBtn').classList.toggle('hidden', !(data.matchOver && isHost));
  if (data.matchOver) sfx('win');
}

function backToLobby() {
  match.active = false;
  net.send({ type: 'backToLobby' });
  net.updateRoom({ status: 'waiting' });
  enterLobby();
}

// ---------- Traps ----------
function buildTrapBar() {
  const bar = $('trapBar');
  bar.innerHTML = '';
  if (role !== 'trapper' || !world) return;
  world.traps.forEach((trap, i) => {
    const info = TRAP_INFO[trap.type];
    const btn = document.createElement('button');
    btn.className = 'trapBtn';
    btn.innerHTML = `<span class="key">${i + 1}</span><span class="icon">${info.icon}</span>${info.name}<span class="cool"></span>`;
    btn.title = info.hint;
    btn.onclick = () => requestTrap(trap.def.id);
    bar.appendChild(btn);
    trap.ui = btn;
  });
}
function requestTrap(id) {
  if (role !== 'trapper' || gameState !== 'play') return;
  if (isHost) fireTrap(id);
  else net.send({ type: 'trapReq', id });
}
function fireTrap(id) {
  const trap = world?.trapById.get(id);
  if (!trap) return;
  const at = Date.now();
  if (!triggerTrap(trap, at)) return;
  net.send({ type: 'trapFire', id, at });
  sfx('trap');
}
function applyTrapFire(msg) {
  const trap = world?.trapById.get(msg.id);
  if (!trap) return;
  triggerTrap(trap, msg.at);
  sfx('trap');
}

// ---------- Networking ----------
function sendLocalState() {
  if (!local || !net?.room) return;
  net.send({
    type: 'state',
    state: {
      id: net.playerId, name: profile.name, color: profile.color, role,
      x: local.pos.x, y: local.pos.y, z: local.pos.z, yaw: local.yaw,
      vx: local.vel.x, vy: local.vel.y, vz: local.vel.z,
      grounded: local.grounded, sliding: local.sliding, sprinting: local.sprinting,
      alive: local.alive, finished: local.finished, celebrate: local.celebrate,
    },
  });
}
function onNetMessage(msg) {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'roomMeta':
      room = { ...room, ...msg.room };
      if (net.room) Object.assign(net.room, msg.room);
      updateLobby();
      break;
    case 'state':
      if (isHost) remoteStates.set(msg.from, msg.state);
      break;
    case 'snapshot':
      for (const s of msg.states) if (s.id !== net.playerId) remoteStates.set(s.id, s);
      break;
    case 'roundStart': beginRound(msg); break;
    case 'trapReq': if (isHost && msg.from === match.trapperId) fireTrap(msg.id); break;
    case 'trapFire': applyTrapFire(msg); break;
    case 'died':
      if (isHost) hostPlayerDied(msg.from, msg.reason);
      break;
    case 'playerDied':
      markRemoteDead(msg.id, msg.reason);
      break;
    case 'finish':
      if (isHost && msg.from !== match.trapperId) {
        const p = players.find((p) => p.id === msg.from);
        finishRound('runners', `${p?.name || 'A runner'} reached the finish!`);
      }
      break;
    case 'roundEnd':
      match.scores = msg.scores;
      match.round = msg.round;
      showRoundEnd(msg);
      break;
    case 'backToLobby': enterLobby(); break;
    case 'roomReset':
      if (msg.from && room) { room.hostId = msg.from; if (net.room) net.room.hostId = msg.from; }
      toast(msg.reason || 'Back to the lobby.');
      enterLobby();
      break;
    case 'away':
      if (isHost) toast('A player stepped away.');
      break;
    default: break;
  }
}
function onPresence(list) {
  players = list;
  updateLobby();
  if (!isHost) return;
  if (gameState === 'play') {
    if (players.length < 2) {
      net.send({ type: 'roomReset', reason: 'Not enough players — back to the lobby.' });
      enterLobby();
      net.updateRoom({ status: 'waiting' });
      match.active = false;
      return;
    }
    if (!players.some((p) => p.id === match.trapperId)) {
      finishRound('runners', 'The Trapper disconnected.');
      return;
    }
    const runners = players.filter((p) => p.id !== match.trapperId);
    if (runners.length && runners.every((p) => p.id !== net.playerId && remoteStates.get(p.id)?.alive === false)) {
      finishRound('trapper', 'Every runner was eliminated.');
    }
  }
}
function onRoom(r) {
  const wasHost = isHost;
  room = r;
  isHost = net.isHost;
  if (isHost && !wasHost) {
    toast('You are now the host.');
    if (gameState === 'play' || gameState === 'countdown') {
      net.send({ type: 'roomReset', reason: 'Host changed — round reset.' });
      enterLobby();
    }
  }
  updateLobby();
}

function hostPlayerDied(id, reason) {
  const st = id === net.playerId ? local : remoteStates.get(id);
  if (st) { st.alive = false; st.deathReason = reason; }
  net.send({ type: 'playerDied', id, reason });
  if (gameState !== 'play') return;
  const runners = players.filter((p) => p.id !== match.trapperId);
  const alive = runners.filter((p) => p.id === net.playerId ? local?.alive : remoteStates.get(p.id)?.alive !== false);
  if (!alive.length) finishRound('trapper', 'Every runner was eliminated.');
}
function markRemoteDead(id, reason) {
  const st = remoteStates.get(id);
  if (st) { st.alive = false; st.deathReason = reason; }
  if (id === net.playerId && local) { local.alive = false; local.deathReason = reason; }
}

// ---------- Runner physics and sliding ----------
const particles = [];
function spawnDust(pos, color = 0xffffff, count = 7) {
  if (!scene) return;
  for (let i = 0; i < count; i++) {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.09, 0.09),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 }),
    );
    m.position.copy(pos);
    m.position.x += (Math.random() - 0.5) * 0.6;
    m.position.z += (Math.random() - 0.5) * 0.6;
    scene.add(m);
    particles.push({ mesh: m, vel: new THREE.Vector3((Math.random() - 0.5) * 2, Math.random() * 1.6, (Math.random() - 0.5) * 2), life: 0.55 });
  }
}
function updateParticles(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    p.vel.y -= 3 * dt;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.material.opacity = Math.max(0, p.life / 0.55);
    p.mesh.scale.multiplyScalar(1 + dt * 1.5);
    if (p.life <= 0) {
      scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
      particles.splice(i, 1);
    }
  }
}

function killLocal(reason) {
  if (!local?.alive) return;
  local.alive = false;
  local.deathReason = reason || 'Eliminated';
  local.sliding = false;
  sfx('death');
  spawnDust(local.pos, 0xff5d5d, 14);
  toast(`Eliminated: ${local.deathReason}`);
  if (isHost) hostPlayerDied(net.playerId, local.deathReason);
  else net.send({ type: 'died', reason: local.deathReason });
}

function hasHeadroom(pos) {
  const test = pos.clone();
  collideSolids(world, test, 0.36, 1.7);
  return test.distanceToSquared(pos) < 0.0001;
}

function updateRunner(dt, input) {
  if (!local) return;
  if (!local.alive) {
    local.vel.y -= 18 * dt;
    local.pos.addScaledVector(local.vel, dt);
    if (localNode) {
      localNode.rotation.z += dt * 3.5;
      localNode.position.copy(local.pos);
    }
    return;
  }
  if (local.finished) {
    local.celebrate = true;
    local.sprinting = false;
    return;
  }

  local.slideCooldown = Math.max(0, local.slideCooldown - dt);
  const effects = effectsAt(world, local.pos.x, local.pos.z);
  const onIce = effects.some((e) => e.kind === 'ice');
  const slippery = effects.find((e) => e.kind === 'slippery');
  const boost = effects.some((e) => e.kind === 'boost');
  const onRamp = effects.some((e) => e.kind === 'ramp');
  const pushing = effects.find((e) => e.kind === 'push');

  const forward = new THREE.Vector3(-Math.sin(camYaw), 0, -Math.cos(camYaw));
  const right = new THREE.Vector3(Math.cos(camYaw), 0, -Math.sin(camYaw));
  const wish = new THREE.Vector3().addScaledVector(forward, input.y).addScaledVector(right, input.x);
  if (wish.lengthSq() > 1) wish.normalize();
  const moving = wish.lengthSq() > 0.02;
  local.sprinting = !!input.sprint && moving && !local.sliding;

  if (input.slide && local.sprinting && local.grounded && !local.sliding && local.slideCooldown <= 0) {
    const speed = Math.hypot(local.vel.x, local.vel.z);
    const dir = speed > 2 ? new THREE.Vector3(local.vel.x, 0, local.vel.z).normalize() : forward.clone();
    local.sliding = true;
    local.slideTime = 0.9;
    local.slideCooldown = 1.0;
    local.slideDir.copy(dir);
    const launch = Math.max(13, speed * 1.15);
    local.vel.x = dir.x * launch;
    local.vel.z = dir.z * launch;
    spawnDust(local.pos, 0xffffff, 10);
    sfx('slide');
  }

  if (local.sliding) {
    local.slideTime -= dt;
    const speed = Math.max(4, Math.hypot(local.vel.x, local.vel.z) * Math.pow(0.55, dt));
    local.vel.x += input.x * 5.5 * dt;
    const len = Math.hypot(local.vel.x, local.vel.z) || 1;
    local.vel.x = local.vel.x / len * speed;
    local.vel.z = local.vel.z / len * speed;
    if (onRamp) {
      local.slideTime = Math.max(local.slideTime, 0.35);
      local.vel.x += local.slideDir.x * 7 * dt;
      local.vel.z += local.slideDir.z * 7 * dt;
    }
    if (boost) {
      local.slideTime = Math.max(local.slideTime, 0.45);
      local.vel.x *= 1 + dt * 0.8;
      local.vel.z *= 1 + dt * 0.8;
    }
    if (Math.random() < dt * 14) spawnDust(local.pos, 0xfff6a0, 1);
    if (input.jump) {
      local.sliding = false;
      local.vel.y = 9.2;
      local.grounded = false;
      local.vel.x *= 0.9;
      local.vel.z *= 0.9;
      sfx('jump');
    } else if (local.slideTime <= 0 || Math.hypot(local.vel.x, local.vel.z) < 4) {
      if (hasHeadroom(local.pos)) local.sliding = false;
      else local.slideTime = 0.2;
    }
  } else {
    const targetSpeed = input.sprint ? 10 : 7;
    const tx = wish.x * targetSpeed;
    const tz = wish.z * targetSpeed;
    const accel = local.grounded ? (onIce ? 2.2 : 34) : 10;
    local.vel.x = approach(local.vel.x, tx, accel * dt);
    local.vel.z = approach(local.vel.z, tz, accel * dt);
    if (!moving && local.grounded) {
      const friction = onIce ? 0.25 : 12;
      local.vel.x = approach(local.vel.x, 0, friction * dt);
      local.vel.z = approach(local.vel.z, 0, friction * dt);
    }
    if (input.jump && local.grounded) {
      local.vel.y = 9.2;
      local.grounded = false;
      sfx('jump');
    }
  }

  if (slippery) local.vel.x += slippery.strength * dt;
  if (pushing) local.pos.x += pushing.dx * dt;

  local.vel.y = Math.max(-32, local.vel.y - 25 * dt);
  const prevY = local.pos.y;
  local.pos.x += local.vel.x * dt;
  local.pos.z += local.vel.z * dt;
  local.pos.y += local.vel.y * dt;

  const ground = groundAt(world, local.pos.x, local.pos.z, Math.max(prevY, local.pos.y));
  if (ground > -Infinity && local.vel.y <= 0 && local.pos.y <= ground && prevY >= ground - 0.35) {
    if (!local.grounded && local.vel.y < -8) spawnDust(local.pos, 0xffffff, 5);
    local.pos.y = ground;
    local.vel.y = 0;
    local.grounded = true;
    for (const trap of world.traps) {
      const g = trap.ground;
      if (g && Math.abs(local.pos.x - g.x) <= g.w / 2 && Math.abs(local.pos.z - g.z) <= g.d / 2) {
        local.pos.x += (g.dx || 0) * dt;
      }
    }
  } else {
    local.grounded = false;
  }

  const height = local.sliding ? 0.85 : 1.7;
  collideSolids(world, local.pos, 0.36, height);

  const hitTrap = hazardHit(world, local.pos, 0.34, height);
  if (hitTrap) killLocal(hitTrap.info?.name || 'Trap');
  if (local.pos.y < -5) killLocal('Lava');

  if (local.pos.z < course.finish.z + 1 && Math.abs(local.pos.x - course.finish.x) < 6 && Math.abs(local.pos.y - course.finishY) < 2) {
    local.finished = true;
    local.celebrate = true;
    local.vel.set(0, 0, 0);
    sfx('win');
    net.send({ type: 'finish' });
  }

  if (local.grounded && Math.hypot(local.vel.x, local.vel.z) > 0.5) {
    local.yaw = Math.atan2(-local.vel.x, -local.vel.z);
  }
  if (localNode) {
    localNode.position.copy(local.pos);
    localNode.rotation.y = local.yaw;
    animateCharacter(localNode, { ...local, grounded: local.grounded }, performance.now() / 1000);
  }
}

function approach(value, target, amount) {
  if (value < target) return Math.min(value + amount, target);
  return Math.max(value - amount, target);
}

// ---------- Cameras ----------
function updateCamera(dt, input) {
  if (!local || !course) return;
  camYaw -= input.lookDX * 0.005;
  if (role === 'trapper') {
    camDistance = clamp(camDistance + input.lookDY * 0.03, 22, 70);
    const target = new THREE.Vector3(0, 0, -course.length * 0.45);
    const desired = new THREE.Vector3(
      target.x + Math.sin(camYaw) * camDistance,
      26 + camDistance * 0.28,
      target.z + Math.cos(camYaw) * camDistance,
    );
    camera.position.lerp(desired, 1 - Math.pow(0.002, dt));
    camera.lookAt(target);
  } else {
    camPitch = clamp(camPitch + input.lookDY * 0.003, -0.05, 0.85);
    const target = local.pos.clone().add(new THREE.Vector3(0, 1.05, 0));
    const dist = camDistance;
    const desired = new THREE.Vector3(
      target.x + Math.sin(camYaw) * dist,
      target.y + 2.2 + camPitch * 5,
      target.z + Math.cos(camYaw) * dist,
    );
    camera.position.lerp(desired, 1 - Math.pow(0.0005, dt));
    camera.lookAt(target);
  }
}

function updateRemotes(dt) {
  const seen = new Set();
  for (const [id, state] of remoteStates) {
    if (id === net.playerId) continue;
    seen.add(id);
    let node = remoteNodes.get(id);
    if (!node) {
      node = createCharacter(state.color || '#9b8ce0');
      remoteNodes.set(id, node);
      scene.add(node);
    }
    const target = new THREE.Vector3(state.x || 0, state.y || 0, state.z || 0);
    node.position.lerp(target, 1 - Math.pow(0.0001, dt));
    let dy = (state.yaw || 0) - node.rotation.y;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    node.rotation.y += dy * Math.min(1, dt * 12);
    animateCharacter(node, state, performance.now() / 1000);
  }
  for (const [id, node] of remoteNodes) {
    if (!seen.has(id)) { scene.remove(node); remoteNodes.delete(id); }
  }
}

// ---------- HUD ----------
function updateHUD() {
  if (!local || !course) return;
  const now = Date.now();
  let timeLeft = Math.max(0, (match.startAt + match.duration * 1000 - now) / 1000);
  if (gameState === 'countdown') timeLeft = Math.max(0, (match.startAt - now) / 1000);
  $('hudTimer').textContent = gameState === 'countdown' ? `Starts in ${Math.ceil(timeLeft)}` : fmtTime(timeLeft);
  $('hudRole').textContent = role === 'trapper' ? '💀 TRAPPER' : '🏃 RUNNER';
  const runners = players.filter((p) => p.id !== match.trapperId);
  const alive = runners.filter((p) => p.id === net.playerId ? local.alive : remoteStates.get(p.id)?.alive !== false).length;
  $('hudAlive').textContent = `${alive} runner${alive === 1 ? '' : 's'} alive`;
  $('hudRound').textContent = `Round ${match.round}/${match.rounds} · ${mapById(match.mapId).name}`;
  $('playerList').innerHTML = players.map((p) => {
    const st = p.id === net.playerId ? local : remoteStates.get(p.id);
    const dead = st && st.alive === false;
    const trap = p.id === match.trapperId;
    return `<li style="opacity:${dead ? .45 : 1}"><span class="dot" style="background:${p.color || '#ff5d8f'}"></span>${escapeHtml(p.name)} ${trap ? '💀' : dead ? '☠' : ''}</li>`;
  }).join('');
  const slideRatio = local.sliding ? clamp(local.slideTime / 0.9, 0, 1) : 1 - clamp(local.slideCooldown, 0, 1);
  $('slideMeter').firstElementChild.style.width = `${slideRatio * 100}%`;
  $('slideMeter').firstElementChild.style.background = local.slideCooldown > 0 && !local.sliding ? '#ff5d8f' : '#90e0a0';
  if (role === 'trapper' && world) {
    for (const trap of world.traps) {
      if (!trap.ui) continue;
      const remaining = Math.max(0, trap.cooldownUntil - now);
      trap.ui.querySelector('.cool').style.height = `${remaining / (trap.info.cooldown * 1000) * 100}%`;
      trap.ui.disabled = remaining > 0 || gameState !== 'play';
    }
  }
}

// ---------- Main loop ----------
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - lastFrame) / 1000 || 0.016);
  lastFrame = now;
  const input = controls.poll();

  if (world) updateWorld(world, Date.now(), dt);
  updateParticles(dt);

  if (menuMode && world) {
    camYaw += dt * 0.03;
    const target = new THREE.Vector3(0, 0, -20);
    camera.position.set(Math.sin(camYaw) * 18, 9, Math.cos(camYaw) * 18 - 10);
    camera.lookAt(target);
  }

  if (gameState === 'countdown' || gameState === 'play' || gameState === 'intermission') {
    updateRemotes(dt);
    if (gameState === 'countdown') {
      updateCamera(dt, input);
      if (Date.now() >= match.startAt) { gameState = 'play'; toast('GO!'); sfx('go'); }
    } else if (gameState === 'play') {
      updateCamera(dt, input);
      if (role === 'trapper') {
        for (const i of input.traps) {
          const trap = world?.traps[i];
          if (trap) requestTrap(trap.def.id);
        }
        if (localNode) {
          localNode.position.copy(local.pos);
          animateCharacter(localNode, { ...local, grounded: true }, now / 1000);
        }
      } else {
        updateRunner(dt, input);
      }
      updateHUD();
      netAccum += dt;
      if (netAccum >= 0.05) {
        netAccum = 0;
        sendLocalState();
        if (isHost) {
          snapshotAccum += 0.05;
          if (snapshotAccum >= 0.05) {
            snapshotAccum = 0;
            const states = [];
            if (local) states.push({
              id: net.playerId, name: profile.name, color: profile.color, role,
              x: local.pos.x, y: local.pos.y, z: local.pos.z, yaw: local.yaw,
              vx: local.vel.x, vy: local.vel.y, vz: local.vel.z,
              grounded: local.grounded, sliding: local.sliding, sprinting: local.sprinting,
              alive: local.alive, finished: local.finished, celebrate: local.celebrate,
            });
            for (const s of remoteStates.values()) states.push(s);
            net.send({ type: 'snapshot', states });
          }
        }
      }
      if (isHost && Date.now() > match.startAt + match.duration * 1000) {
        finishRound('trapper', 'Time ran out.');
      }
    }
  }

  if (previewRenderer && !$('customizeScreen').classList.contains('hidden')) {
    previewChar.rotation.y += dt * 0.8;
    previewRenderer.render(previewScene, previewCamera);
  }

  fpsFrames++;
  if (settings.quality === 'auto' && now - lastFpsCheck > 5000) {
    const fps = fpsFrames * 1000 / (now - lastFpsCheck);
    if (fps < 34 && !qualityLow) { qualityLow = true; applyQuality(); }
    else if (fps > 55 && qualityLow) { qualityLow = false; applyQuality(); }
    fpsFrames = 0;
    lastFpsCheck = now;
  }
  renderer.render(scene, camera);
}

// ---------- Menus and events ----------
function bindUI() {
  $('nameInput').value = profile.name;
  $('colorChip').style.background = profile.color;
  $('connectionBadge').textContent = supabaseConfigured()
    ? 'Online mode: Supabase Realtime.'
    : 'Local demo mode (same-browser tabs). Add Supabase keys in config.js for internet play.';
  $('ipadTip').classList.toggle('hidden', !isTouchDevice());

  $('playBtn').onclick = () => { setProfileFromUI(); showScreen('playScreen'); refreshRooms(); };
  $('hostBtn').onclick = () => { setProfileFromUI(); showScreen('hostScreen'); };
  $('joinBtn').onclick = () => { setProfileFromUI(); showScreen('joinScreen'); };
  $('customizeBtn').onclick = () => { initPreview(); setPreviewColor(profile.color); showScreen('customizeScreen'); };
  $('settingsBtn').onclick = openSettings;
  $('playBack').onclick = showMenu;
  $('hostBack').onclick = showMenu;
  $('joinBack').onclick = showMenu;
  $('customizeBack').onclick = showMenu;
  $('settingsBack').onclick = () => { readSettingsUI(); showMenu(); };
  $('refreshRooms').onclick = refreshRooms;
  $('nameInput').addEventListener('change', setProfileFromUI);

  $('createRoomBtn').onclick = async () => {
    setProfileFromUI();
    const opts = {
      name: $('roomName').value.trim() || `${profile.name}'s room`,
      playerName: profile.name, color: profile.color,
      maxPlayers: Number($('maxPlayers').value), rounds: clamp(Number($('roundCount').value) || 5, 1, 10),
      mapId: $('mapSelect').value, isPublic: !$('privateRoom').checked,
    };
    try { await net.createRoom(opts); enterLobby(); }
    catch (e) { toast(e.message || 'Could not create room'); }
  };
  $('joinRoomBtn').onclick = async () => {
    setProfileFromUI();
    const code = $('codeInput').value.toUpperCase().trim();
    if (code.length !== 5) { toast('Room codes are 5 letters.'); return; }
    try { await net.joinRoom(code); enterLobby(); }
    catch (e) { toast(e.message || 'Could not join room'); }
  };
  $('codeInput').addEventListener('input', () => { $('codeInput').value = $('codeInput').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('startBtn').onclick = startMatch;
  $('leaveLobbyBtn').onclick = async () => { await net.leaveRoom(); showMenu(); };
  $('lobbyMap').onchange = updateRoomSettings;
  $('lobbyRounds').onchange = updateRoomSettings;
  $('continueBtn').onclick = backToLobby;

  const swatches = ['#ff5d8f', '#ffd25d', '#90e0a0', '#70d6ff', '#9b8ce0', '#ff8c42', '#f6c453', '#c9a0ff', '#ffffff', '#201a2e', '#63c7c9', '#ff3030'];
  $('swatches').innerHTML = '';
  for (const color of swatches) {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = color;
    b.setAttribute('aria-label', `Choose ${color}`);
    b.onclick = () => { profile.color = color; $('customColor').value = color; setPreviewColor(color); saveProfile(); markSwatch(); };
    $('swatches').appendChild(b);
  }
  function markSwatch() {
    [...$('swatches').children].forEach((el) => el.classList.toggle('selected', el.style.background === profile.color || rgbToHex(el.style.background) === profile.color));
  }
  $('customColor').value = profile.color;
  $('customColor').addEventListener('input', (e) => { profile.color = e.target.value; setPreviewColor(profile.color); saveProfile(); });
  $('saveColorBtn').onclick = () => { saveProfile(); setPreviewColor(profile.color); toast('Look saved!'); sfx('click'); };

  $('muteBtn').onclick = () => { settings.sound = !settings.sound; saveSettings(settings); updateMute(); unlockAudio(); };
  $('fullBtn').onclick = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch { toast('Fullscreen is not available here.'); }
  };
  document.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) {
      settings.sound = !settings.sound; saveSettings(settings); updateMute();
    }
  });
  setInterval(() => { if (!$('playScreen').classList.contains('hidden')) refreshRooms(); }, 5000);
  addEventListener('pagehide', () => { net?.leaveRoom(); });
  document.addEventListener('focusin', (e) => {
    if (e.target?.matches('input')) setTimeout(() => e.target.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250);
  });
}
function rgbToHex(rgb) {
  const m = rgb.match(/\d+/g);
  if (!m) return rgb;
  return `#${m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
}
function updateMute() {
  $('muteBtn').textContent = settings.sound ? '🔊' : '🔇';
}
function openSettings() {
  $('touchSize').value = settings.touchSize;
  $('joystickSide').value = settings.joystick;
  $('sensitivity').value = settings.sensitivity;
  $('quality').value = settings.quality;
  $('soundOn').checked = settings.sound;
  showScreen('settingsScreen');
}
function readSettingsUI() {
  settings.touchSize = Number($('touchSize').value);
  settings.joystick = $('joystickSide').value;
  settings.sensitivity = Number($('sensitivity').value);
  settings.quality = $('quality').value;
  settings.sound = $('soundOn').checked;
  saveSettings(settings);
  applyQuality();
  updateMute();
}
for (const id of ['touchSize', 'joystickSide', 'sensitivity', 'quality', 'soundOn']) {
  $(id)?.addEventListener('input', readSettingsUI);
}

async function boot() {
  fillMapSelects();
  saveProfile();
  updateMute();
  initThree();
  controls = new Controls(settings);
  window.__deathrun.controls = controls;
  bindUI();
  try {
    net = await createNet();
    net.on('message', onNetMessage);
    net.on('presence', onPresence);
    net.on('room', onRoom);
    net.on('error', (e) => toast(typeof e === 'string' ? e : e.message || 'Network error'));
  } catch (e) {
    toast(`Network setup failed: ${e.message}`);
  }
  showMenu();
  requestAnimationFrame(frame);
}
boot();
