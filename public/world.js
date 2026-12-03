import * as THREE from 'three';
import {
  BOXES, MOVING, SWEEPERS, CHECKPOINTS, PLATES, SAC_PLATE, CANNON,
} from '../shared/course.js';
import { makeTextSprite } from './util.js';

export class World {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.boxMeshes = new Map();
    this.plateMeshes = new Map();
    this.plateLabels = new Map();
    this.doorOpen = { plates: 0, sac: 0, final: 0 };
    this.movingState = MOVING.map((m) => ({ ...m, dx: 0, dy: 0, dz: 0 }));
    this.sweeperState = SWEEPERS.map((s) => ({ ...s, angle: s.phase }));
    this.phaseActive = false;

    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(0x87ceeb, 45, 175);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8a6d8f, 1.0);
    scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(30, 60, 20);
    scene.add(sun);

    // Lava of consequences
    this.lava = new THREE.Mesh(
      new THREE.PlaneGeometry(500, 500),
      new THREE.MeshBasicMaterial({ color: 0xff6a1f })
    );
    this.lava.rotation.x = -Math.PI / 2;
    this.lava.position.set(0, -11.8, -65);
    this.group.add(this.lava);
    const lavaGlow = new THREE.PointLight(0xff5a1f, 1.5, 90);
    lavaGlow.position.set(0, -6, -60);
    this.group.add(lavaGlow);

    // Clouds for morale
    const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    for (let i = 0; i < 14; i++) {
      const cloud = new THREE.Group();
      for (let j = 0; j < 3; j++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(2.5 + Math.random() * 2, 10, 8), cloudMat);
        puff.position.set(j * 3 - 3, Math.random() * 1.5, Math.random() * 2);
        cloud.add(puff);
      }
      cloud.position.set((Math.random() - 0.5) * 120, 16 + Math.random() * 18, 10 - Math.random() * 170);
      this.group.add(cloud);
    }

    // Course boxes
    for (const b of BOXES) {
      const type = b.type || 'solid';
      const mat = new THREE.MeshLambertMaterial({ color: b.color });
      if (type === 'ghost') {
        mat.transparent = true;
        mat.opacity = 0.18;
        mat.depthWrite = false;
      }
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.sx, b.sy, b.sz), mat);
      mesh.position.set(b.x, b.y, b.z);
      mesh.userData.box = b;
      this.group.add(mesh);
      this.boxMeshes.set(b.id, mesh);

      if (type !== 'ghost') {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(mesh.geometry),
          new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18 })
        );
        mesh.add(edges);
      }
      if (type === 'stair') {
        mesh.visible = false;
        mesh.scale.y = 0.01;
      }
    }

    // Moving platforms
    this.movingMeshes = new Map();
    for (const m of MOVING) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(m.sx, m.sy, m.sz),
        new THREE.MeshLambertMaterial({ color: m.color, emissive: 0x123a4a })
      );
      mesh.position.set(m.x, m.y, m.z);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry),
        new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 })
      );
      mesh.add(edges);
      this.group.add(mesh);
      this.movingMeshes.set(m.id, mesh);
    }

    // Sweepers
    this.sweeperMeshes = new Map();
    for (const s of SWEEPERS) {
      const g = new THREE.Group();
      g.position.set(s.x, 0, s.z);
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.25, 0.35, 1, 10),
        new THREE.MeshLambertMaterial({ color: 0x444455 })
      );
      pole.position.y = 0.5;
      g.add(pole);
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(s.length, s.height, s.width),
        new THREE.MeshLambertMaterial({ color: 0xff4040, emissive: 0x550000 })
      );
      bar.position.y = s.y;
      g.add(bar);
      const stripes = new THREE.Mesh(
        new THREE.BoxGeometry(s.length + 0.02, s.height * 0.35, s.width + 0.02),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      stripes.position.y = s.y;
      g.add(stripes);
      this.group.add(g);
      this.sweeperMeshes.set(s.id, g);
    }

    // Pressure plates
    const plateGeo = new THREE.CylinderGeometry(1.0, 1.1, 0.14, 24);
    for (const p of PLATES) {
      const mat = new THREE.MeshLambertMaterial({ color: 0x54f0e0, emissive: 0x1a6a66 });
      const mesh = new THREE.Mesh(plateGeo, mat);
      mesh.position.set(p.x, p.y + 0.07, p.z);
      mesh.userData.baseY = p.y + 0.07;
      this.group.add(mesh);
      this.plateMeshes.set(p.id, mesh);
      const label = makeTextSprite('STAND ON ME', { fontSize: 30, scale: 0.55, bg: 'rgba(0,0,0,0.25)' });
      label.position.set(p.x, p.y + 0.6, p.z);
      this.group.add(label);
      this.plateLabels.set(p.id, label);
    }

    // Sacrifice plate
    this.sacPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.25, 0.16, 24),
      new THREE.MeshLambertMaterial({ color: 0xffb3d9, emissive: 0x6a2a4a })
    );
    this.sacPlate.position.set(SAC_PLATE.x, SAC_PLATE.y + 0.08, SAC_PLATE.z);
    this.group.add(this.sacPlate);
    const sacLabel = makeTextSprite('HOLD ME (hero stuff)', { fontSize: 30, scale: 0.6, bg: 'rgba(0,0,0,0.25)' });
    sacLabel.position.set(SAC_PLATE.x, 0.8, SAC_PLATE.z);
    this.group.add(sacLabel);

    // Cannon
    const cannonBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.15, 1.35, 0.7, 20),
      new THREE.MeshLambertMaterial({ color: 0x333340 })
    );
    cannonBase.position.set(CANNON.load.x, 0.35, CANNON.load.z);
    this.group.add(cannonBase);
    const dir = new THREE.Vector3(
      CANNON.to.x - CANNON.from.x,
      CANNON.to.y - CANNON.from.y + 2.5,
      CANNON.to.z - CANNON.from.z
    ).normalize();
    const barrel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.5, 0.62, 2.6, 18),
      new THREE.MeshLambertMaterial({ color: 0x22222c })
    );
    barrel.position.set(CANNON.from.x, CANNON.from.y + 0.9, CANNON.from.z);
    barrel.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.group.add(barrel);
    const cannonLabel = makeTextSprite('YEET CANNON', { fontSize: 32, scale: 0.65 });
    cannonLabel.position.set(CANNON.load.x, 2.6, CANNON.load.z);
    this.group.add(cannonLabel);

    // Big red button
    this.button = new THREE.Mesh(
      new THREE.CylinderGeometry(0.85, 1.0, 0.3, 24),
      new THREE.MeshLambertMaterial({ color: 0xff3030, emissive: 0x660000 })
    );
    this.button.position.set(CANNON.button.x, 0.15, CANNON.button.z);
    this.group.add(this.button);
    const buttonBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.2, 0.15, 24),
      new THREE.MeshLambertMaterial({ color: 0x552222 })
    );
    buttonBase.position.set(CANNON.button.x, 0.075, CANNON.button.z);
    this.group.add(buttonBase);
    const buttonLabel = makeTextSprite('BIG RED BUTTON (do not press)', { fontSize: 26, scale: 0.6, bg: 'rgba(0,0,0,0.25)' });
    buttonLabel.position.set(CANNON.button.x, 1.0, CANNON.button.z);
    this.group.add(buttonLabel);

    // Sky plate
    this.skyPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(1.4, 1.5, 0.14, 28),
      new THREE.MeshLambertMaterial({ color: 0xfff06a, emissive: 0x6a5a10 })
    );
    this.skyPlate.position.set(CANNON.skyPlate.x, CANNON.skyPlate.y + 0.07, CANNON.skyPlate.z);
    this.group.add(this.skyPlate);

    // Checkpoints
    this.checkpointMeshes = [];
    for (const cp of CHECKPOINTS) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(cp.finish ? 2.1 : 1.5, 0.12, 10, 32),
        new THREE.MeshBasicMaterial({ color: cp.finish ? 0x7CFF6B : 0xfff36b, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(cp.x, cp.y + 0.1, cp.z);
      this.group.add(ring);
      this.checkpointMeshes.push(ring);
      const label = makeTextSprite(cp.finish ? '🏁 THE END?' : `CP${cp.id}: ${cp.name}`, {
        fontSize: 32, scale: 0.7, bg: 'rgba(0,0,0,0.3)',
      });
      label.position.set(cp.x, cp.y + 2.6, cp.z);
      this.group.add(label);
    }

    // Trophy
    const trophy = new THREE.Group();
    const cup = new THREE.Mesh(
      new THREE.CylinderGeometry(0.55, 0.3, 0.9, 20),
      new THREE.MeshLambertMaterial({ color: 0xffd700, emissive: 0x6a5200 })
    );
    cup.position.y = 1.1;
    trophy.add(cup);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.5, 10),
      new THREE.MeshLambertMaterial({ color: 0xffd700 })
    );
    stem.position.y = 0.55;
    trophy.add(stem);
    const star = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.35),
      new THREE.MeshBasicMaterial({ color: 0xfff6a0 })
    );
    star.position.y = 1.9;
    trophy.add(star);
    trophy.position.set(0, 6, -136);
    this.group.add(trophy);
    this.trophy = trophy;
    this.star = star;
  }

  update(t, gates, pressed) {
    // Moving platforms
    for (let i = 0; i < MOVING.length; i++) {
      const m = MOVING[i];
      const st = this.movingState[i];
      const off = Math.sin(t * (Math.PI * 2) / m.period + m.phase) * m.amp;
      const nx = m.x + (m.axis === 'x' ? off : 0);
      const ny = m.y + (m.axis === 'y' ? off : 0);
      const nz = m.z + (m.axis === 'z' ? off : 0);
      st.dx = nx - st.x; st.dy = ny - st.y; st.dz = nz - st.z;
      st.x = nx; st.y = ny; st.z = nz;
      const mesh = this.movingMeshes.get(m.id);
      mesh.position.set(nx, ny, nz);
    }

    // Sweepers
    for (let i = 0; i < SWEEPERS.length; i++) {
      const s = SWEEPERS[i];
      const st = this.sweeperState[i];
      st.angle = t * s.speed + s.phase;
      this.sweeperMeshes.get(s.id).rotation.y = st.angle;
    }

    // Doors slide up
    const targets = {
      plates: gates.platesOpen ? 1 : 0,
      sac: gates.sacOpen ? 1 : 0,
      final: gates.finalOpen ? 1 : 0,
    };
    for (const key of Object.keys(this.doorOpen)) {
      this.doorOpen[key] += (targets[key] - this.doorOpen[key]) * Math.min(1, 0.08);
      const id = key === 'plates' ? 'doorA' : key === 'sac' ? 'doorSac' : 'doorFinal';
      const mesh = this.boxMeshes.get(id);
      const b = mesh.userData.box;
      mesh.position.y = b.y + this.doorOpen[key] * (b.sy + 0.4);
    }

    // Ghost bridge
    this.phaseActive = !!gates.phaseActive;
    for (const id of ['phase0', 'phase1', 'phase2']) {
      const mesh = this.boxMeshes.get(id);
      const target = this.phaseActive ? 0.85 : 0.18;
      mesh.material.opacity += (target - mesh.material.opacity) * 0.15;
      mesh.position.y = mesh.userData.box.y + (this.phaseActive ? 0 : Math.sin(t * 2 + mesh.userData.box.z) * 0.12);
    }

    // Stairs pop into existence
    if (gates.stairs) {
      for (const id of ['stair0', 'stair1', 'stair2', 'stair3', 'stair4']) {
        const mesh = this.boxMeshes.get(id);
        mesh.visible = true;
        mesh.scale.y += (1 - mesh.scale.y) * 0.12;
      }
    }

    // Plates pulse / press
    for (const [id, mesh] of this.plateMeshes) {
      const isPressed = pressed && pressed.has(id);
      const targetY = isPressed ? 0.03 : mesh.userData.baseY;
      mesh.position.y += (targetY - mesh.position.y) * 0.3;
      const s = 1 + Math.sin(t * 3 + mesh.position.x) * 0.04;
      mesh.scale.set(s, 1, s);
    }
    const sacPressed = pressed && pressed.has('sac');
    this.sacPlate.position.y += ((sacPressed ? 0.03 : 0.08) - this.sacPlate.position.y) * 0.3;

    // Lava mood
    this.lava.material.color.setHSL(0.04 + Math.sin(t * 0.7) * 0.015, 1, 0.55);

    // Trophy sparkle
    this.star.rotation.y = t * 2;
    this.star.position.y = 1.9 + Math.sin(t * 2.5) * 0.15;
  }

  setSolo(solo) {
    for (const [id, mesh] of this.plateMeshes) {
      if (id !== 'p0') mesh.visible = !solo;
    }
    for (const [id, label] of this.plateLabels) {
      if (id !== 'p0') label.visible = !solo;
    }
  }

  getColliders(gates) {
    const out = [];
    for (const b of BOXES) {
      const type = b.type || 'solid';
      let solid = false;
      if (type === 'solid') solid = true;
      else if (type === 'door') {
        const key = b.gate === 'sacrifice' ? 'sac' : b.gate;
        solid = this.doorOpen[key] < 0.6;
      } else if (type === 'ghost') {
        solid = this.phaseActive;
      } else if (type === 'stair') {
        solid = !!gates.stairs;
      }
      if (solid) out.push({ x: b.x, y: b.y, z: b.z, sx: b.sx, sy: b.sy, sz: b.sz, id: b.id });
    }
    for (const st of this.movingState) {
      out.push({ x: st.x, y: st.y, z: st.z, sx: st.sx, sy: st.sy, sz: st.sz, id: st.id, movingId: st.id });
    }
    return out;
  }

  sweeperHit(pos, height, radius) {
    for (const st of this.sweeperState) {
      const dx = pos.x - st.x;
      const dz = pos.z - st.z;
      const c = Math.cos(-st.angle);
      const s = Math.sin(-st.angle);
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      if (Math.abs(lx) < st.length / 2 + radius && Math.abs(lz) < st.width / 2 + radius &&
          pos.y < st.y + st.height / 2 + 0.1 && pos.y + height > st.y - st.height / 2) {
        const sign = Math.sign(st.speed) || 1;
        return { hit: true, vx: Math.cos(st.angle) * 9 * sign, vz: -Math.sin(st.angle) * 9 * sign };
      }
    }
    return { hit: false };
  }
}