// Map definitions and deterministic course generation.
// All positions are plain data so the host and every guest build the same course.

export const MAPS = [
  {
    id: 'candy', name: 'Candy Cloud Circuit', shape: 'box', decor: 'lollipop',
    sky: 0x87ceeb, fog: 0x87ceeb, lava: 0xff6a1f,
    platform: [0x8fd18b, 0xf6c453, 0x9b8ce0, 0xff9fc4], accent: 0xff5d8f,
    width: 9, gap: 2.2, length: 16, trapPool: ['spinner', 'lowBar', 'gate', 'spikes', 'ice', 'boost', 'hammer'],
  },
  {
    id: 'lava', name: 'Lava Lollipop Ridge', shape: 'hex', decor: 'candy',
    sky: 0xffb37b, fog: 0xffb37b, lava: 0xff3d00,
    platform: [0xffb703, 0xff8c42, 0xe08bb0, 0xffd166], accent: 0xff3030,
    width: 8, gap: 2.6, length: 17, trapPool: ['spinner', 'fallingFloor', 'crusher', 'lowBar', 'gate', 'pusher', 'boost'],
  },
  {
    id: 'workshop', name: 'Windup Toy Workshop', shape: 'box', decor: 'gear',
    sky: 0x9bd7e5, fog: 0x9bd7e5, lava: 0xff7020,
    platform: [0x63c7c9, 0x8ecae6, 0xffcf3f, 0xb7a8ec], accent: 0x444455,
    width: 9, gap: 2.4, length: 17, trapPool: ['spinner', 'hammer', 'crusher', 'conveyor', 'gate', 'ceiling', 'lowBar'],
  },
  {
    id: 'frost', name: 'Frosty Fizz Peaks', shape: 'cylinder', decor: 'snow',
    sky: 0xc8ecff, fog: 0xc8ecff, lava: 0xff8a4c,
    platform: [0xbde0fe, 0x90dbf4, 0xc9a0ff, 0xe8fbff], accent: 0x6a8dff,
    width: 8, gap: 2.5, length: 18, trapPool: ['ice', 'ice', 'lowBar', 'boost', 'gate', 'conveyor', 'spikes'],
  },
  {
    id: 'crayon', name: 'Crayon Canyon', shape: 'box', decor: 'crayon',
    sky: 0xffd6e8, fog: 0xffd6e8, lava: 0xff5a1f,
    platform: [0xff5d8f, 0xffd25d, 0x70d6ff, 0x90e0a0], accent: 0x9b5de5,
    width: 10, gap: 2.0, length: 16, trapPool: ['spinner', 'lowBar', 'gate', 'spikes', 'pusher', 'fallingFloor', 'boost'],
  },
];

export function mapById(id) {
  return MAPS.find((m) => m.id === id) || MAPS[0];
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length)];
}

// Course is always a chain of reachable platforms. Randomness only chooses
// which fair, telegraphed trap occupies fixed slots with enough run-up.
export function generateCourse(mapId, seed) {
  const map = mapById(mapId);
  const rand = mulberry32(seed);
  const platforms = [];
  const ramps = [];
  const tunnels = [];
  const slots = [];
  const decorations = [];
  const clouds = [];

  platforms.push({ x: 0, y: 0, z: 4, w: 12, d: 12, shape: 'box', color: map.platform[0], start: true });

  let z = -2; // back edge of the start platform
  let y = 0;
  const count = map.length;
  for (let i = 0; i < count; i++) {
    const depth = 6 + rand() * 2;
    const gap = 1.0 + rand() * map.gap;
    z = z - gap - depth / 2;
    const w = map.width + (rand() * 3 - 1.5);
    const color = map.platform[i % map.platform.length];
    const kind = i === 5 || i === 11 ? 'ramp' : i === 8 || i === 13 ? 'tunnel' : i === 9 || i === 14 ? 'moving' : 'ground';
    const p = { x: 0, y, z, w, d: depth, shape: map.shape, color, index: i, kind };
    platforms.push(p);

    if (kind === 'ramp') {
      const ramp = { x: 0, y: y + 1.1, z: z + depth / 2, w: w - 1, length: depth + 2.5, lowY: y, highY: y + 1.1, dir: -1 };
      ramps.push(ramp);
      p.ramp = true;
      slots.push({ id: `t${i}`, kind: 'ramp', x: 0, y, z, w: w - 1, d: depth, types: ['boost', 'slipperyRamp'] });
    } else if (kind === 'tunnel') {
      tunnels.push({ x: 0, y, z, w: w - 1, d: depth, h: 1.0 });
      p.tunnel = true;
      slots.push({ id: `t${i}`, kind: 'tunnel', x: 0, y, z, w: w - 1, d: depth, types: ['ceiling', 'tunnelCrusher', 'gate'] });
    } else if (kind === 'moving') {
      p.moving = true;
      p.baseX = 0;
      p.axis = 'x';
      p.amp = 2.2 + rand() * 1.2;
      p.period = 4 + rand() * 2;
      p.phase = rand() * Math.PI * 2;
      slots.push({ id: `t${i}`, kind: 'moving', x: 0, y, z, w: w - 1, d: depth, types: ['conveyor'] });
    } else if (i > 0 && i % 2 === 0) {
      const pool = map.trapPool.filter((t) => !['ice', 'boost'].includes(t) || i > 2);
      slots.push({ id: `t${i}`, kind: 'ground', x: 0, y, z, w: w - 1, d: Math.min(5, depth - 1), types: pool });
    }

    if (i % 3 === 1) y = Math.min(1, y + 0.5);
    if (i % 3 === 2) y = Math.max(0, y - 0.5);
    z -= depth / 2;
  }

  const finishZ = z - 9;
  const finish = { x: 0, y, z: finishZ, w: 12, d: 12, shape: 'box', color: 0x90e0a0, finish: true };
  platforms.push(finish);

  // Decorations sit outside the playable line and never affect collision.
  for (let i = 0; i < count + 4; i++) {
    const side = i % 2 ? 1 : -1;
    decorations.push({
      kind: map.decor,
      x: side * (10 + rand() * 9),
      y: -1 + rand() * 7,
      z: 2 - i * 9 + rand() * 4,
      s: 0.7 + rand() * 1.1,
      rot: rand() * Math.PI * 2,
      color: map.platform[i % map.platform.length],
    });
  }
  for (let i = 0; i < 18; i++) {
    clouds.push({ x: (rand() * 2 - 1) * 38, y: 10 + rand() * 18, z: 10 - rand() * (count * 10 + 30), s: 1 + rand() * 2.4 });
  }

  const trapLayout = slots.map((slot) => {
    const type = pick(rand, slot.types);
    return { ...slot, type, seed: Math.floor(rand() * 1e9) };
  });

  return {
    map, seed, platforms, ramps, tunnels, slots: trapLayout, decorations, clouds,
    start: { x: 0, y: 0.05, z: 6 },
    finish: { x: 0, y: y + 0.05, z: finishZ },
    finishY: y,
    length: Math.abs(finishZ),
  };
}
