import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createLoftGeometry } from './geometry.js';

// Procedural, proportionally accurate traffic vehicles. Every model is built
// from lofted body shells, framed greenhouses (roof + pillars + inset glass),
// wheels with arches, grilles, bumpers, lights, mirrors and a baked interior.
// Parts are merged per material bucket so each vehicle costs only a handful
// of draw calls. Units are metres; vehicles face -Z with the origin on the
// road under the centre of the vehicle.

function withUV(geometry) {
  if (!geometry.attributes.uv) {
    geometry.setAttribute('uv', new THREE.BufferAttribute(
      new Float32Array(geometry.attributes.position.count * 2), 2
    ));
  }
  return geometry;
}

function xf(geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  geometry.applyMatrix4(matrix);
  return geometry;
}

function mergeList(list) {
  if (!list.length) return new THREE.BufferGeometry();
  const merged = mergeGeometries(list, false);
  for (const g of list) g.dispose();
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

class Kit {
  constructor() {
    this.buckets = {
      paint: [], glass: [], trim: [], chrome: [], dark: [], interior: [],
      headlight: [], taillight: [], indLeft: [], indRight: [],
    };
  }

  _add(bucket, geometry) {
    this.buckets[bucket].push(withUV(geometry));
  }

  box(bucket, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
    this._add(bucket, xf(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz));
  }

  cyl(bucket, rTop, rBot, len, x, y, z, rx = 0, ry = 0, rz = 0, segments = 12) {
    this._add(bucket, xf(new THREE.CylinderGeometry(rTop, rBot, len, segments), x, y, z, rx, ry, rz));
  }

  /** Cylinder connecting two points (used for pillars, mirror arms, stacks). */
  strut(bucket, a, b, radius, segments = 8) {
    const start = new THREE.Vector3(...a);
    const end = new THREE.Vector3(...b);
    const dir = end.clone().sub(start);
    const length = dir.length();
    const geometry = new THREE.CylinderGeometry(radius, radius, length, segments);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    geometry.applyMatrix4(new THREE.Matrix4().compose(
      start.add(end).multiplyScalar(0.5), quaternion, new THREE.Vector3(1, 1, 1)
    ));
    this._add(bucket, geometry);
  }

  sphere(bucket, radius, x, y, z, sx = 1, sy = 1, sz = 1, segments = 12) {
    this._add(bucket, xf(
      new THREE.SphereGeometry(radius, segments, Math.max(6, Math.round(segments * 0.7))),
      x, y, z, 0, 0, 0, sx, sy, sz
    ));
  }

  loft(bucket, sections) {
    this._add(bucket, createLoftGeometry(sections));
  }

  /** Dark wheel-well disc sitting just outside the body panel behind a wheel. */
  arch(x, y, z, radius, side = 1) {
    const disc = new THREE.CylinderGeometry(radius, radius, 0.018, 18);
    disc.rotateZ(Math.PI / 2);
    this._add('dark', xf(disc, x + side * 0.004, y, z));
  }

  build() {
    const result = {};
    for (const key of Object.keys(this.buckets)) {
      result[key] = mergeList(this.buckets[key]);
    }
    return result;
  }
}

function seat(kit, x, z, cushionY, width = 0.44) {
  // Cushion + tilted backrest + headrest, baked into the interior bucket.
  kit.box('interior', width, 0.12, 0.46, x, cushionY - 0.05, z);
  kit.box('interior', width, 0.56, 0.11, x, cushionY + 0.24, z + 0.25, -0.16, 0, 0);
  kit.box('interior', width * 0.52, 0.15, 0.09, x, cushionY + 0.57, z + 0.31, -0.16, 0, 0);
}

function steeringAssembly(kit, x, cushionY, dashZ) {
  // Dashboard slab and steering wheel for the driver position.
  kit.box('interior', 1.36, 0.13, 0.34, 0, cushionY + 0.34, dashZ);
  const wheel = new THREE.TorusGeometry(0.16, 0.022, 7, 16);
  wheel.applyMatrix4(new THREE.Matrix4().makeRotationX(-0.42));
  kit._add('interior', xf(wheel, x, cushionY + 0.3, dashZ + 0.14));
  kit.box('interior', 0.05, 0.22, 0.05, x, cushionY + 0.3, dashZ + 0.06);
}

// ---------------------------------------------------------------------------
// Passenger car (compact sedan / hatchback-like three-box, 4.56 m)
// ---------------------------------------------------------------------------
function buildCar() {
  const kit = new Kit();
  const hw = 0.91;
  const hl = 2.28;
  const R = 0.33;
  const frontZ = -1.38;
  const rearZ = 1.38;
  const track = hw + 0.045;

  // Lower body with shoulder line and raised hood/trunk contours.
  kit.loft('paint', [
    { z: -hl, halfWidth: 0.70, bottom: 0.36, top: 0.62 },
    { z: -2.14, halfWidth: 0.86, bottom: 0.25, top: 0.76 },
    { z: -1.72, halfWidth: 0.91, bottom: 0.22, top: 0.85 },
    { z: -1.02, halfWidth: 0.91, bottom: 0.22, top: 0.93 },
    { z: 0.12, halfWidth: 0.91, bottom: 0.22, top: 0.95 },
    { z: 1.32, halfWidth: 0.91, bottom: 0.23, top: 0.96 },
    { z: 2.02, halfWidth: 0.88, bottom: 0.29, top: 0.92 },
    { z: hl, halfWidth: 0.73, bottom: 0.38, top: 0.82 },
  ]);
  // Greenhouse glass volume.
  kit.loft('glass', [
    { z: -0.98, halfWidth: 0.67, bottom: 0.93, top: 0.97 },
    { z: -0.32, halfWidth: 0.70, bottom: 0.93, top: 1.40 },
    { z: 0.55, halfWidth: 0.71, bottom: 0.93, top: 1.43 },
    { z: 1.14, halfWidth: 0.70, bottom: 0.93, top: 1.36 },
    { z: 1.74, halfWidth: 0.64, bottom: 0.93, top: 0.99 },
  ]);
  // Painted roof and roof rails over the glasshouse.
  kit.box('paint', 1.32, 0.06, 1.55, 0, 1.425, 0.40);
  for (const s of [-1, 1]) kit.box('paint', 0.085, 0.075, 1.56, s * 0.605, 1.385, 0.40);
  // Pillars: A (raked), B (vertical), C (raked).
  for (const s of [-1, 1]) {
    kit.box('paint', 0.075, 0.84, 0.10, s * 0.638, 1.17, -0.64, 0.92, 0, 0);
    kit.box('paint', 0.075, 0.52, 0.11, s * 0.672, 1.185, 0.24);
    kit.box('paint', 0.08, 0.82, 0.11, s * 0.648, 1.15, 1.42, -0.92, 0, 0);
    // Mirror housings, glass faces, door handles and belt-line trim.
    kit.box('paint', 0.20, 0.10, 0.11, s * (hw + 0.07), 1.00, -0.74);
    kit.box('chrome', 0.15, 0.075, 0.02, s * (hw + 0.10), 1.00, -0.68);
    kit.box('chrome', 0.025, 0.032, 0.16, s * (hw + 0.008), 0.865, -0.20);
    kit.box('chrome', 0.025, 0.032, 0.16, s * (hw + 0.008), 0.875, 0.72);
    kit.box('chrome', 0.018, 0.028, 1.36, s * 0.665, 0.952, 0.42);
    kit.box('chrome', 0.018, 0.028, 0.80, s * 0.678, 0.952, -0.62);
    // Side skirts, wheel arches, sill trim.
    kit.box('trim', 0.045, 0.11, 2.06, s * 0.895, 0.25, 0.0);
    kit.arch(s * hw, R + 0.01, frontZ, R + 0.085, s);
    kit.arch(s * hw, R + 0.01, rearZ, R + 0.085, s);
    // Head and tail lamps, indicators.
    kit.box('headlight', 0.42, 0.14, 0.07, s * 0.56, 0.675, -2.245, 0, s * 0.16, 0);
    kit.box('taillight', 0.44, 0.13, 0.07, s * 0.56, 0.79, 2.255, 0, -s * 0.13, 0);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.15, 0.09, 0.07, s * 0.79, 0.70, -2.12, 0, s * 0.3, 0);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.15, 0.09, 0.07, s * 0.80, 0.79, 2.14, 0, -s * 0.25, 0);
  }
  // Front fascia: grille, lower intake, splitter, plate.
  kit.box('dark', 0.98, 0.15, 0.07, 0, 0.665, -2.27);
  kit.box('chrome', 1.0, 0.028, 0.035, 0, 0.715, -2.305);
  kit.box('chrome', 1.0, 0.028, 0.035, 0, 0.625, -2.305);
  kit.box('trim', 1.32, 0.17, 0.10, 0, 0.35, -2.265);
  kit.box('trim', 0.86, 0.06, 0.14, 0, 0.245, -2.22);
  kit.box('chrome', 0.40, 0.11, 0.03, 0, 0.45, -2.325);
  // Rear fascia: valance, reflectors, plate, exhaust.
  kit.box('trim', 1.38, 0.16, 0.10, 0, 0.38, 2.265);
  kit.box('chrome', 0.40, 0.11, 0.03, 0, 0.56, 2.31);
  kit.box('trim', 0.30, 0.05, 0.10, 0.48, 0.27, 2.285);
  kit.cyl('chrome', 0.042, 0.042, 0.12, 0.48, 0.27, 2.33, Math.PI / 2, 0, 0, 10);
  for (const s of [-1, 1]) kit.box('taillight', 0.20, 0.045, 0.03, s * 0.52, 0.44, 2.31);
  // Wipers, aerial.
  kit.box('dark', 0.52, 0.022, 0.03, -0.18, 0.955, -0.965, 0.34, 0, 0.08);
  kit.strut('dark', [0.42, 1.45, 1.0], [0.42, 1.86, 1.12], 0.008, 6);
  // Interior.
  seat(kit, -0.40, -0.22, 0.64);
  seat(kit, 0.40, -0.22, 0.64);
  kit.box('interior', 1.28, 0.12, 0.44, 0, 0.59, 0.86);
  seat(kit, -0.40, 0.94, 0.64, 0.42);
  seat(kit, 0.40, 0.94, 0.64, 0.42);
  steeringAssembly(kit, -0.40, 0.64, -0.72);

  return {
    geometry: kit.build(),
    halfWidth: hw, halfLength: hl, wheelRadius: R,
    frontZ, rearZ, track, wheelWidthScale: 0.86,
    wheelArchY: R,
    occupantY: 0.64,
    seats: [
      { x: -0.40, z: -0.22 }, { x: 0.40, z: -0.22 },
      { x: -0.40, z: 0.94 }, { x: 0.40, z: 0.94 },
    ],
    weights: { car: 46 },
  };
}

// ---------------------------------------------------------------------------
// SUV / crossover (4.90 m, taller greenhouse, cladding, roof rails)
// ---------------------------------------------------------------------------
function buildSUV() {
  const kit = new Kit();
  const hw = 0.96;
  const hl = 2.45;
  const R = 0.38;
  const frontZ = -1.48;
  const rearZ = 1.42;
  const track = hw + 0.045;

  kit.loft('paint', [
    { z: -hl, halfWidth: 0.76, bottom: 0.46, top: 0.84 },
    { z: -2.30, halfWidth: 0.91, bottom: 0.36, top: 0.98 },
    { z: -1.86, halfWidth: 0.96, bottom: 0.32, top: 1.06 },
    { z: -1.06, halfWidth: 0.96, bottom: 0.32, top: 1.10 },
    { z: 0.10, halfWidth: 0.96, bottom: 0.32, top: 1.12 },
    { z: 1.36, halfWidth: 0.96, bottom: 0.33, top: 1.13 },
    { z: 2.20, halfWidth: 0.93, bottom: 0.40, top: 1.10 },
    { z: hl, halfWidth: 0.80, bottom: 0.50, top: 1.00 },
  ]);
  // Dark lower cladding wrapping the sills and bumpers.
  kit.loft('trim', [
    { z: -hl - 0.01, halfWidth: 0.77, bottom: 0.36, top: 0.58 },
    { z: -2.28, halfWidth: 0.925, bottom: 0.30, top: 0.60 },
    { z: -1.80, halfWidth: 0.975, bottom: 0.28, top: 0.58 },
    { z: 0.0, halfWidth: 0.975, bottom: 0.28, top: 0.56 },
    { z: 1.90, halfWidth: 0.975, bottom: 0.28, top: 0.58 },
    { z: hl + 0.01, halfWidth: 0.81, bottom: 0.40, top: 0.62 },
  ]);
  kit.loft('glass', [
    { z: -1.08, halfWidth: 0.74, bottom: 1.10, top: 1.15 },
    { z: -0.42, halfWidth: 0.76, bottom: 1.10, top: 1.68 },
    { z: 0.80, halfWidth: 0.77, bottom: 1.10, top: 1.73 },
    { z: 1.84, halfWidth: 0.75, bottom: 1.10, top: 1.72 },
    { z: 2.34, halfWidth: 0.70, bottom: 1.10, top: 1.16 },
  ]);
  // Roof, roof rails and spoiler.
  kit.box('paint', 1.46, 0.065, 2.34, 0, 1.715, 0.70);
  for (const s of [-1, 1]) {
    kit.box('trim', 0.055, 0.07, 2.0, s * 0.60, 1.79, 0.66);
    kit.box('trim', 0.05, 0.09, 0.09, s * 0.60, 1.745, -0.20);
    kit.box('trim', 0.05, 0.09, 0.09, s * 0.60, 1.745, 1.56);
    kit.box('paint', 0.085, 1.18, 0.11, s * 0.70, 1.41, -0.76, 0.80, 0, 0);
    kit.box('paint', 0.085, 0.66, 0.12, s * 0.74, 1.42, 0.34);
    kit.box('paint', 0.085, 0.66, 0.12, s * 0.74, 1.42, 1.62);
    kit.box('trim', 0.075, 0.64, 0.13, s * 0.755, 1.42, 1.02);
    // Mirrors, handles, belt trim.
    kit.box('paint', 0.22, 0.12, 0.12, s * (hw + 0.08), 1.21, -0.86);
    kit.box('chrome', 0.16, 0.085, 0.02, s * (hw + 0.11), 1.21, -0.79);
    kit.box('chrome', 0.025, 0.035, 0.17, s * (hw + 0.008), 1.04, -0.24);
    kit.box('chrome', 0.025, 0.035, 0.17, s * (hw + 0.008), 1.05, 0.82);
    kit.box('chrome', 0.02, 0.03, 1.46, s * 0.725, 1.125, 0.5);
    // Wheel arches + sill.
    kit.arch(s * hw, R + 0.01, frontZ, R + 0.10, s);
    kit.arch(s * hw, R + 0.01, rearZ, R + 0.10, s);
    kit.box('trim', 0.06, 0.12, 2.30, s * 0.955, 0.34, 0.0);
    // Lamps.
    kit.box('headlight', 0.46, 0.17, 0.08, s * 0.58, 0.87, -2.40, 0, s * 0.14, 0);
    kit.box('taillight', 0.38, 0.22, 0.08, s * 0.68, 1.02, 2.43, 0, -s * 0.12, 0);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.16, 0.10, 0.07, s * 0.82, 0.82, -2.30, 0, s * 0.28, 0);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.14, 0.14, 0.06, s * 0.68, 1.06, 2.445, 0, -s * 0.16, 0);
  }
  // Skid plates, roof spoiler and aerial.
  kit.box('chrome', 0.72, 0.05, 0.10, 0, 0.36, -2.46);
  kit.box('chrome', 0.72, 0.05, 0.10, 0, 0.42, 2.46);
  kit.box('paint', 1.5, 0.05, 0.26, 0, 1.735, 1.98, 0.1, 0, 0);
  kit.strut('dark', [-0.40, 1.74, 1.82], [-0.40, 2.12, 1.90], 0.008, 6);
  // Grille stack and lower intake.
  kit.box('dark', 0.90, 0.24, 0.07, 0, 0.86, -2.47);
  kit.box('chrome', 0.92, 0.03, 0.04, 0, 0.94, -2.505);
  kit.box('chrome', 0.92, 0.03, 0.04, 0, 0.86, -2.505);
  kit.box('chrome', 0.92, 0.03, 0.04, 0, 0.78, -2.505);
  kit.box('trim', 1.20, 0.20, 0.10, 0, 0.49, -2.46);
  kit.box('chrome', 0.40, 0.11, 0.03, 0, 0.55, -2.52);
  // Rear: plate, bumper, exhaust, mud flaps.
  kit.box('chrome', 0.40, 0.11, 0.03, 0, 0.72, 2.47);
  kit.box('trim', 1.32, 0.17, 0.10, 0, 0.46, 2.46);
  kit.cyl('chrome', 0.045, 0.045, 0.13, 0.55, 0.39, 2.49, Math.PI / 2, 0, 0, 10);
  kit.box('dark', 0.04, 0.24, 0.22, 0.78, 0.41, 2.36);
  // Interior: 2 + 2 + 2 seating.
  seat(kit, -0.42, -0.28, 0.80);
  seat(kit, 0.42, -0.28, 0.80);
  kit.box('interior', 1.40, 0.13, 0.38, 0, 1.14, -0.82);
  seat(kit, -0.42, 0.86, 0.82);
  seat(kit, 0.42, 0.86, 0.82);
  kit.box('interior', 1.30, 0.12, 0.42, 0, 0.78, 1.74);
  seat(kit, -0.38, 1.82, 0.84, 0.42);
  seat(kit, 0.38, 1.82, 0.84, 0.42);
  steeringAssembly(kit, -0.42, 0.80, -0.80);

  return {
    geometry: kit.build(),
    halfWidth: hw, halfLength: hl, wheelRadius: R,
    frontZ, rearZ, track, wheelWidthScale: 0.88,
    wheelArchY: R,
    occupantY: 0.80,
    seats: [
      { x: -0.42, z: -0.28 }, { x: 0.42, z: -0.28 },
      { x: -0.42, z: 0.86 }, { x: 0.42, z: 0.86 },
      { x: -0.38, z: 1.84 }, { x: 0.38, z: 1.84 },
    ],
    weights: { suv: 26 },
  };
}

// ---------------------------------------------------------------------------
// City bus (8.0 m midibus, flat front, glazed band, roof HVAC, 3.05 m tall)
// ---------------------------------------------------------------------------
function buildBus() {
  const kit = new Kit();
  const hw = 1.25;
  const hl = 4.0;
  const R = 0.495;
  const frontZ = -2.48;
  const rearZ = 2.30;
  const track = hw + 0.02;

  // Main body shell.
  kit.loft('paint', [
    { z: -hl, halfWidth: 1.17, bottom: 0.42, top: 2.86 },
    { z: -3.84, halfWidth: 1.25, bottom: 0.38, top: 3.02 },
    { z: -2.0, halfWidth: 1.25, bottom: 0.36, top: 3.06 },
    { z: 1.8, halfWidth: 1.25, bottom: 0.36, top: 3.06 },
    { z: 3.84, halfWidth: 1.25, bottom: 0.40, top: 3.02 },
    { z: hl, halfWidth: 1.16, bottom: 0.46, top: 2.84 },
  ]);
  // Roof cap and air-conditioning pod.
  kit.box('paint', 2.30, 0.10, 7.0, 0, 3.06, 0.0);
  kit.box('trim', 1.65, 0.26, 2.6, 0, 3.22, 0.9);
  kit.box('dark', 1.25, 0.06, 2.2, 0, 3.36, 0.9);
  for (let i = 0; i < 4; i++) {
    kit.box('trim', 1.2, 0.06, 0.08, 0, 3.30, 0.15 + i * 0.5);
  }

  // Glazed side band: six large tinted windows per side in a dark frame.
  kit.box('trim', 2 * hw - 0.20, 1.16, 6.9, 0, 2.12, 0.0);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      kit.box('glass', 0.035, 0.98, 0.96, s * (hw + 0.005), 2.14, -2.72 + i * 1.09);
    }
    // Lower skirt accent stripe.
    kit.box('trim', 0.035, 0.20, 7.3, s * (hw + 0.004), 0.98, 0.0);
    // Wheel-well discs and mud flaps.
    kit.arch(s * hw, R + 0.01, frontZ, R + 0.11, s);
    kit.arch(s * hw, R + 0.01, rearZ, R + 0.11, s);
    kit.box('dark', 0.04, 0.36, 0.24, s * 0.92, 0.48, rearZ + 0.86);
    // Mirrors on forward arms.
    kit.strut('dark', [s * (hw - 0.02), 2.22, -3.72], [s * (hw + 0.30), 2.18, -3.98], 0.035, 8);
    kit.box('dark', 0.16, 0.34, 0.10, s * (hw + 0.33), 2.05, -3.99);
    kit.box('chrome', 0.12, 0.26, 0.02, s * (hw + 0.33), 2.05, -3.935);
    // Lamps.
    kit.box('headlight', 0.34, 0.17, 0.07, s * 0.80, 0.86, -3.985, 0, 0, 0);
    kit.box('taillight', 0.24, 0.34, 0.07, s * 0.88, 1.10, 3.985);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.15, 0.13, 0.06, s * 0.80, 1.03, -3.99);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.15, 0.13, 0.06, s * 0.88, 1.34, 3.99);
    // Side marker repeaters.
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.03, 0.09, 0.16, s * (hw + 0.02), 1.0, -3.5);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.03, 0.09, 0.16, s * (hw + 0.02), 1.0, 3.5);
  }
  // Destination board above the windscreen.
  kit.box('dark', 1.86, 0.34, 0.08, 0, 2.72, -3.975);
  kit.box('headlight', 1.56, 0.18, 0.02, 0, 2.72, -4.02);
  // Large panoramic windscreen, wipers.
  kit.box('glass', 2.10, 1.24, 0.05, 0, 1.92, -3.99, -0.06, 0, 0);
  kit.box('dark', 2.06, 0.045, 0.045, 0, 1.32, -3.985);
  for (const s of [-1, 1]) kit.box('dark', 0.62, 0.025, 0.03, s * 0.42, 1.42, -4.0, 0, 0, s * 0.35);
  // Rear window and engine grille.
  kit.box('glass', 1.92, 0.86, 0.05, 0, 2.16, 3.995);
  kit.box('dark', 1.60, 0.42, 0.06, 0, 1.02, 4.0);
  for (let i = 0; i < 5; i++) kit.box('trim', 1.50, 0.035, 0.03, 0, 0.86 + i * 0.08, 4.04);
  for (const s of [-1, 1]) kit.box('taillight', 0.10, 0.05, 0.03, s * 0.86, 0.66, 4.03);
  // Bumpers, plates, front grille.
  kit.box('trim', 2.40, 0.30, 0.14, 0, 0.52, -3.97);
  kit.box('trim', 2.40, 0.30, 0.14, 0, 0.56, 3.97);
  kit.box('dark', 1.24, 0.20, 0.05, 0, 0.86, -3.99);
  kit.box('chrome', 0.44, 0.12, 0.03, 0, 0.50, -4.055);
  kit.box('chrome', 0.44, 0.12, 0.03, 0, 0.62, 4.055);
  // Passenger doors on the left (kerb) side: front and centre, with dark glass.
  for (const dz of [-3.05, 0.42]) {
    kit.box('trim', 0.035, 2.08, 1.12, -hw - 0.012, 1.42, dz);
    kit.box('glass', 0.03, 1.22, 0.86, -hw - 0.03, 1.86, dz);
    kit.box('chrome', 0.03, 0.03, 0.16, -hw - 0.045, 1.42, dz - 0.36);
  }
  // Steps below the doors.
  kit.box('trim', 0.22, 0.09, 1.1, -hw + 0.06, 0.34, -3.05);
  kit.box('trim', 0.22, 0.09, 1.1, -hw + 0.06, 0.34, 0.42);

  // Interior: floor, stanchions, seats, dashboard, driver seat.
  kit.box('interior', 2.28, 0.08, 7.4, 0, 0.46, 0.0);
  kit.box('interior', 1.28, 0.14, 0.42, 0, 1.22, -3.46);
  steeringAssembly(kit, -0.46, 1.02, -3.56);
  seat(kit, -0.46, -3.06, 1.02, 0.48);
  // Yellow grab poles along the aisle.
  for (const z of [-1.9, -0.75, 0.9, 2.05]) {
    kit.cyl('chrome', 0.025, 0.025, 2.3, -0.10, 1.68, z, 0, 0, 0, 8);
  }
  // Bench seats down the right side and rear rows (visible through the glass).
  for (let i = 0; i < 5; i++) {
    const z = -2.2 + i * 1.18;
    kit.box('interior', 0.78, 0.12, 0.46, 0.5, 0.98, z);
    kit.box('interior', 0.78, 0.52, 0.11, 0.5, 1.24, z + 0.24, -0.12, 0, 0);
  }
  for (let i = 0; i < 4; i++) {
    const z = -2.3 + i * 1.05;
    kit.box('interior', 0.78, 0.12, 0.46, -0.52, 0.98, z);
    kit.box('interior', 0.78, 0.52, 0.11, -0.52, 1.24, z + 0.24, -0.12, 0, 0);
  }

  return {
    geometry: kit.build(),
    halfWidth: hw, halfLength: hl, wheelRadius: R,
    frontZ, rearZ, track, wheelWidthScale: 0.9,
    wheelArchY: R,
    occupantY: 1.02,
    seats: [
      { x: -0.46, z: -3.06 }, { x: 0.44, z: -2.05 }, { x: -0.5, z: -1.45 },
      { x: 0.44, z: -0.86 }, { x: -0.5, z: -0.28 }, { x: 0.44, z: 0.32 },
      { x: -0.5, z: 0.9 },
    ],
    weights: { bus: 12 },
  };
}

// ---------------------------------------------------------------------------
// Medium box truck (7.6 m, cab-over with tall cargo box, 3.45 m tall)
// ---------------------------------------------------------------------------
function buildTruck() {
  const kit = new Kit();
  const hw = 1.2;
  const hl = 3.8;
  const R = 0.50;
  const frontZ = -2.86;
  const rearZ = 2.46;
  const track = hw - 0.06;

  // Chassis rails and underbody.
  kit.box('dark', 1.9, 0.24, 7.0, 0, 0.82, 0.1);
  // Cab (front, z -3.8..-1.72), slightly narrower than the cargo box.
  const cabHw = 1.10;
  kit.loft('paint', [
    { z: -hl, halfWidth: 0.98, bottom: 0.62, top: 1.26 },
    { z: -3.66, halfWidth: cabHw, bottom: 0.56, top: 2.28 },
    { z: -3.0, halfWidth: cabHw, bottom: 0.54, top: 2.54 },
    { z: -1.74, halfWidth: cabHw, bottom: 0.54, top: 2.54 },
  ]);
  // Roof air deflector.
  kit.loft('paint', [
    { z: -3.20, halfWidth: 1.02, bottom: 2.50, top: 2.62 },
    { z: -2.20, halfWidth: 1.02, bottom: 2.56, top: 3.02 },
    { z: -1.66, halfWidth: 1.02, bottom: 2.56, top: 3.26 },
  ]);
  // Windscreen, side windows, doors, steps.
  kit.box('glass', 2.02, 0.86, 0.05, 0, 1.92, -3.705, -0.10, 0, 0);
  kit.box('trim', 2.04, 0.055, 0.07, 0, 1.42, -3.69);
  for (const s of [-1, 1]) {
    kit.box('glass', 0.04, 0.72, 0.92, s * (cabHw + 0.004), 1.92, -2.62);
    kit.box('trim', 0.035, 0.035, 1.0, s * (cabHw + 0.016), 1.22, -2.62);
    kit.box('chrome', 0.035, 0.04, 0.16, s * (cabHw + 0.02), 1.52, -2.86);
    kit.box('trim', 0.18, 0.07, 0.62, s * (cabHw - 0.02), 0.55, -2.46);
    kit.box('dark', 0.05, 0.34, 0.2, s * 0.94, 0.48, -2.2, 0, 0, 0);
    // Mirrors on arms.
    kit.strut('dark', [s * (cabHw - 0.02), 2.15, -3.56], [s * (cabHw + 0.26), 2.12, -3.72], 0.032, 8);
    kit.box('dark', 0.14, 0.42, 0.10, s * (cabHw + 0.29), 1.98, -3.73);
    kit.box('chrome', 0.11, 0.34, 0.02, s * (cabHw + 0.29), 1.98, -3.675);
    // Headlights, indicators.
    kit.box('headlight', 0.34, 0.17, 0.07, s * 0.80, 1.00, -3.74);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.15, 0.12, 0.06, s * 0.80, 1.18, -3.75);
    // Exhaust stack behind the cab.
    kit.cyl('chrome', 0.055, 0.055, 1.9, s * 1.02, 2.0, -1.62, 0, 0, 0, 10);
  }
  kit.box('dark', 1.70, 0.34, 0.06, 0, 1.04, -3.78);
  for (let i = 0; i < 4; i++) kit.box('chrome', 1.64, 0.03, 0.03, 0, 0.93 + i * 0.075, -3.82);
  kit.box('trim', 2.20, 0.30, 0.16, 0, 0.66, -3.74);
  kit.box('chrome', 0.44, 0.12, 0.03, 0, 0.60, -3.84);

  // Cargo box (z -1.62..3.8), white/grey box body with ribs and rear doors.
  const boxFront = -1.62;
  kit.box('paint', 2.40, 2.42, 5.42, 0, 2.28, 1.09);
  kit.box('paint', 2.34, 0.06, 5.34, 0, 3.51, 1.09);
  kit.box('trim', 2.42, 0.12, 5.44, 0, 1.08, 1.09);
  kit.box('trim', 2.42, 0.10, 5.44, 0, 3.46, 1.09);
  for (const s of [-1, 1]) {
    // Vertical ribs on the box sides.
    for (let i = 0; i < 8; i++) {
      kit.box('trim', 0.035, 2.28, 0.07, s * 1.215, 2.28, boxFront + 0.42 + i * 0.68);
    }
    // Side under-run guard and mud flap.
    kit.box('chrome', 0.05, 0.14, 2.7, s * 1.14, 0.68, 0.8);
    kit.box('dark', 0.04, 0.44, 0.24, s * 1.0, 0.52, rearZ + 0.86);
    kit.box('chrome', 0.035, 0.035, 2.65, s * 0.995, 0.62, 0.9);
    // Tail lamps.
    kit.box('taillight', 0.22, 0.20, 0.06, s * 0.98, 1.02, 3.83);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.14, 0.11, 0.05, s * 0.98, 1.20, 3.835);
  }
  // Rear frame, doors, locking bars, bumper, plate.
  kit.box('trim', 2.42, 2.44, 0.08, 0, 2.28, 3.82);
  kit.box('paint', 1.14, 2.22, 0.06, -0.59, 2.30, 3.855);
  kit.box('paint', 1.14, 2.22, 0.06, 0.59, 2.30, 3.855);
  kit.box('dark', 0.05, 2.18, 0.05, 0, 2.30, 3.86);
  for (const x of [-0.92, -0.30, 0.30, 0.92]) {
    kit.cyl('chrome', 0.022, 0.022, 2.18, x, 2.30, 3.895, 0, 0, 0, 8);
  }
  kit.box('trim', 2.36, 0.20, 0.16, 0, 0.72, 3.86);
  kit.box('chrome', 0.44, 0.12, 0.03, 0, 0.72, 3.95);
  kit.box('chrome', 0.44, 0.12, 0.03, 0, 1.28, 3.87);
  // Underslung fuel tank on the right and battery box on the left.
  kit.cyl('chrome', 0.26, 0.26, 0.92, 0.98, 0.56, -1.05, 0, 0, Math.PI / 2, 14);
  kit.box('dark', 0.46, 0.34, 0.72, -0.95, 0.58, -1.0);
  // Cargo box clearance lamps.
  for (const x of [-0.9, 0, 0.9]) kit.box('taillight', 0.12, 0.05, 0.04, x, 3.50, 3.83);

  // Interior cab.
  kit.box('interior', 1.9, 0.10, 1.6, 0, 0.60, -2.72);
  kit.box('interior', 1.94, 0.15, 0.38, 0, 1.62, -3.44);
  steeringAssembly(kit, -0.46, 1.05, -3.42);
  seat(kit, -0.46, -2.86, 1.05, 0.5);
  seat(kit, 0.46, -2.86, 1.05, 0.5);
  kit.box('interior', 0.62, 0.62, 0.56, 0.40, 1.08, -2.32);

  return {
    geometry: kit.build(),
    halfWidth: hw, halfLength: hl, wheelRadius: R,
    frontZ, rearZ, track, wheelWidthScale: 0.95,
    wheelArchY: R,
    occupantY: 1.05,
    seats: [{ x: -0.46, z: -2.86 }, { x: 0.46, z: -2.86 }],
    weights: { truck: 16 },
  };
}

// ---------------------------------------------------------------------------
// Commuter motorcycle + rider (2.04 m, two wheels, baked seated rider)
// ---------------------------------------------------------------------------
function buildMotorcycle() {
  const kit = new Kit();
  const hw = 0.34;
  const hl = 1.02;
  const R = 0.31;
  const frontZ = -0.69;
  const rearZ = 0.69;

  // --- Chassis, steering gear and front end --------------------------------
  for (const s of [-1, 1]) {
    // Telescopic forks and headlamp ears.
    kit.strut('chrome', [s * 0.085, R, frontZ], [s * 0.085, 0.80, -0.535], 0.024, 8);
    kit.strut('dark', [s * 0.085, 0.80, -0.535], [s * 0.07, 0.985, -0.455], 0.028, 8);
    // Handlebar halves, grips and mirrors.
    kit.strut('dark', [s * 0.07, 0.985, -0.455], [s * 0.32, 1.01, -0.42], 0.016, 8);
    kit.strut('trim', [s * 0.24, 1.008, -0.428], [s * 0.33, 1.01, -0.42], 0.024, 8);
    kit.strut('chrome', [s * 0.30, 1.02, -0.43], [s * 0.34, 1.10, -0.455], 0.008, 6);
    kit.box('dark', 0.11, 0.065, 0.025, s * 0.345, 1.12, -0.46, 0, s * -0.2, 0);
    // Rear shocks, swingarm, pegs and indicators.
    kit.strut('chrome', [s * 0.105, 0.33, rearZ - 0.02], [s * 0.12, 0.68, 0.47], 0.02, 8);
    kit.strut('dark', [s * 0.11, 0.33, 0.16], [s * 0.10, 0.32, rearZ], 0.032, 8);
    kit.strut('dark', [s * 0.10, 0.31, 0.05], [s * 0.21, 0.31, 0.05], 0.015, 6);
    kit.box('trim', 0.07, 0.04, 0.03, s * 0.235, 0.31, 0.05);
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.055, 0.04, 0.035, s * 0.145, 0.66, 0.965);
    // Front indicators.
    kit.box(s < 0 ? 'indLeft' : 'indRight', 0.055, 0.04, 0.035, s * 0.17, 0.86, -0.54);
  }
  // Triple clamp.
  kit.box('dark', 0.21, 0.045, 0.10, 0, 0.985, -0.455);

  // Headlamp bowl, chrome bezel and lens.
  kit.cyl('dark', 0.105, 0.09, 0.13, 0, 0.855, -0.49, Math.PI / 2, 0, 0, 18);
  kit.cyl('chrome', 0.108, 0.108, 0.025, 0, 0.855, -0.56, Math.PI / 2, 0, 0, 18);
  kit.cyl('headlight', 0.092, 0.092, 0.018, 0, 0.855, -0.574, Math.PI / 2, 0, 0, 18);
  // Small flyscreen.
  kit.box('glass', 0.30, 0.25, 0.02, 0, 1.015, -0.575, 0.42, 0, 0);

  // Painted front mudguard following the tyre.
  kit.box('paint', 0.15, 0.045, 0.36, 0, R + 0.33, frontZ - 0.015, 0.12, 0, 0);
  kit.box('paint', 0.15, 0.045, 0.22, 0, R + 0.25, frontZ - 0.20, 0.92, 0, 0);

  // --- Frame, engine, chain and exhaust ------------------------------------
  kit.box('dark', 0.24, 0.30, 0.36, 0, 0.43, 0.02);
  kit.box('trim', 0.30, 0.16, 0.34, 0, 0.53, -0.05, 0.28, 0, 0);
  for (const s of [-1, 1]) {
    kit.cyl('chrome', 0.10, 0.10, 0.035, s * 0.135, 0.43, 0.06, 0, 0, Math.PI / 2, 16);
    kit.cyl('trim', 0.045, 0.045, 0.04, s * 0.155, 0.43, 0.06, 0, 0, Math.PI / 2, 12);
    kit.strut('dark', [s * 0.08, 0.90, -0.46], [s * 0.12, 0.48, 0.10], 0.026, 7);
    kit.strut('dark', [s * 0.12, 0.48, 0.10], [s * 0.11, 0.50, 0.72], 0.022, 7);
  }
  kit.strut('dark', [-0.09, 0.62, -0.28], [0.09, 0.62, -0.28], 0.024, 7);
  // Chain run and sprocket cover.
  kit.box('trim', 0.025, 0.085, 0.52, -0.105, 0.38, 0.44, 0.08, 0, 0);
  // Exhaust header, collector and chrome muffler.
  kit.strut('chrome', [0.08, 0.52, -0.18], [0.15, 0.30, -0.10], 0.028, 8);
  kit.strut('chrome', [0.15, 0.30, -0.10], [0.17, 0.27, 0.24], 0.028, 8);
  kit.strut('chrome', [0.17, 0.27, 0.24], [0.21, 0.33, 0.62], 0.042, 10);
  kit.cyl('chrome', 0.052, 0.046, 0.36, 0.215, 0.345, 0.80, Math.PI / 2 - 0.1, 0, 0, 12);
  kit.cyl('dark', 0.032, 0.032, 0.01, 0.222, 0.365, 0.985, Math.PI / 2 - 0.1, 0, 0, 10);

  // --- Fuel tank, side panels, seat, tail and mudguards --------------------
  kit.loft('paint', [
    { z: -0.36, halfWidth: 0.085, bottom: 0.66, top: 0.78 },
    { z: -0.26, halfWidth: 0.15, bottom: 0.65, top: 0.88 },
    { z: -0.04, halfWidth: 0.17, bottom: 0.65, top: 0.90 },
    { z: 0.14, halfWidth: 0.125, bottom: 0.67, top: 0.83 },
    { z: 0.21, halfWidth: 0.06, bottom: 0.69, top: 0.78 },
  ]);
  kit.cyl('chrome', 0.035, 0.035, 0.02, 0, 0.905, -0.08, 0, 0, 0, 12);
  for (const s of [-1, 1]) {
    kit.box('paint', 0.035, 0.15, 0.28, s * 0.115, 0.61, 0.27, 0.05, 0, s * -0.05);
    kit.box('trim', 0.04, 0.035, 0.24, s * 0.118, 0.655, 0.27, 0.05, 0, s * -0.05);
  }
  kit.box('interior', 0.26, 0.07, 0.52, 0, 0.755, 0.40, 0.03, 0, 0);
  kit.loft('paint', [
    { z: 0.56, halfWidth: 0.12, bottom: 0.67, top: 0.79 },
    { z: 0.80, halfWidth: 0.10, bottom: 0.69, top: 0.795 },
    { z: 0.93, halfWidth: 0.055, bottom: 0.68, top: 0.75 },
  ]);
  // Rear mudguard, tail lamp and plate.
  kit.box('dark', 0.17, 0.035, 0.44, 0, 0.635, 0.88, -0.20, 0, 0);
  kit.box('taillight', 0.13, 0.05, 0.045, 0, 0.735, 0.985, -0.15, 0, 0);
  kit.box('chrome', 0.17, 0.017, 0.05, 0, 0.70, 0.995, -0.15, 0, 0);
  kit.box('trim', 0.16, 0.10, 0.02, 0, 0.53, 1.0, 0.28, 0, 0);

  // --- Seated rider baked into the interior bucket --------------------------
  const torso = new THREE.CylinderGeometry(0.155, 0.17, 0.52, 10);
  kit._add('interior', xf(torso, 0, 1.13, 0.135, 0.22, 0, 0, 1.2, 1, 0.82));
  kit.box('interior', 0.32, 0.14, 0.24, 0, 0.845, 0.33);
  kit.sphere('interior', 0.10, 0, 1.065, 0.135, 1.12, 0.9, 1.0, 10);
  // Helmet and visor.
  kit.sphere('interior', 0.138, 0, 1.50, 0.055, 1.0, 1.04, 1.08, 16);
  kit.sphere('glass', 0.128, 0, 1.512, 0.015, 0.9, 0.52, 0.62, 14);
  kit.box('dark', 0.15, 0.05, 0.10, 0, 1.40, 0.09, 0.15, 0, 0);
  for (const s of [-1, 1]) {
    // Arms: shoulder to elbow to grip.
    kit.strut('interior', [s * 0.19, 1.35, 0.105], [s * 0.30, 1.13, 0.02], 0.062, 8);
    kit.strut('interior', [s * 0.30, 1.13, 0.02], [s * 0.285, 1.012, -0.41], 0.05, 8);
    kit.sphere('trim', 0.055, s * 0.295, 1.012, -0.425, 1, 0.85, 1.1, 8);
    // Legs: hip to knee to foot on the peg.
    kit.strut('interior', [s * 0.13, 0.86, 0.34], [s * 0.235, 0.66, -0.08], 0.078, 8);
    kit.strut('interior', [s * 0.235, 0.66, -0.08], [s * 0.215, 0.375, 0.065], 0.06, 8);
    kit.sphere('interior', 0.075, s * 0.235, 0.665, -0.075, 1, 1, 1, 8);
    kit.box('trim', 0.085, 0.085, 0.24, s * 0.215, 0.345, 0.025);
  }

  return {
    geometry: kit.build(),
    halfWidth: hw, halfLength: hl, wheelRadius: R,
    frontZ, rearZ, track: 0, wheelWidthScale: 1.0,
    singleTrack: true,
    wheelArchY: R,
    occupantY: 0.9,
    seats: [],
    weights: { moto: 8 },
  };
}

export function makeVehicleModels() {
  return {
    car: buildCar(),
    suv: buildSUV(),
    bus: buildBus(),
    truck: buildTruck(),
    moto: buildMotorcycle(),
  };
}
