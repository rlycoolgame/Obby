import * as THREE from './vendor/three.module.js';
import { createTrap, updateTrap } from './traps.js';

const mat = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
const box = (w, h, d, color) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));

function textSprite(text, color = '#201a2e', bg = 'rgba(255,255,255,0.9)') {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(4, 4, 504, 120);
  ctx.strokeStyle = '#201a2e';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 502, 118);
  ctx.font = 'bold 58px "Comic Sans MS", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, 256, 68);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true }));
  sprite.scale.set(4.5, 1.1, 1);
  return sprite;
}

export function createCharacter(color = '#ff5d8f') {
  const group = new THREE.Group();
  const body = box(0.72, 0.82, 0.42, color);
  body.position.y = 1.05;
  const head = box(0.58, 0.58, 0.58, color);
  head.position.y = 1.75;
  const legL = new THREE.Group(); legL.position.set(-0.2, 0.65, 0);
  const legR = new THREE.Group(); legR.position.set(0.2, 0.65, 0);
  const legMeshL = box(0.24, 0.65, 0.26, 0x201a2e); legMeshL.position.y = -0.32;
  const legMeshR = box(0.24, 0.65, 0.26, 0x201a2e); legMeshR.position.y = -0.32;
  legL.add(legMeshL); legR.add(legMeshR);
  const armL = new THREE.Group(); armL.position.set(-0.48, 1.38, 0);
  const armR = new THREE.Group(); armR.position.set(0.48, 1.38, 0);
  const armMeshL = box(0.2, 0.72, 0.22, color); armMeshL.position.y = -0.3;
  const armMeshR = box(0.2, 0.72, 0.22, color); armMeshR.position.y = -0.3;
  armL.add(armMeshL); armR.add(armMeshR);
  const eyeL = box(0.07, 0.09, 0.03, 0x201a2e); eyeL.position.set(-0.13, 1.8, -0.3);
  const eyeR = box(0.07, 0.09, 0.03, 0x201a2e); eyeR.position.set(0.13, 1.8, -0.3);
  const smile = box(0.18, 0.04, 0.03, 0x201a2e); smile.position.set(0, 1.65, -0.3);
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.48, 16), new THREE.MeshBasicMaterial({ color: 0x201a2e, transparent: true, opacity: 0.25, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  group.add(body, head, legL, legR, armL, armR, eyeL, eyeR, smile, shadow);
  group.userData = { body, head, legL, legR, armL, armR, shadow, color };
  return group;
}

export function animateCharacter(node, state, time) {
  const u = node.userData;
  if (!u || !u.body) return;
  const speed = Math.hypot(state.vx || 0, state.vz || 0);
  const running = speed > 0.5 && state.grounded;
  const swing = running ? Math.sin(time * (state.sprinting ? 15 : 11)) * Math.min(0.85, speed * 0.08) : 0;
  u.legL.rotation.x = swing;
  u.legR.rotation.x = -swing;
  u.armL.rotation.x = -swing * 0.8;
  u.armR.rotation.x = swing * 0.8;
  u.armL.rotation.z = 0;
  u.armR.rotation.z = 0;
  u.body.rotation.x = 0;
  u.head.rotation.x = 0;
  if (!state.grounded && state.alive !== false) {
    u.legL.rotation.x = -0.35;
    u.legR.rotation.x = 0.45;
    u.armL.rotation.z = -0.6;
    u.armR.rotation.z = 0.6;
  }
  if (state.sliding) {
    u.body.rotation.x = -0.55;
    u.head.rotation.x = 0.35;
    u.armL.rotation.z = -1.15;
    u.armR.rotation.z = 1.15;
    u.legL.rotation.x = -0.8;
    u.legR.rotation.x = -0.35;
  }
  if (state.celebrate) {
    u.armL.rotation.z = -2.6;
    u.armR.rotation.z = 2.6;
  }
  if (state.alive === false) {
    node.rotation.z += 0.08;
    node.position.y += 0.01;
  }
  u.shadow.material.opacity = state.grounded ? 0.25 : 0.1;
}

function platformMesh(p) {
  let mesh;
  if (p.shape === 'cylinder') {
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(p.w * 0.56, p.w * 0.56, 1, 12), mat(p.color));
  } else if (p.shape === 'hex') {
    mesh = new THREE.Mesh(new THREE.CylinderGeometry(p.w * 0.58, p.w * 0.58, 1, 6), mat(p.color));
  } else {
    mesh = box(p.w, 1, p.d, p.color);
  }
  mesh.position.set(p.x, p.y - 0.5, p.z);
  return mesh;
}

function decoration(d) {
  const g = new THREE.Group();
  if (d.kind === 'lollipop') {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 2.4, 6), mat(0xffffff));
    stick.position.y = 1.2;
    const candy = new THREE.Mesh(new THREE.SphereGeometry(0.85, 8, 6), mat(d.color));
    candy.position.y = 2.7;
    g.add(stick, candy);
  } else if (d.kind === 'candy') {
    const c = new THREE.Mesh(new THREE.SphereGeometry(0.9, 7, 5), mat(d.color));
    c.scale.set(1.3, 0.8, 0.8);
    g.add(c);
  } else if (d.kind === 'gear') {
    const gear = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.35, 8), mat(d.color));
    gear.rotation.x = Math.PI / 2;
    g.add(gear);
    for (let i = 0; i < 8; i++) {
      const tooth = box(0.35, 0.35, 0.4, 0x444455);
      const a = i / 8 * Math.PI * 2;
      tooth.position.set(Math.cos(a) * 1.1, Math.sin(a) * 1.1, 0);
      g.add(tooth);
    }
  } else if (d.kind === 'snow') {
    const tree = new THREE.Mesh(new THREE.ConeGeometry(1.0, 2.6, 6), mat(0x90e0a0));
    tree.position.y = 1.3;
    const snow = new THREE.Mesh(new THREE.ConeGeometry(0.72, 1.2, 6), mat(0xffffff));
    snow.position.y = 2.1;
    g.add(tree, snow);
  } else {
    const crayon = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.2, 6), mat(d.color));
    crayon.position.y = 1.1;
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.8, 6), mat(0x201a2e));
    tip.position.y = 2.55;
    g.add(crayon, tip);
  }
  g.position.set(d.x, d.y, d.z);
  g.scale.setScalar(d.s);
  g.rotation.y = d.rot;
  return g;
}

export function buildWorld(scene, course) {
  const group = new THREE.Group();
  scene.add(group);
  const traps = [];
  const trapById = new Map();
  const staticSolids = [];
  const disabled = new Set();

  for (const slot of course.slots) {
    if (slot.type === 'fallingFloor' || slot.type === 'conveyor') {
      const p = course.platforms.find((p) => p.index === Number(slot.id.slice(1)));
      if (p) disabled.add(p);
    }
    if (slot.kind === 'ramp') {
      slot.ramp = course.ramps.find((r) => Math.abs(r.z - (slot.z + (course.platforms.find((p) => p.index === Number(slot.id.slice(1)))?.d || 0) / 2)) < 2);
    }
  }

  for (const p of course.platforms) {
    if (disabled.has(p)) { p.disabledByTrap = true; continue; }
    if (p.ramp) {
      const support = box(p.w, 0.8, p.d, p.color);
      support.position.set(p.x, p.y - 0.6, p.z);
      group.add(support);
      continue;
    }
    const mesh = platformMesh(p);
    group.add(mesh);
    if (p.finish) {
      const label = textSprite('FINISH');
      label.position.set(p.x, p.y + 2.4, p.z);
      group.add(label);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(3.4, 0.16, 6, 20), mat(0x7cff6b, { emissive: 0x1a5a1a }));
      ring.position.set(p.x, p.y + 1.8, p.z);
      group.add(ring);
    }
    if (p.start) {
      const label = textSprite('START');
      label.position.set(p.x, p.y + 2.2, p.z + 2);
      group.add(label);
    }
  }

  for (const r of course.ramps) {
    const ramp = box(r.w, 0.25, r.length, 0x90e0a0);
    const angle = Math.atan2(r.highY - r.lowY, r.length);
    ramp.rotation.x = -angle;
    ramp.position.set(r.x, (r.highY + r.lowY) / 2, r.z - r.length / 2);
    group.add(ramp);
  }

  for (const t of course.tunnels) {
    const wallL = box(0.5, 2.4, t.d, 0x6b5bb0);
    wallL.position.set(t.x - t.w / 2 - 0.25, t.y + 1.2, t.z);
    const wallR = wallL.clone();
    wallR.position.x = t.x + t.w / 2 + 0.25;
    const roof = box(t.w + 1, 0.45, t.d, 0x6b5bb0);
    roof.position.set(t.x, t.y + 1.25, t.z);
    group.add(wallL, wallR, roof);
    staticSolids.push(
      { x: t.x - t.w / 2 - 0.25, y: t.y + 1.2, z: t.z, w: 0.5, h: 2.4, d: t.d },
      { x: t.x + t.w / 2 + 0.25, y: t.y + 1.2, z: t.z, w: 0.5, h: 2.4, d: t.d },
      { x: t.x, y: t.y + 1.25, z: t.z, w: t.w + 1, h: 0.45, d: t.d },
    );
  }

  for (const d of course.decorations) group.add(decoration(d));
  // Clouds are one instanced draw call instead of dozens of meshes.
  const cloudPuffs = [];
  for (const c of course.clouds) {
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      cloudPuffs.push({
        x: c.x + i * 1.1 * c.s,
        y: c.y + Math.sin(i) * 0.4 * c.s,
        z: c.z + (i % 2) * 0.6 * c.s,
        s: c.s * (0.8 + (i % 2) * 0.4),
      });
    }
  }
  if (cloudPuffs.length) {
    const cloudMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), mat(0xffffff), cloudPuffs.length);
    const dummy = new THREE.Object3D();
    cloudPuffs.forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.setScalar(p.s);
      dummy.updateMatrix();
      cloudMesh.setMatrixAt(i, dummy.matrix);
    });
    group.add(cloudMesh);
  }

  const lava = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), new THREE.MeshBasicMaterial({ color: course.map.lava }));
  lava.rotation.x = -Math.PI / 2;
  lava.position.set(0, -5, -course.length / 2);
  group.add(lava);

  const booth = new THREE.Group();
  const boothBase = box(8, 1, 7, 0x201a2e);
  boothBase.position.y = -0.5;
  const boothRail = box(8, 0.25, 0.25, 0xffd25d);
  boothRail.position.set(0, 1.0, -3.2);
  const boothLabel = textSprite('TRAPPER BOOTH');
  boothLabel.position.set(0, 2.5, 0);
  booth.add(boothBase, boothRail, boothLabel);
  booth.position.set(0, 13, 14);
  group.add(booth);

  for (const def of course.slots) {
    const trap = createTrap(def);
    group.add(trap.group);
    traps.push(trap);
    trapById.set(def.id, trap);
  }

  return { group, traps, trapById, staticSolids, lava, booth, course, map: course.map };
}

export function updateWorld(world, now, dt) {
  for (const trap of world.traps) updateTrap(trap, now);
  if (world.lava) {
    const c = new THREE.Color(world.map.lava);
    c.offsetHSL(Math.sin(now / 1400) * 0.015, 0, Math.sin(now / 900) * 0.03);
    world.lava.material.color.copy(c);
  }
}

export function groundAt(world, x, z, y) {
  let best = -Infinity;
  for (const p of world.course.platforms) {
    if (p.ramp || p.moving || p.disabledByTrap) continue;
    if (Math.abs(x - p.x) <= p.w / 2 && Math.abs(z - p.z) <= p.d / 2) {
      if (p.y <= y + 0.55 && p.y > best) best = p.y;
    }
  }
  for (const r of world.course.ramps) {
    if (Math.abs(x - r.x) <= r.w / 2 && z <= r.z + 0.3 && z >= r.z - r.length - 0.3) {
      const t = Math.max(0, Math.min(1, (r.z - z) / r.length));
      const top = r.highY + (r.lowY - r.highY) * t;
      if (top <= y + 0.6 && top > best) best = top;
    }
  }
  for (const trap of world.traps) {
    const g = trap.ground;
    if (g && Math.abs(x - g.x) <= g.w / 2 && Math.abs(z - g.z) <= g.d / 2) {
      if (g.y <= y + 0.55 && g.y > best) best = g.y;
    }
  }
  return best;
}

function overlap(px, py, pz, radius, height, b) {
  const nx = Math.max(b.x - b.w / 2, Math.min(px, b.x + b.w / 2));
  const nz = Math.max(b.z - b.d / 2, Math.min(pz, b.z + b.d / 2));
  const dx = px - nx;
  const dz = pz - nz;
  return dx * dx + dz * dz < radius * radius && py < b.y + b.h / 2 && py + height > b.y - b.h / 2;
}

export function collideSolids(world, pos, radius, height) {
  const all = world.staticSolids.slice();
  for (const t of world.traps) all.push(...t.solids);
  for (const b of all) {
    if (!overlap(pos.x, pos.y, pos.z, radius, height, b)) continue;
    const left = Math.abs((pos.x + radius) - (b.x - b.w / 2));
    const right = Math.abs((b.x + b.w / 2) - (pos.x - radius));
    const back = Math.abs((pos.z + radius) - (b.z - b.d / 2));
    const front = Math.abs((b.z + b.d / 2) - (pos.z - radius));
    const m = Math.min(left, right, back, front);
    if (m === left) pos.x = b.x - b.w / 2 - radius;
    else if (m === right) pos.x = b.x + b.w / 2 + radius;
    else if (m === back) pos.z = b.z - b.d / 2 - radius;
    else pos.z = b.z + b.d / 2 + radius;
  }
}

export function hazardHit(world, pos, radius, height) {
  for (const t of world.traps) {
    for (const h of t.hazards) {
      if (overlap(pos.x, pos.y, pos.z, radius, height, h)) return t;
    }
    for (const s of t.segments) {
      if (pos.y > s.y + s.h || pos.y + height < s.y - s.h) continue;
      const dx = Math.cos(s.angle) * s.len / 2;
      const dz = -Math.sin(s.angle) * s.len / 2;
      const vx = pos.x - s.x;
      const vz = pos.z - s.z;
      const along = Math.max(-1, Math.min(1, (vx * dx + vz * dz) / (s.len * s.len / 4)));
      const px = s.x + dx * along;
      const pz = s.z + dz * along;
      if (Math.hypot(pos.x - px, pos.z - pz) < radius + s.r && pos.y < s.y + s.h && pos.y + height > s.y - s.h) return t;
    }
  }
  return null;
}

export function effectsAt(world, x, z) {
  const out = [];
  for (const t of world.traps) {
    for (const e of t.effects) {
      if (e.kind === 'ramp') { out.push(e); continue; }
      if (Math.abs(x - e.x) <= (e.w || 0) / 2 && Math.abs(z - e.z) <= (e.d || 0) / 2) out.push(e);
    }
  }
  return out;
}

export function clearWorld(scene, world) {
  if (!world) return;
  scene.remove(world.group);
  world.group.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { m.map?.dispose(); m.dispose(); }
    }
  });
}
