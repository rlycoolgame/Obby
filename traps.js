import * as THREE from './vendor/three.module.js';

// Trap catalogue. `cooldown` is authoritative on the host; `duration` is how
// long the dangerous/altered state lasts. Every trap has a visible warning cue.
export const TRAP_INFO = {
  spinner:       { name: 'Spinning Bar', icon: '🌀', cooldown: 7,  duration: 4, hint: 'Jump the sweeping bar' },
  lowBar:        { name: 'Low Sweeper', icon: '🎚️', cooldown: 6,  duration: 3, hint: 'Slide under the bar' },
  gate:          { name: 'Shutter Gate', icon: '🚪', cooldown: 9,  duration: 4, hint: 'Slide through the low gap' },
  ceiling:       { name: 'Laser Ceiling', icon: '⚡', cooldown: 10, duration: 4, hint: 'Only slide height is safe' },
  ice:           { name: 'Ice Floor', icon: '🧊', cooldown: 12, duration: 6, hint: 'No steering on the ice' },
  slipperyRamp:  { name: 'Tilting Ramp', icon: '↘️', cooldown: 10, duration: 5, hint: 'The ramp shoves you sideways' },
  boost:         { name: 'Boost Ramp', icon: '🚀', cooldown: 9,  duration: 4, hint: 'Slide for speed — watch the end' },
  conveyor:      { name: 'Sliding Platform', icon: '↔️', cooldown: 10, duration: 5, hint: 'The platform changes direction' },
  tunnelCrusher: { name: 'Tunnel Crusher', icon: '🔨', cooldown: 8,  duration: 3, hint: 'Slide under the crusher' },
  fallingFloor:  { name: 'Falling Floor', icon: '🕳️', cooldown: 10, duration: 4, hint: 'The floor drops away' },
  crusher:       { name: 'Crusher', icon: '🧱', cooldown: 8,  duration: 3, hint: 'Do not stand under the block' },
  hammer:        { name: 'Swing Hammer', icon: '⚒️', cooldown: 8,  duration: 4, hint: 'Time the swinging hammer' },
  spikes:        { name: 'Pop-up Spikes', icon: '🔺', cooldown: 7,  duration: 3, hint: 'Jump the spike strip' },
  pusher:        { name: 'Pushing Wall', icon: '➡️', cooldown: 10, duration: 3, hint: 'Do not let it push you off' },
};

const MAT = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
const box = (w, h, d, color) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), MAT(color));
const cyl = (rt, rb, h, color, n = 8) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, n), MAT(color));

function iconSprite(text) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255,244,250,0.95)';
  ctx.beginPath();
  ctx.arc(64, 64, 56, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#201a2e';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.font = '64px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 70);
  const tex = new THREE.CanvasTexture(c);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  spr.scale.set(1.1, 1.1, 1.1);
  return spr;
}

function warningBase(def, color = 0xffd25d) {
  const g = new THREE.Group();
  const plate = box(Math.max(1.4, def.w * 0.7), 0.08, Math.max(1.2, def.d * 0.7), color);
  plate.position.set(def.x, def.y + 0.04, def.z);
  g.add(plate);
  const icon = iconSprite(TRAP_INFO[def.type].icon);
  icon.position.set(def.x, def.y + 2.0, def.z);
  g.add(icon);
  return g;
}

export function createTrap(def) {
  const info = TRAP_INFO[def.type];
  const group = new THREE.Group();
  group.add(warningBase(def, def.type === 'ice' ? 0xbde0fe : 0xffd25d));
  const t = {
    def, type: def.type, group, info,
    activeAt: -1e9, cooldownUntil: 0, activeUntil: 0,
    solids: [], hazards: [], effects: [], ground: null, segments: [],
    parts: {}, seed: def.seed || 1,
  };
  const { x, y, z, w, d } = def;

  if (def.type === 'spinner') {
    const pole = cyl(0.16, 0.2, 2.2, 0x444455);
    pole.position.set(x, y + 1.1, z);
    group.add(pole);
    const pivot = new THREE.Group();
    pivot.position.set(x, y + 0.95, z);
    const bar = box(w, 0.24, 0.24, 0xff5d5d);
    pivot.add(bar);
    group.add(pivot);
    t.parts.pivot = pivot;
  } else if (def.type === 'lowBar') {
    for (const s of [-1, 1]) {
      const post = box(0.22, 2.0, 0.22, 0x444455);
      post.position.set(x + s * w / 2, y + 1, z);
      group.add(post);
    }
    const bar = box(w, 0.24, 0.3, 0xff5d8f);
    bar.position.set(x, y + 1.25, z);
    group.add(bar);
    t.parts.bar = bar;
  } else if (def.type === 'gate' || def.type === 'ceiling' || def.type === 'tunnelCrusher') {
    const color = def.type === 'ceiling' ? 0xff3030 : def.type === 'gate' ? 0xff90b3 : 0x8a6d8f;
    const shutter = box(w, 2.4, def.type === 'gate' ? 0.45 : Math.min(d, 5), color);
    shutter.position.set(x, y + 2.2, z);
    group.add(shutter);
    if (def.type === 'ceiling' || def.type === 'tunnelCrusher') {
      for (let i = -2; i <= 2; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.55, 4), MAT(0xff3030));
        spike.position.set(x + i * w / 5, y + 0.85, z);
        spike.rotation.x = Math.PI;
        group.add(spike);
        (t.parts.spikes ||= []).push(spike);
      }
    }
    t.parts.shutter = shutter;
  } else if (def.type === 'ice') {
    const ice = box(w, 0.08, d, 0x9fe8ff);
    ice.position.set(x, y + 0.05, z);
    group.add(ice);
    t.parts.ice = ice;
  } else if (def.type === 'slipperyRamp' || def.type === 'boost') {
    const ramp = def.ramp;
    const len = ramp ? ramp.length : d + 2;
    const surface = box((ramp ? ramp.w : w), 0.18, len, def.type === 'boost' ? 0x90e0a0 : 0xc9a0ff);
    surface.position.set(x, (ramp ? ramp.lowY : y) + 0.55, z);
    surface.rotation.x = def.type === 'boost' ? -0.16 : 0.16;
    group.add(surface);
    for (let i = 0; i < 3; i++) {
      const arrow = box(0.35, 0.05, 0.8, def.type === 'boost' ? 0x2a9d5c : 0xff5d8f);
      arrow.position.set(x, (ramp ? ramp.lowY : y) + 0.75, z + (i - 1) * 1.2);
      group.add(arrow);
    }
    t.parts.surface = surface;
  } else if (def.type === 'conveyor') {
    const rail1 = box(w + 4, 0.16, 0.16, 0x444455);
    rail1.position.set(x, y - 0.2, z - d / 2);
    const rail2 = rail1.clone();
    rail2.position.z = z + d / 2;
    group.add(rail1, rail2);
    const platform = box(w, 0.55, d, 0x8ecae6);
    platform.position.set(x, y - 0.28, z);
    group.add(platform);
    t.parts.platform = platform;
  } else if (def.type === 'fallingFloor') {
    const floor = box(w, 0.55, d, 0xf6a853);
    floor.position.set(x, y - 0.28, z);
    group.add(floor);
    t.parts.floor = floor;
  } else if (def.type === 'crusher') {
    const block = box(w * 0.7, 1.6, Math.min(d, 3), 0x6b5bb0);
    block.position.set(x, y + 4.2, z);
    group.add(block);
    const stripes = box(w * 0.72, 0.25, Math.min(d, 3) + 0.02, 0xffd25d);
    stripes.position.set(x, y + 3.45, z);
    group.add(stripes);
    t.parts.block = block;
    t.parts.stripes = stripes;
  } else if (def.type === 'hammer') {
    const pivot = new THREE.Group();
    pivot.position.set(x, y + 3.4, z);
    const arm = box(0.22, 2.8, 0.22, 0x444455);
    arm.position.y = -1.2;
    pivot.add(arm);
    const head = box(1.5, 1.0, 1.0, 0xff5d5d);
    head.position.y = -2.7;
    pivot.add(head);
    group.add(pivot);
    t.parts.pivot = pivot;
  } else if (def.type === 'spikes') {
    const spikes = [];
    for (let i = 0; i < 5; i++) {
      const s = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.9, 4), MAT(0xff3030));
      s.position.set(x + (i - 2) * w / 5, y - 0.3, z);
      group.add(s);
      spikes.push(s);
    }
    t.parts.spikes = spikes;
  } else if (def.type === 'pusher') {
    const wall = box(1.0, 2.4, Math.min(d, 4), 0xff8c42);
    wall.position.set(x - w / 2, y + 1.2, z);
    group.add(wall);
    t.parts.wall = wall;
  }
  return t;
}

export function triggerTrap(trap, at = Date.now()) {
  const now = Date.now();
  if (now < trap.cooldownUntil) return false;
  trap.activeAt = at;
  trap.activeUntil = at + trap.info.duration * 1000;
  trap.cooldownUntil = now + trap.info.cooldown * 1000;
  return true;
}

// Recompute animation and collision volumes. `now` is milliseconds.
export function updateTrap(trap, now) {
  const { def, type, parts } = trap;
  const { x, y, z, w, d } = def;
  const t = (now - trap.activeAt) / 1000;
  const active = now < trap.activeUntil;
  const phase = active ? Math.min(1, t / 0.45) : 0;
  trap.solids = [];
  trap.hazards = [];
  trap.effects = [];
  trap.ground = null;
  trap.segments = [];

  if (type === 'spinner') {
    const speed = active ? 7 : 0.8;
    parts.pivot.rotation.y = now / 1000 * speed;
    trap.segments.push({ x, z, y: y + 0.95, len: w, angle: parts.pivot.rotation.y, h: 0.35, r: 0.28 });
  } else if (type === 'lowBar') {
    const sweep = active ? Math.sin(t * 4) * 1.7 : 0;
    parts.bar.position.z = z + sweep;
    trap.hazards.push({ x, y: y + 1.25, z: z + sweep, w, h: 0.3, d: 0.45 });
    trap.solids.push({ x: x - w / 2, y: y + 1, z, w: 0.25, h: 2, d: 0.3 }, { x: x + w / 2, y: y + 1, z, w: 0.25, h: 2, d: 0.3 });
  } else if (type === 'gate') {
    const closed = active ? phase : 0;
    const gap = 2.6 - closed * 1.7;
    parts.shutter.position.y = y + gap + 1.2;
    trap.hazards.push({ x, y: y + gap + 1.2, z, w, h: 2.4, d: 0.5 });
  } else if (type === 'ceiling') {
    const closed = active ? phase : 0;
    const bottom = 2.8 - closed * 1.9;
    parts.shutter.position.y = y + bottom + 1.2;
    for (const s of parts.spikes || []) s.position.y = y + bottom - 0.1;
    trap.hazards.push({ x, y: y + bottom + 1.2, z, w, h: 2.4, d: Math.min(d, 5) });
  } else if (type === 'ice') {
    parts.ice.material.color.setHex(active ? 0x70d6ff : 0xbde0fe);
    parts.ice.material.emissive?.setHex(active ? 0x1a5a70 : 0x000000);
    if (active) trap.effects.push({ kind: 'ice', x, z, w, d });
  } else if (type === 'slipperyRamp') {
    parts.surface.rotation.z = active ? Math.sin(t * 2) * 0.08 : 0;
    trap.effects.push({ kind: 'slippery', x, z, w: w + 1, d: d + 2, strength: active ? 7 : 2.5 });
    if (def.ramp) trap.effects.push({ kind: 'ramp', ...def.ramp });
  } else if (type === 'boost') {
    trap.effects.push({ kind: 'boost', x, z, w: w + 1, d: d + 2 });
    if (def.ramp) trap.effects.push({ kind: 'ramp', ...def.ramp });
    if (active) {
      const hz = z - d / 2 + 0.4;
      trap.hazards.push({ x, y: y + 0.45, z: hz, w, h: 0.9, d: 0.6 });
      if (!parts.popup) {
        const pop = box(w, 0.8, 0.5, 0xff3030);
        pop.position.set(x, y + 0.4, hz);
        trap.group.add(pop);
        parts.popup = pop;
      }
      parts.popup.visible = true;
    } else if (parts.popup) parts.popup.visible = false;
  } else if (type === 'conveyor') {
    const dir = active ? -1 : 1;
    const speed = active ? 2.2 : 1;
    const px = x + Math.sin(now / 1000 * speed * 0.7 + def.seed) * 2.6 * dir;
    parts.platform.position.x = px;
    trap.ground = { x: px, y, z, w, d, dx: Math.cos(now / 1000 * speed * 0.7 + def.seed) * 2.6 * dir * speed * 0.7 };
  } else if (type === 'fallingFloor') {
    const drop = active ? Math.min(1, t / 0.8) : 0;
    const fy = y - drop * 9;
    parts.floor.position.y = fy - 0.28;
    parts.floor.visible = drop < 0.98;
    if (drop < 0.25) trap.ground = { x, y, z, w, d, dx: 0 };
  } else if (type === 'crusher') {
    const down = active ? Math.min(1, t / 0.35) : Math.max(0, 1 - t / 0.5);
    const by = y + 4.2 - down * 3.3;
    parts.block.position.y = by;
    parts.stripes.position.y = by - 0.75;
    if (down > 0.55) trap.hazards.push({ x, y: y + 0.8, z, w: w * 0.7, h: 1.6, d: Math.min(d, 3) });
  } else if (type === 'hammer') {
    const swing = active ? Math.sin(t * 5) * 1.1 : Math.sin(now / 1000 * 1.5) * 0.15;
    parts.pivot.rotation.z = swing;
    const hx = x + Math.sin(swing) * 2.6;
    trap.hazards.push({ x: hx, y: y + 0.9, z, w: 1.6, h: 1.4, d: 1.2 });
  } else if (type === 'spikes') {
    const up = active ? Math.min(1, t / 0.18) : 0;
    for (const s of parts.spikes) s.position.y = y - 0.3 + up * 0.8;
    if (up > 0.5) trap.hazards.push({ x, y: y + 0.35, z, w, h: 0.8, d: Math.min(d, 2) });
  } else if (type === 'pusher') {
    const travel = active ? Math.min(1, t / 1.4) : 0;
    const px = x - w / 2 + travel * (w + 1);
    parts.wall.position.x = px;
    trap.solids.push({ x: px, y: y + 1.2, z, w: 1.0, h: 2.4, d: Math.min(d, 4) });
    if (active) trap.effects.push({ kind: 'push', x: px, z, w: 1.4, d: Math.min(d, 4), dx: 6 * (1 - travel * 0.4) });
  }
  return trap;
}

export function trapLabel(type) {
  const info = TRAP_INFO[type];
  return `${info.icon} ${info.name}`;
}