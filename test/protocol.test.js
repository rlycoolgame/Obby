import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

const PORT = 3200 + Math.floor(Math.random() * 400);
const URL = `ws://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Bot {
  constructor(name) {
    this.name = name;
    this.msgs = [];
    this.waiters = [];
    this.pos = { x: 0, y: 0, z: 6, yaw: 0, vx: 0, vy: 0, vz: 0 };
    this.holdTimer = null;
  }

  async connect() {
    this.ws = new WebSocket(URL);
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      this.msgs.push(msg);
      for (const w of [...this.waiters]) {
        if (w.pred(msg)) {
          clearTimeout(w.timer);
          this.waiters.splice(this.waiters.indexOf(w), 1);
          w.resolve(msg);
        }
      }
    });
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  waitFor(pred, label, timeout = 6000) {
    const found = this.msgs.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error(`Timeout waiting for ${label}\nLast msgs: ${JSON.stringify(this.msgs.slice(-4))}`));
      }, timeout);
      this.waiters.push(w);
    });
  }

  hold(pos) {
    Object.assign(this.pos, pos);
    if (this.holdTimer) return;
    this.holdTimer = setInterval(() => this.send({ type: 'state', ...this.pos }), 50);
  }

  moveTo(pos) {
    Object.assign(this.pos, pos);
  }

  stop() {
    if (this.holdTimer) clearInterval(this.holdTimer);
    this.holdTimer = null;
  }

  close() {
    this.stop();
    this.ws.close();
  }
}

const is = (type, kind) => (m) => m.type === type && (kind === undefined || m.kind === kind);

async function run() {
  const server = spawn('node', ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stderr.on('data', (d) => process.stderr.write(`[server] ${d}`));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server boot timeout')), 8000);
    server.stdout.on('data', (d) => {
      if (d.toString().includes('running on')) { clearTimeout(timer); resolve(); }
    });
    server.once('exit', (code) => reject(new Error(`server exited early: ${code}`)));
  });

  try {
    // HTTP sanity
    const res = await fetch(`http://127.0.0.1:${PORT}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<title>obby<\/title>/);
    console.log('✓ serves the game page');

    await soloTest();
    await partyTest();
    await fourPlayerTest();
    console.log('\nALL PROTOCOL TESTS PASSED');
  } finally {
    server.kill('SIGTERM');
  }
}

async function soloTest() {
  const b = new Bot('Solo');
  await b.connect();
  b.send({ type: 'join', name: 'Solo', mode: 'solo' });
  const welcome = await b.waitFor(is('welcome'), 'solo welcome');
  assert.equal(welcome.mode, 'solo');
  const start = await b.waitFor(is('start'), 'solo start');
  assert.equal(start.mode, 'solo');
  assert.equal(start.players.length, 1);
  const myId = welcome.id;
  b.hold({ x: 0, y: 0, z: 6 });
  await b.waitFor(is('snapshot'), 'first snapshot');
  console.log('✓ solo room auto-starts');

  // Plate gate (solo needs one plate)
  b.moveTo({ x: -4, y: 0, z: -31 });
  const gates1 = await b.waitFor((m) => m.type === 'gates' && m.platesOpen, 'solo plate gate');
  assert.equal(gates1.platesOpen, true);
  console.log('✓ solo buddy-button gate opens on one plate');

  // Checkpoint progression
  b.moveTo({ x: 0, y: 0, z: -28 });
  await b.waitFor((m) => m.kind === 'checkpoint' && m.id === myId && m.cp === 1, 'cp1');
  b.moveTo({ x: 0, y: 0, z: -48 });
  await b.waitFor((m) => m.kind === 'checkpoint' && m.cp === 2, 'cp2');
  console.log('✓ checkpoints advance');

  // Sacrifice auto-opens in solo
  b.moveTo({ x: 0, y: 0, z: -70 });
  await b.waitFor((m) => m.type === 'gates' && m.sacRescued, 'solo sacrifice');
  console.log('✓ solo sacrifice gate opens on touch');

  // Death + respawn
  b.moveTo({ x: 0, y: 0, z: -82 });
  await b.waitFor((m) => m.kind === 'checkpoint' && m.cp === 3, 'cp3');
  b.send({ type: 'died', reason: 'fell', vx: 0, vy: 0, vz: 0 });
  await b.waitFor((m) => m.kind === 'death' && m.id === myId, 'death event');
  const resp = await b.waitFor((m) => m.kind === 'respawn' && m.id === myId, 'respawn event', 4000);
  assert.ok(Math.abs(resp.z - -82) < 3, 'respawns at checkpoint 3');
  console.log('✓ death broadcasts and respawns at checkpoint');

  // Cannon auto-yeet
  b.moveTo({ x: 0, y: 0, z: -91 });
  await b.waitFor((m) => m.kind === 'checkpoint' && m.cp === 4, 'cp4');
  b.moveTo({ x: -3, y: 0, z: -95 });
  await b.waitFor((m) => m.type === 'gates' && m.cannonLoaded === myId, 'cannon loaded');
  await b.waitFor((m) => m.kind === 'launch' && m.id === myId, 'auto launch', 4000);
  b.moveTo({ x: 0, y: 4.5, z: -110 });
  await b.waitFor((m) => m.type === 'gates' && m.stairs && m.finalOpen, 'stairs deployed');
  console.log('✓ solo cannon auto-loads, auto-yeets, sky plate deploys stairs');

  // Finish + podium
  b.moveTo({ x: 0, y: 6, z: -134 });
  const fin = await b.waitFor((m) => m.kind === 'finish' && m.id === myId, 'finish');
  assert.equal(fin.place, 1);
  const pod = await b.waitFor((m) => m.kind === 'podium', 'podium', 5000);
  assert.equal(pod.standings[0].name, 'Solo');
  assert.equal(pod.standings[0].place, 1);
  console.log('✓ solo finish produces podium');
  b.close();
}

async function partyTest() {
  const host = new Bot('Host');
  await host.connect();
  host.send({ type: 'join', name: 'Host', mode: 'create' });
  const hw = await host.waitFor(is('welcome'), 'host welcome');
  const code = hw.code;
  assert.equal(code.length, 4);

  const guest = new Bot('Guest');
  await guest.connect();
  guest.send({ type: 'join', name: 'Guest', mode: 'join', code });
  await guest.waitFor(is('welcome'), 'guest welcome');
  await host.waitFor((m) => m.type === 'lobby' && m.players.length === 2, '2-player lobby');
  console.log('✓ party room create/join with code');

  host.send({ type: 'start' });
  await host.waitFor(is('start'), 'party start');
  await guest.waitFor(is('start'), 'guest sees start');

  // One plate alone must NOT open the 2-player gate
  host.hold({ x: -4, y: 0, z: -31 });
  guest.hold({ x: 0, y: 0, z: 6 });
  await sleep(1400);
  assert.equal(host.msgs.some((m) => m.type === 'gates' && m.platesOpen), false, 'gate opened with only one player on plates');

  // Both on distinct plates -> opens
  guest.moveTo({ x: 4, y: 0, z: -31 });
  await host.waitFor((m) => m.type === 'gates' && m.platesOpen, 'party plate gate');
  console.log('✓ 2-player gate requires two distinct plates');

  // Grim rotation at 12s
  const grim = await host.waitFor((m) => m.kind === 'grim' && m.id, 'grim assignment', 16000);
  const grimBot = grim.id === hw.id ? host : guest;
  const victimBot = grimBot === host ? guest : host;
  assert.ok(grim.id === hw.id || grim.id === (await guest.waitFor(is('welcome'))).id);
  console.log('✓ Grim is assigned');

  // Stand together, smite, then revive
  grimBot.moveTo({ x: 0, y: 0, z: -28 });
  victimBot.moveTo({ x: 1, y: 0, z: -28 });
  await sleep(400);
  grimBot.send({ type: 'power', power: 'smite' });
  const death = await victimBot.waitFor((m) => m.kind === 'death' && m.reason === 'smite', 'smite death');
  assert.equal(death.by, grim.id);
  await sleep(200);
  grimBot.send({ type: 'power', power: 'revive' });
  await victimBot.waitFor((m) => m.kind === 'respawn' && m.id === death.id, 'revive respawn');
  console.log('✓ Grim smite kills and revive brings back');

  grimBot.send({ type: 'power', power: 'phase' });
  await host.waitFor((m) => m.type === 'gates' && m.phaseRemaining > 0, 'phase bridge');
  console.log('✓ Grim ghost bridge activates');

  host.close();
  guest.close();
}

async function fourPlayerTest() {
  const bots = [];
  const host = new Bot('P1');
  await host.connect();
  host.send({ type: 'join', name: 'P1', mode: 'create' });
  const hw = await host.waitFor(is('welcome'), 'p1 welcome');
  bots.push(host);
  for (let i = 2; i <= 4; i++) {
    const b = new Bot('P' + i);
    await b.connect();
    b.send({ type: 'join', name: 'P' + i, mode: 'join', code: hw.code });
    await b.waitFor(is('welcome'), `p${i} welcome`);
    bots.push(b);
  }
  await host.waitFor((m) => m.type === 'lobby' && m.players.length === 4, '4-player lobby');

  // 5th player rejected
  const fifth = new Bot('P5');
  await fifth.connect();
  fifth.send({ type: 'join', name: 'P5', mode: 'join', code: hw.code });
  await fifth.waitFor((m) => m.type === 'error', '5th player rejected');
  fifth.close();

  host.send({ type: 'start' });
  await host.waitFor(is('start'), '4p start');

  // 3 on plates: not enough. 4 on plates: open.
  bots[0].hold({ x: -4, y: 0, z: -31 });
  bots[1].hold({ x: 4, y: 0, z: -31 });
  bots[2].hold({ x: -4, y: 0, z: -35 });
  bots[3].hold({ x: 0, y: 0, z: 6 });
  await sleep(1400);
  assert.equal(host.msgs.some((m) => m.type === 'gates' && m.platesOpen), false, '4p gate opened with 3 players');
  bots[3].moveTo({ x: 4, y: 0, z: -35 });
  await host.waitFor((m) => m.type === 'gates' && m.platesOpen, '4p plate gate');
  console.log('✓ 4-player gate needs all four, and room caps at 4');

  for (const b of bots) b.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});