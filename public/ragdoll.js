import * as THREE from 'three';
import { PHYS } from '../shared/course.js';

const GRAV = 22;

export class Ragdoll {
  constructor(scene, pos, vel, color, yaw = 0) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.life = 0;

    const f = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const r = new THREE.Vector3(f.z, 0, -f.x);
    const at = (up, side, forward = 0) => new THREE.Vector3(
      pos.x + r.x * side + f.x * forward,
      pos.y + up,
      pos.z + r.z * side + f.z * forward
    );

    const defs = [
      { name: 'head', p: at(1.62, 0, 0.05), r: 0.26 },
      { name: 'chest', p: at(1.2, 0), r: 0.2 },
      { name: 'hips', p: at(0.82, 0), r: 0.2 },
      { name: 'handL', p: at(1.15, 0.5), r: 0.12 },
      { name: 'handR', p: at(1.15, -0.5), r: 0.12 },
      { name: 'footL', p: at(0.12, 0.2), r: 0.13 },
      { name: 'footR', p: at(0.12, -0.2), r: 0.13 },
    ];
    this.points = defs.map((d) => {
      const jitter = new THREE.Vector3((Math.random() - 0.5) * 3, Math.random() * 2.5, (Math.random() - 0.5) * 3);
      const v = new THREE.Vector3(vel.x, Math.max(vel.y, 1.5), vel.z).add(jitter);
      return { ...d, prev: d.p.clone().sub(v.clone().multiplyScalar(1 / 60)) };
    });
    const idx = Object.fromEntries(this.points.map((p, i) => [p.name, i]));
    this.idx = idx;

    const link = (a, b, stiff = 1) => {
      const pa = this.points[idx[a]].p;
      const pb = this.points[idx[b]].p;
      return { a: idx[a], b: idx[b], len: pa.distanceTo(pb), stiff };
    };
    this.constraints = [
      link('head', 'chest'),
      link('chest', 'hips'),
      link('head', 'hips', 0.6),
      link('chest', 'handL'),
      link('chest', 'handR'),
      link('hips', 'footL'),
      link('hips', 'footR'),
      link('handL', 'handR', 0.4),
      link('footL', 'footR', 0.4),
    ];

    const mat = new THREE.MeshLambertMaterial({ color });
    const dark = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.65) });
    this.limbs = [];
    const makeLimb = (a, b, r1, r2, material) => {
      const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, 1, 8), material);
      this.group.add(mesh);
      this.limbs.push({ mesh, a: idx[a], b: idx[b] });
    };
    makeLimb('chest', 'hips', 0.24, 0.28, mat);
    makeLimb('chest', 'handL', 0.08, 0.1, dark);
    makeLimb('chest', 'handR', 0.08, 0.1, dark);
    makeLimb('hips', 'footL', 0.1, 0.13, dark);
    makeLimb('hips', 'footR', 0.1, 0.13, dark);

    this.headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 10), mat);
    this.group.add(this.headMesh);
    // X eyes, because you are dead
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    this.eyes = [];
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 0.02), eyeMat);
      const eye2 = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.03, 0.02), eyeMat);
      eye2.rotation.z = Math.PI / 2;
      eye.add(eye2);
      this.headMesh.add(eye);
      this.eyes.push(eye);
    }
    this.syncMeshes();
  }

  syncMeshes() {
    const up = new THREE.Vector3(0, 1, 0);
    for (const limb of this.limbs) {
      const a = this.points[limb.a].p;
      const b = this.points[limb.b].p;
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const dir = b.clone().sub(a);
      const len = dir.length();
      limb.mesh.position.copy(mid);
      limb.mesh.scale.set(1, len, 1);
      limb.mesh.quaternion.setFromUnitVectors(up, dir.normalize());
    }
    const head = this.points[this.idx.head].p;
    this.headMesh.position.copy(head);
    this.eyes[0].position.set(-0.1, 0.03, 0.24);
    this.eyes[1].position.set(0.1, 0.03, 0.24);
  }

  update(dt, colliders) {
    this.life += dt;
    const steps = 2;
    const sd = dt / steps;
    for (let s = 0; s < steps; s++) {
      for (const pt of this.points) {
        const vx = (pt.p.x - pt.prev.x) * 0.985;
        const vy = (pt.p.y - pt.prev.y) * 0.985;
        const vz = (pt.p.z - pt.prev.z) * 0.985;
        pt.prev.copy(pt.p);
        pt.p.x += vx;
        pt.p.y += vy - GRAV * sd * sd;
        pt.p.z += vz;
      }
      for (let iter = 0; iter < 4; iter++) {
        for (const c of this.constraints) {
          const a = this.points[c.a];
          const b = this.points[c.b];
          const delta = b.p.clone().sub(a.p);
          const dist = delta.length() || 0.0001;
          const diff = ((dist - c.len) / dist) * 0.5 * c.stiff;
          a.p.add(delta.clone().multiplyScalar(diff));
          b.p.sub(delta.clone().multiplyScalar(diff));
        }
        for (const pt of this.points) this.collide(pt, colliders);
      }
    }
    this.syncMeshes();
    return this.life;
  }

  collide(pt, colliders) {
    const r = pt.r;
    for (const b of colliders) {
      const minX = b.x - b.sx / 2 - r, maxX = b.x + b.sx / 2 + r;
      const minY = b.y - b.sy / 2 - r, maxY = b.y + b.sy / 2 + r;
      const minZ = b.z - b.sz / 2 - r, maxZ = b.z + b.sz / 2 + r;
      if (pt.p.x > minX && pt.p.x < maxX && pt.p.y > minY && pt.p.y < maxY && pt.p.z > minZ && pt.p.z < maxZ) {
        const d = [
          { v: Math.abs(pt.p.x - minX), axis: 'x', sign: -1 },
          { v: Math.abs(maxX - pt.p.x), axis: 'x', sign: 1 },
          { v: Math.abs(pt.p.y - minY), axis: 'y', sign: -1 },
          { v: Math.abs(maxY - pt.p.y), axis: 'y', sign: 1 },
          { v: Math.abs(pt.p.z - minZ), axis: 'z', sign: -1 },
          { v: Math.abs(maxZ - pt.p.z), axis: 'z', sign: 1 },
        ].sort((a, b2) => a.v - b2.v)[0];
        if (d.axis === 'x') pt.p.x = d.sign < 0 ? minX : maxX;
        if (d.axis === 'y') pt.p.y = d.sign < 0 ? minY : maxY;
        if (d.axis === 'z') pt.p.z = d.sign < 0 ? minZ : maxZ;
        // friction
        pt.prev.lerp(pt.p, 0.12);
      }
    }
    if (pt.p.y < PHYS.killY - 6) {
      pt.p.y = PHYS.killY - 6;
      pt.prev.y = pt.p.y;
    }
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}

export class Confetti {
  constructor(scene, pos, color = 0xffd25d) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.position.copy(pos);
    scene.add(this.group);
    this.bits = [];
    const colors = [color, 0xff5d5d, 0x5db4ff, 0x7dff6a, 0xff9ff3, 0xffffff];
    for (let i = 0; i < 50; i++) {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.26),
        new THREE.MeshBasicMaterial({ color: colors[i % colors.length], side: THREE.DoubleSide })
      );
      this.group.add(mesh);
      this.bits.push({
        mesh,
        vel: new THREE.Vector3((Math.random() - 0.5) * 7, 3 + Math.random() * 6, (Math.random() - 0.5) * 7),
        spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
        life: 0,
      });
    }
    this.life = 0;
  }

  update(dt) {
    this.life += dt;
    for (const b of this.bits) {
      b.life += dt;
      b.vel.y -= 9.5 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.rotation.x += b.spin.x * dt;
      b.mesh.rotation.y += b.spin.y * dt;
      b.mesh.rotation.z += b.spin.z * dt;
    }
    return this.life;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}