// Shared obby course definition. Used by the server for trigger logic and by
// the client for rendering + collision. Units are meters. Y is up.

export const PHYS = {
  radius: 0.35,
  height: 1.75,
  walkSpeed: 7,
  sprintSpeed: 9.5,
  jumpVel: 9.2,
  gravity: 25,
  killY: -12,
};

export const PLAYER_COLORS = ['#ff5d5d', '#5db4ff', '#ffd25d', '#7dff6a'];

// B(id, x, topY, z, sizeX, sizeY, sizeZ, extra)
function B(id, x, top, z, sx, sy, sz, extra = {}) {
  return { id, x, y: top - sy / 2, z, sx, sy, sz, top, ...extra };
}

export const BOXES = [
  // Start meadow
  B('start', 0, 0, 6, 12, 1, 12, { color: 0x8fd18b, label: 'Spawn' }),

  // Stage 1: Hoppy Bois
  B('hop1', 0, 0, -4, 4, 1, 4, { color: 0xf6c453 }),
  B('hop2', 3, 0.5, -10, 3.5, 1, 3.5, { color: 0xf6c453 }),
  B('hop3', -1.5, 1, -15, 3.5, 1, 3.5, { color: 0xf6c453 }),
  B('hop4', 0, 0, -21, 5, 1, 5, { color: 0xf6a853, label: 'CP1' }),

  // Stage 2: Buddy Button Bay
  B('gateA', 0, 0, -32, 14, 1, 12, { color: 0x9b8ce0, label: 'Buddy Button Bay' }),
  B('wallA_L', -4.5, 3, -38, 5, 3, 0.6, { color: 0x6b5bb0 }),
  B('wallA_R', 4.5, 3, -38, 5, 3, 0.6, { color: 0x6b5bb0 }),
  B('doorA', 0, 3, -38, 4, 3, 0.6, { color: 0xff5d8f, type: 'door', gate: 'plates' }),
  B('bridgeA', 0, 0, -42, 4, 1, 8, { color: 0xb7a8ec }),

  // Stage 3: Sweeper Street
  B('sweep', 0, 0, -54, 10, 1, 16, { color: 0x63c7c9, label: 'Sweeper Street' }),
  B('phase0', 7.6, 0, -49, 2.6, 0.4, 3.4, { color: 0xc9a0ff, type: 'ghost' }),
  B('phase1', 7.6, 0, -53.4, 2.6, 0.4, 3.4, { color: 0xc9a0ff, type: 'ghost' }),
  B('phase2', 7.6, 0, -57.8, 2.6, 0.4, 3.4, { color: 0xc9a0ff, type: 'ghost' }),

  // Stage 4: The Sacrifice
  B('sac', 0, 0, -70, 12, 1, 10, { color: 0xe08bb0, label: 'The Sacrifice' }),
  B('wallSac_L', -4.5, 3, -75, 5, 3, 0.6, { color: 0xb06ba0 }),
  B('wallSac_R', 4.5, 3, -75, 5, 3, 0.6, { color: 0xb06ba0 }),
  B('doorSac', 0, 3, -75, 4, 3, 0.6, { color: 0xff90b3, type: 'door', gate: 'sacrifice' }),
  B('rescue', 0, 0, -82, 8, 1, 10, { color: 0xe8a0c0, label: 'Gary’s Landing' }),

  // Stage 5: Yeet Cannon
  B('cannon', 0, 0, -95, 12, 1, 12, { color: 0x8ecae6, label: 'Yeet Cannon' }),
  B('high', 0, 4.5, -110, 9, 1, 9, { color: 0xffb703, label: 'Heaven' }),
  B('wallHigh_L', -3.5, 7.5, -114.5, 2, 3, 0.6, { color: 0xcc8f02 }),
  B('wallHigh_R', 3.5, 7.5, -114.5, 2, 3, 0.6, { color: 0xcc8f02 }),
  B('doorFinal', 0, 7.5, -114.5, 5, 3, 0.6, { color: 0xffcf3f, type: 'door', gate: 'final' }),

  // Stairs deployed by the sky plate (hidden until then)
  B('stair0', 3.5, 0.75, -102, 2.5, 0.75, 1.6, { color: 0xffd166, type: 'stair' }),
  B('stair1', 3.5, 1.5, -103.2, 2.5, 1.5, 1.6, { color: 0xffd166, type: 'stair' }),
  B('stair2', 3.5, 2.25, -104.4, 2.5, 2.25, 1.6, { color: 0xffd166, type: 'stair' }),
  B('stair3', 2.8, 3.0, -105.5, 2.5, 3.0, 1.6, { color: 0xffd166, type: 'stair' }),
  B('stair4', 1.8, 3.75, -106.2, 2.5, 3.75, 1.6, { color: 0xffd166, type: 'stair' }),

  // Finish
  B('finish', 0, 6, -134, 11, 1, 10, { color: 0x90e0a0, label: 'The End?' }),
];

export const MOVING = [
  { id: 'mov0', x: 0, y: 5.0, z: -119, sx: 3, sy: 0.6, sz: 3, axis: 'x', amp: 4, period: 4.0, phase: 0, color: 0x70d6ff },
  { id: 'mov1', x: 0, y: 5.5, z: -124, sx: 3, sy: 0.6, sz: 3, axis: 'x', amp: 4, period: 5.0, phase: Math.PI, color: 0x70d6ff },
  { id: 'mov2', x: 0, y: 6.0, z: -129, sx: 3, sy: 0.6, sz: 3, axis: 'x', amp: 3, period: 3.5, phase: 1.5, color: 0x70d6ff },
];

export const SWEEPERS = [
  { id: 'sw0', x: 0, z: -52, y: 0.5, length: 9, width: 0.6, height: 0.5, speed: 1.9, phase: 0 },
  { id: 'sw1', x: 0, z: -58, y: 0.5, length: 9, width: 0.6, height: 0.5, speed: -2.4, phase: 1 },
];

export const CHECKPOINTS = [
  { id: 0, name: 'Spawn', x: 0, y: 0, z: 6 },
  { id: 1, name: 'Buddy Button Bay', x: 0, y: 0, z: -28 },
  { id: 2, name: 'Sweeper Street', x: 0, y: 0, z: -48 },
  { id: 3, name: 'Gary’s Landing', x: 0, y: 0, z: -82 },
  { id: 4, name: 'Yeet Cannon', x: 0, y: 0, z: -91 },
  { id: 5, name: 'The End?', x: 0, y: 6, z: -134, finish: true },
];

export const PLATES = [
  { id: 'p0', x: -4, z: -31, y: 0 },
  { id: 'p1', x: 4, z: -31, y: 0 },
  { id: 'p2', x: -4, z: -35, y: 0 },
  { id: 'p3', x: 4, z: -35, y: 0 },
];

export const SAC_PLATE = { id: 'sac', x: 0, z: -70, y: 0 };
export const RESCUE_ZONE = { minX: -4, maxX: 4, minZ: -86, maxZ: -78, y: 0 };

export const CANNON = {
  load: { x: -3, z: -95, y: 0, r: 1.3 },
  button: { x: 3, z: -95, y: 0, r: 1.2 },
  from: { x: -3, y: 1, z: -95 },
  to: { x: 0, y: 4.5, z: -110 },
  flightTime: 1.35,
  skyPlate: { x: 0, z: -110, y: 4.5, r: 1.6 },
};

export const FINISH_ZONE = { minX: -5.5, maxX: 5.5, minZ: -139, maxZ: -129, y: 6 };

export const STAGE_HINTS = [
  'Jump the gap. You got this.',
  'Stand on the glowing plates together. Sharing is caring.',
  'Jump the sweepers. Or take the ghost bridge, if Grim is feeling generous.',
  'One hero must hold the plate. Everyone else runs. The hero gets rescued. Probably.',
  'One player climbs in the cannon. Another presses the big red button. YEET.',
  'Ride the moving platforms to the finish pad!',
];

export function boxContainsXZ(box, x, z, pad = 0) {
  return Math.abs(x - box.x) <= box.sx / 2 + pad && Math.abs(z - box.z) <= box.sz / 2 + pad;
}

export function boxContains(box, x, y, z) {
  return (
    Math.abs(x - box.x) <= box.sx / 2 &&
    Math.abs(z - box.z) <= box.sz / 2 &&
    y >= box.y - box.sy / 2 && y <= box.y + box.sy / 2
  );
}