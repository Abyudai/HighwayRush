import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createLoftGeometry } from './geometry.js';

// Procedural, true-scale motorcycle models (1 unit = 1 metre). Forward is -Z,
// the origin sits on the road midway between the wheel contact patches. Every
// motorcycle is assembled from its own geometry into a handful of merged
// material buckets, with two rotating wheels, a steering front end, moving
// suspension carriers, working mirror glass and a bike-specific dashboard.

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// Real-world inspired dimensions (metres). Wheelbase and tyre radii set the
// overall length; seat height, bar position and rider posture are per model.
export const BIKE_DIMS = {
  sport: {
    label: 'Ninja H2R', wheelbase: 1.48, rf: 0.305, rr: 0.325, wf: 0.12, wr: 0.20,
    rim: 'forged', seatY: 0.84, bar: { x: 0.31, y: 0.935, z: -0.455 },
    mirror: { x: 0.345, y: 1.015, z: -0.50, w: 0.135, h: 0.07, round: false },
    headlight: [0, 0.845, -0.72], tail: [0, 0.845, 1.005], tailW: 0.15,
    peg: { x: 0.255, y: 0.385, z: 0.245 },
    rider: {
      pelvis: [0, 0.90, 0.235], chest: [0, 1.27, -0.175], head: [0, 1.525, -0.345],
      handX: 0.30, handY: 0.935, handZ: -0.445, elbowX: 0.335, elbowY: 1.045, elbowZ: -0.17,
      hipX: 0.145, kneeX: 0.25, kneeY: 0.62, kneeZ: -0.06,
      footX: 0.235, footY: 0.385, footZ: 0.225, shoulderX: 0.185, lean: 0.52,
    },
    eye: [0, 1.575, -0.40],
  },
  adv: {
    label: 'Himalayan', wheelbase: 1.53, rf: 0.365, rr: 0.325, wf: 0.09, wr: 0.12,
    rim: 'spoked', seatY: 0.80, bar: { x: 0.365, y: 1.16, z: -0.40 },
    mirror: { x: 0.375, y: 1.285, z: -0.39, w: 0.135, h: 0.085, round: false },
    headlight: [0, 0.99, -0.70], tail: [0, 0.79, 1.075], tailW: 0.10,
    peg: { x: 0.27, y: 0.365, z: 0.11 },
    rider: {
      pelvis: [0, 0.86, 0.255], chest: [0, 1.40, 0.075], head: [0, 1.635, -0.02],
      handX: 0.36, handY: 1.16, handZ: -0.39, elbowX: 0.41, elbowY: 1.21, elbowZ: -0.08,
      hipX: 0.155, kneeX: 0.265, kneeY: 0.65, kneeZ: -0.02,
      footX: 0.245, footY: 0.365, footZ: 0.11, shoulderX: 0.205, lean: 0.12,
    },
    eye: [0, 1.685, -0.10],
  },
  classic: {
    label: 'Classic 350', wheelbase: 1.42, rf: 0.335, rr: 0.325, wf: 0.095, wr: 0.115,
    rim: 'spoked', seatY: 0.79, bar: { x: 0.365, y: 1.035, z: -0.445 },
    mirror: { x: 0.37, y: 1.20, z: -0.44, w: 0.115, h: 0.075, round: true },
    headlight: [0, 0.90, -0.735], tail: [0, 0.73, 0.965], tailW: 0.10,
    peg: { x: 0.25, y: 0.34, z: 0.20 },
    rider: {
      pelvis: [0, 0.855, 0.255], chest: [0, 1.395, 0.115], head: [0, 1.63, 0.045],
      handX: 0.35, handY: 1.035, handZ: -0.435, elbowX: 0.39, elbowY: 1.155, elbowZ: -0.12,
      hipX: 0.145, kneeX: 0.255, kneeY: 0.65, kneeZ: 0.0,
      footX: 0.235, footY: 0.34, footZ: 0.20, shoulderX: 0.19, lean: 0.10,
    },
    eye: [0, 1.68, 0.0],
  },
  bullet: {
    label: 'Bullet 350', wheelbase: 1.42, rf: 0.335, rr: 0.325, wf: 0.095, wr: 0.115,
    rim: 'spoked', seatY: 0.80, bar: { x: 0.375, y: 1.05, z: -0.44 },
    mirror: { x: 0.38, y: 1.225, z: -0.435, w: 0.11, h: 0.075, round: true },
    headlight: [0, 0.915, -0.735], tail: [0, 0.735, 0.98], tailW: 0.095,
    peg: { x: 0.255, y: 0.34, z: 0.19 },
    rider: {
      pelvis: [0, 0.865, 0.25], chest: [0, 1.395, 0.12], head: [0, 1.63, 0.05],
      handX: 0.36, handY: 1.05, handZ: -0.43, elbowX: 0.40, elbowY: 1.16, elbowZ: -0.11,
      hipX: 0.145, kneeX: 0.255, kneeY: 0.65, kneeZ: 0.0,
      footX: 0.235, footY: 0.34, footZ: 0.19, shoulderX: 0.19, lean: 0.08,
    },
    eye: [0, 1.68, 0.005],
  },
  hunter: {
    label: 'Hunter 350', wheelbase: 1.49, rf: 0.31, rr: 0.31, wf: 0.10, wr: 0.14,
    rim: 'alloy', seatY: 0.80, bar: { x: 0.385, y: 1.075, z: -0.44 },
    mirror: { x: 0.40, y: 1.225, z: -0.435, w: 0.125, h: 0.075, round: true },
    headlight: [0, 0.905, -0.715], tail: [0, 0.82, 0.87], tailW: 0.14,
    peg: { x: 0.245, y: 0.35, z: 0.17 },
    rider: {
      pelvis: [0, 0.86, 0.235], chest: [0, 1.385, 0.07], head: [0, 1.62, -0.005],
      handX: 0.37, handY: 1.075, handZ: -0.43, elbowX: 0.41, elbowY: 1.18, elbowZ: -0.11,
      hipX: 0.145, kneeX: 0.255, kneeY: 0.655, kneeZ: 0.0,
      footX: 0.235, footY: 0.35, footZ: 0.17, shoulderX: 0.19, lean: 0.24,
    },
    eye: [0, 1.67, -0.06],
  },
  rx100: {
    label: 'RX 100', wheelbase: 1.36, rf: 0.31, rr: 0.31, wf: 0.075, wr: 0.085,
    rim: 'spoked', seatY: 0.77, bar: { x: 0.345, y: 1.005, z: -0.425 },
    mirror: { x: 0.35, y: 1.16, z: -0.42, w: 0.11, h: 0.07, round: false },
    headlight: [0, 0.85, -0.665], tail: [0, 0.67, 0.90], tailW: 0.085,
    peg: { x: 0.22, y: 0.325, z: 0.16 },
    rider: {
      pelvis: [0, 0.82, 0.235], chest: [0, 1.365, 0.06], head: [0, 1.60, -0.02],
      handX: 0.335, handY: 1.005, handZ: -0.42, elbowX: 0.37, elbowY: 1.115, elbowZ: -0.10,
      hipX: 0.135, kneeX: 0.24, kneeY: 0.635, kneeZ: 0.0,
      footX: 0.21, footY: 0.325, footZ: 0.16, shoulderX: 0.18, lean: 0.26,
    },
    eye: [0, 1.65, -0.075],
  },
};

// ---------------------------------------------------------------------------
// Geometry helpers. All outputs are indexed geometries with position/normal/uv
// so they can be merged into per-material buckets.
// ---------------------------------------------------------------------------

function xf(geometry, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
  geometry.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(p[0], p[1], p[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])),
    new THREE.Vector3(s[0], s[1], s[2])
  ));
  return geometry;
}

function ensureUV(geometry) {
  if (!geometry.attributes.uv) {
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
  }
  return geometry;
}

function box(sx, sy, sz, p, r = [0, 0, 0]) {
  return ensureUV(xf(new THREE.BoxGeometry(sx, sy, sz), p, r));
}

function sphere(radius, p, s = [1, 1, 1], rot = [0, 0, 0], w = 12, h = 8) {
  return ensureUV(xf(new THREE.SphereGeometry(radius, w, h), p, rot, s));
}

function cylinder(radiusTop, radiusBottom, height, p, r = [0, 0, 0], seg = 12) {
  return ensureUV(xf(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, seg), p, r));
}

function tube(a, b, rTop, rBottom = rTop, seg = 8) {
  const start = new THREE.Vector3(a[0], a[1], a[2]);
  const end = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = end.clone().sub(start);
  const len = Math.max(0.0001, dir.length());
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(start.add(end).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return ensureUV(g);
}

function loft(sections) {
  return ensureUV(createLoftGeometry(sections));
}

// Torus arc wrapped around the X axis (a mudguard over a wheel). Angles run
// from the rear (+Z) through the top to the front (-Z).
function fenderArc(radius, tubeRadius, arc, start, p, widthScale = 2.2) {
  const g = new THREE.TorusGeometry(radius, tubeRadius, 6, 22, arc);
  g.rotateY(-Math.PI / 2);
  g.rotateX(-start);
  g.scale(widthScale, 1, 1);
  g.translate(p[0], p[1], p[2]);
  return ensureUV(g);
}

// Coil spring made from a short stack of torus rings aligned to an axis.
function coilSpring(a, b, coils, radius, wire, bucket, name) {
  const start = new THREE.Vector3(a[0], a[1], a[2]);
  const end = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = end.clone().sub(start);
  const q = new THREE.Quaternion().setFromUnitVectors(Z_AXIS, dir.clone().normalize());
  for (let i = 0; i < coils; i++) {
    const t = (i + 0.5) / coils;
    const g = new THREE.TorusGeometry(radius, wire, 5, 12);
    const m = new THREE.Matrix4().compose(
      start.clone().lerp(end, t),
      q,
      new THREE.Vector3(1, 1, 1)
    );
    g.applyMatrix4(m);
    bucket[name].push(ensureUV(g));
  }
}

// Flat tube with rounded ends used for frame rails/fairing stays.
function rail(a, b, width, height, bucket, name, seg = 6) {
  bucket[name].push(tube(a, b, Math.min(width, height), Math.min(width, height), seg));
}

// ---------------------------------------------------------------------------
// Wheels: tyre, rim, spokes/alloy spokes, hub, brake disc or drum, sprocket.
// ---------------------------------------------------------------------------
function createBikeWheelGeometry({ radius, width, rim, rear, rimColor, accentColor }) {
  const parts = [];
  const tubeR = width * 0.5;
  const torusR = radius - tubeR;
  const rimR = tubeR > 0.05 ? torusR - tubeR * 0.22 : torusR - tubeR * 0.12;

  const paint = (g, hex) => {
    const c = new THREE.Color(hex);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return ensureUV(g);
  };

  // Tyre (torus around the X axle).
  const tyre = new THREE.TorusGeometry(torusR, tubeR, 9, 26);
  tyre.rotateY(Math.PI / 2);
  parts.push(paint(tyre, 0x111214));

  // Tread shoulder ring gives the tyre a visible rolling pattern.
  const tread = new THREE.TorusGeometry(torusR + tubeR * 0.78, tubeR * 0.16, 5, 26);
  tread.rotateY(Math.PI / 2);
  parts.push(paint(tread, 0x1c1d20));

  // Rim barrel.
  const rimGeo = new THREE.TorusGeometry(rimR, Math.max(0.009, tubeR * 0.14), 6, 26);
  rimGeo.rotateY(Math.PI / 2);
  parts.push(paint(rimGeo, rimColor));

  // Hub and axle.
  const hubR = rim === 'spoked' ? 0.042 : 0.052;
  const hub = new THREE.CylinderGeometry(hubR, hubR, rim === 'spoked' ? 0.11 : 0.085, 12);
  hub.rotateZ(Math.PI / 2);
  parts.push(paint(hub, 0x7d848c));
  const axle = new THREE.CylinderGeometry(0.013, 0.013, 0.21, 8);
  axle.rotateZ(Math.PI / 2);
  parts.push(paint(axle, 0xaab0b6));

  if (rim === 'spoked') {
    const count = 20;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const side = i % 2 === 0 ? 1 : -1;
      const from = [side * 0.036, Math.cos(a + 0.42) * hubR, Math.sin(a + 0.42) * hubR];
      const to = [0, Math.cos(a) * (rimR - 0.008), Math.sin(a) * (rimR - 0.008)];
      parts.push(paint(tube(from, to, 0.0045, 0.0045, 5), 0xd0d5da));
    }
    // Rim strip and brass nipples are implied by the bright rim ring.
  } else if (rim === 'forged') {
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.25;
      const from = [0, Math.cos(a) * hubR * 0.8, Math.sin(a) * hubR * 0.8];
      const to = [0, Math.cos(a) * rimR, Math.sin(a) * rimR];
      parts.push(paint(tube(from, to, 0.017, 0.023, 6), rimColor));
      for (const off of [-0.32, 0.32]) {
        const b = a + off;
        parts.push(paint(tube(
          [0, Math.cos(a) * rimR * 0.55, Math.sin(a) * rimR * 0.55],
          [0, Math.cos(b) * rimR, Math.sin(b) * rimR], 0.011, 0.015, 5
        ), rimColor));
      }
    }
  } else {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      parts.push(paint(tube(
        [0, Math.cos(a) * hubR * 0.75, Math.sin(a) * hubR * 0.75],
        [0, Math.cos(a) * rimR, Math.sin(a) * rimR], 0.016, 0.021, 6
      ), rimColor));
    }
  }

  // Front brake disc (right side) and rear disc/drum depending on the bike.
  const discR = Math.min(rimR - 0.025, radius * 0.62);
  if (!rear || rim !== 'spoked') {
    const disc = new THREE.CylinderGeometry(discR, discR, 0.007, 20);
    disc.rotateZ(Math.PI / 2);
    disc.translate(0.052, 0, 0);
    parts.push(paint(disc, 0x9da4ab));
    const carrier = new THREE.CylinderGeometry(discR * 0.52, discR * 0.52, 0.012, 14);
    carrier.rotateZ(Math.PI / 2);
    carrier.translate(0.053, 0, 0);
    parts.push(paint(carrier, accentColor));
  } else {
    const drum = new THREE.CylinderGeometry(radius * 0.27, radius * 0.27, 0.085, 16);
    drum.rotateZ(Math.PI / 2);
    drum.translate(-0.03, 0, 0);
    parts.push(paint(drum, 0x8d949b));
  }

  // Rear sprocket on the left with a gold chain ring; front has a smaller disc.
  if (rear) {
    const sprocket = new THREE.CylinderGeometry(0.088, 0.088, 0.012, 18);
    sprocket.rotateZ(Math.PI / 2);
    sprocket.translate(-0.058, 0, 0);
    parts.push(paint(sprocket, 0xb08d4a));
  } else {
    const inner = new THREE.CylinderGeometry(discR * 0.45, discR * 0.45, 0.009, 16);
    inner.rotateZ(Math.PI / 2);
    inner.translate(0.063, 0, 0);
    parts.push(paint(inner, 0x5d636a));
  }

  const geometry = mergeGeometries(parts, false);
  for (const part of parts) part.dispose();
  geometry.computeVertexNormals();
  return geometry;
}

// Curved screen mesh built in local space: base at origin, width along X,
// height +Y, curving forward (-Z) slightly. Tilted rearwards when mounted.
export function createScreenGeometry(width, height, topWidth = 0.7, curve = 0.06) {
  const cols = 8;
  const rows = 6;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let y = 0; y < rows; y++) {
    const v = y / (rows - 1);
    const rowW = width * (1 - v * (1 - topWidth));
    for (let x = 0; x < cols; x++) {
      const u = x / (cols - 1);
      const nx = u * 2 - 1;
      const px = nx * rowW * 0.5;
      const py = v * height;
      const pz = -curve * (1 - nx * nx) * (0.3 + v * 0.7);
      positions.push(px, py, pz);
      uvs.push(u, v);
    }
  }
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < cols - 1; x++) {
      const a = y * cols + x;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function createCrackedMirrorTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1b2128';
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#9aa8b8';
  ctx.lineWidth = 2;
  const cx = 64;
  const cy = 64;
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + 0.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * 60, cy + Math.sin(a) * 60);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Merged bucket helpers and shared sub-assemblies
// ---------------------------------------------------------------------------
const BUCKET_KEYS = ['paint', 'accent', 'dark', 'seat', 'metal', 'engine', 'gold', 'rubber'];

function newBuckets() {
  return { paint: [], accent: [], dark: [], seat: [], metal: [], engine: [], gold: [], rubber: [] };
}

function flushBuckets(buckets, mats, parent) {
  for (const key of BUCKET_KEYS) {
    const parts = buckets[key];
    if (!parts.length) continue;
    const painted = parts.map((g) => ensureUV(g));
    const geometry = mergeGeometries(painted, false);
    for (const g of painted) g.dispose();
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, mats[key]);
    mesh.castShadow = key !== 'rubber';
    mesh.receiveShadow = true;
    mesh.name = `bike-${key}`;
    parent.add(mesh);
  }
}

// Bike-specific instrument clusters. Returns a group placed on the triple
// clamp / headlight nacelle, tilted towards the rider.
function createDashboard(style, mats) {
  const group = new THREE.Group();
  const add = (mesh, p, r = [0, 0, 0]) => {
    mesh.position.set(p[0], p[1], p[2]);
    mesh.rotation.set(r[0], r[1], r[2]);
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };

  if (style === 'superbike') {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.235, 0.098, 0.035), mats.dark), [0, 0.005, -0.008], [-0.42, 0, 0]);
    add(new THREE.Mesh(new THREE.PlaneGeometry(0.19, 0.068), mats.screen), [0, 0.007, 0.012], [-0.42, 0, 0]);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.20, 0.011, 0.012), mats.accent), [0, 0.058, 0.002], [-0.3, 0, 0]);
    for (const sx of [-0.135, 0.135]) {
      add(new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.062, 0.04), mats.dark), [sx, 0.0, -0.015], [-0.42, 0, 0]);
    }
  } else if (style === 'adventure') {
    add(new THREE.Mesh(new THREE.BoxGeometry(0.205, 0.13, 0.04), mats.dark), [0, 0.005, -0.012], [-0.34, 0, 0]);
    add(new THREE.Mesh(new THREE.PlaneGeometry(0.165, 0.098), mats.screen), [0, 0.008, 0.011], [-0.34, 0, 0]);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.015, 0.07), mats.dark), [0, 0.075, -0.03], [-0.34, 0, 0]);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.04, 0.018), mats.metal), [-0.075, 0.095, -0.03]);
    add(new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.04, 0.018), mats.metal), [0.075, 0.095, -0.03]);
  } else if (style === 'retro-analog') {
    for (const sx of [-0.061, 0.061]) {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.054, 0.054, 0.045, 18), mats.dark), [sx, 0.0, -0.012], [Math.PI / 2 - 0.4, 0, 0]);
      add(new THREE.Mesh(new THREE.TorusGeometry(0.053, 0.009, 6, 20), mats.metal), [sx, 0.003, 0.014], [-0.4, 0, 0]);
      add(new THREE.Mesh(new THREE.CircleGeometry(0.043, 18), mats.screen), [sx, 0.003, 0.017], [-0.4, 0, 0]);
    }
    add(new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.018, 0.05), mats.dark), [0, -0.052, -0.015], [-0.4, 0, 0]);
  } else if (style === 'heritage-analog') {
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.05, 20), mats.dark), [0, 0.0, -0.015], [Math.PI / 2 - 0.38, 0, 0]);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.067, 0.011, 6, 22), mats.metal), [0, 0.003, 0.015], [-0.38, 0, 0]);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.055, 20), mats.screen), [0, 0.003, 0.019], [-0.38, 0, 0]);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 14), mats.dark), [0.088, -0.022, -0.035], [Math.PI / 2 - 0.38, 0, 0]);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.029, 0.006, 5, 16), mats.metal), [0.088, -0.02, -0.013], [-0.38, 0, 0]);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), mats.screen), [0.088, -0.02, -0.01], [-0.38, 0, 0]);
  } else if (style === 'neo-retro') {
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.062, 0.055, 22), mats.dark), [0, 0.0, -0.018], [Math.PI / 2 - 0.4, 0, 0]);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.011, 6, 22), mats.metal), [0, 0.003, 0.013], [-0.4, 0, 0]);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.05, 20), mats.screen), [0, 0.003, 0.017], [-0.4, 0, 0]);
    add(new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.005, 5, 20), mats.accent), [0, 0.003, 0.019], [-0.4, 0, 0]);
  } else {
    // twin-pod (RX 100): speedometer and tachometer on a foam-mounted plate.
    for (const sx of [-0.055, 0.055]) {
      add(new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.046, 0.05, 18), mats.dark), [sx, 0.0, -0.014], [Math.PI / 2 - 0.42, 0, 0]);
      add(new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.008, 6, 20), mats.metal), [sx, 0.003, 0.013], [-0.42, 0, 0]);
      add(new THREE.Mesh(new THREE.CircleGeometry(0.04, 18), mats.screen), [sx, 0.003, 0.016], [-0.42, 0, 0]);
    }
    add(new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.022, 0.07), mats.dark), [0, -0.046, -0.015], [-0.42, 0, 0]);
  }
  return group;
}

// Working rear-view mirrors: each group can be tilted/broken independently and
// its glass mesh uses a live render target material supplied by Motorcycle.
function createMirrors(D, mats, mirrorLeft, mirrorRight, FZ, frontBucket) {
  const { bar, mirror } = D;
  const groups = {};
  const glass = {};
  for (const side of [-1, 1]) {
    const key = side < 0 ? 'left' : 'right';
    const mg = new THREE.Group();
    mg.position.set(side * mirror.x, mirror.y, mirror.z - FZ);
    mg.rotation.y = side * -0.24;
    const backingGeo = mirror.round
      ? new THREE.CylinderGeometry(mirror.h * 0.56, mirror.h * 0.56, 0.03, 18).rotateX(Math.PI / 2)
      : new THREE.BoxGeometry(mirror.w, mirror.h, 0.03);
    const backing = new THREE.Mesh(backingGeo, mats.dark);
    backing.position.z = -0.018;
    backing.castShadow = true;
    mg.add(backing);
    if (!mirror.round) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(mirror.w * 0.9, mirror.h * 0.22, 0.034), mats.accent);
      cap.position.set(0, -mirror.h * 0.36, -0.02);
      mg.add(cap);
    }
    const glassGeo = mirror.round
      ? new THREE.CircleGeometry(mirror.h * 0.47, 20)
      : new THREE.PlaneGeometry(mirror.w * 0.84, mirror.h * 0.72);
    const gm = new THREE.Mesh(glassGeo, key === 'left' ? mirrorLeft : mirrorRight);
    gm.position.z = 0.0;
    mg.add(gm);
    groups[key] = mg;
    glass[key] = gm;
    frontBucket.mirrorMounts.push({ side, top: [side * mirror.x, mirror.y - mirror.h * 0.35, mirror.z], base: [side * (bar.x - 0.01), bar.y + 0.012, bar.z + 0.005] });
  }
  return { groups, glass };
}

function addPegs(D, buckets) {
  const p = D.peg;
  for (const side of [-1, 1]) {
    buckets.metal.push(tube([side * (p.x - 0.07), p.y, p.z], [side * (p.x + 0.065), p.y, p.z], 0.014, 0.014, 8));
    buckets.rubber.push(tube([side * (p.x + 0.005), p.y, p.z], [side * (p.x + 0.06), p.y, p.z], 0.021, 0.021, 8));
    // Bracket from frame to peg.
    buckets.dark.push(tube([side * 0.13, p.y + 0.045, p.z - 0.03], [side * (p.x - 0.05), p.y, p.z], 0.013, 0.013, 6));
  }
}

// ---------------------------------------------------------------------------
// Main builder
// ---------------------------------------------------------------------------
export function buildBikeModel(spec, mats, mirrorMats) {
  const style = BIKE_DIMS[spec.style] ? spec.style : 'sport';
  const D = BIKE_DIMS[style];
  const FZ = -D.wheelbase / 2 + 0.055;
  const frontZ = -D.wheelbase / 2;
  const rearZ = D.wheelbase / 2;
  const trail = frontZ - FZ;
  const seatY = D.seatY;

  const root = new THREE.Group();
  const front = new THREE.Group();
  front.position.set(0, 0, FZ);
  root.add(front);
  const frontSusp = new THREE.Group();
  front.add(frontSusp);
  const rearSusp = new THREE.Group();
  root.add(rearSusp);

  const b = newBuckets();   // chassis (root)
  const fb = newBuckets();  // steering assembly (front)
  const sf = newBuckets();  // front wheel carrier + mudguard (bobs)
  const rs = newBuckets();  // rear wheel carrier (bobs)
  fb.mirrorMounts = [];

  const fz = (z) => z - FZ;
  const fTube = (name, a, c, rT, rB = rT, seg = 8) =>
    fb[name].push(tube([a[0], a[1], fz(a[2])], [c[0], c[1], fz(c[2])], rT, rB, seg));
  const fBox = (name, sx, sy, sz, p, r = [0, 0, 0]) =>
    fb[name].push(box(sx, sy, sz, [p[0], p[1], fz(p[2])], r));
  const fSphere = (name, radius, p, s = [1, 1, 1], rot = [0, 0, 0], w = 12, h = 8) =>
    fb[name].push(sphere(radius, [p[0], p[1], fz(p[2])], s, rot, w, h));
  const fCyl = (name, rT, rB, h, p, r = [0, 0, 0], seg = 12) =>
    fb[name].push(cylinder(rT, rB, h, [p[0], p[1], fz(p[2])], r, seg));
  const fLoft = (name, sections) =>
    fb[name].push(loft(sections.map((s) => ({ ...s, z: fz(s.z) }))));
  const fArc = (name, R, tr, arc, start, p, ws = 2.2) =>
    fb[name].push(fenderArc(R, tr, arc, start, [p[0], p[1], fz(p[2])], ws));

  const sfTube = (name, a, c, rT, rB = rT, seg = 8) =>
    sf[name].push(tube([a[0], a[1], fz(a[2])], [c[0], c[1], fz(c[2])], rT, rB, seg));
  const sfBox = (name, sx, sy, sz, p, r = [0, 0, 0]) =>
    sf[name].push(box(sx, sy, sz, [p[0], p[1], fz(p[2])], r));
  const sfArc = (name, R, tr, arc, start, p, ws = 2.2) =>
    sf[name].push(fenderArc(R, tr, arc, start, [p[0], p[1], fz(p[2])], ws));
  const rsTube = (name, a, c, rT, rB = rT, seg = 8) => rs[name].push(tube(a, c, rT, rB, seg));
  const rsBox = (name, sx, sy, sz, p, r = [0, 0, 0]) => rs[name].push(box(sx, sy, sz, p, r));
  const rsArc = (name, R, tr, arc, start, p, ws = 2.2) => rs[name].push(fenderArc(R, tr, arc, start, p, ws));

  const addFrontMesh = (geometry, material, p, r = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(p[0], p[1], fz(p[2]));
    mesh.rotation.set(r[0], r[1], r[2]);
    mesh.castShadow = true;
    front.add(mesh);
    return mesh;
  };
  const addRootMesh = (geometry, material, p, r = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.rotation.set(r[0], r[1], r[2]);
    mesh.castShadow = true;
    root.add(mesh);
    return mesh;
  };

  // --- Wheels and suspension carriers -------------------------------------
  const rimColor = D.rim === 'forged' ? 0x24282e : D.rim === 'alloy' ? 0x30353b : 0xc5cbd2;
  const frontWheel = new THREE.Mesh(
    createBikeWheelGeometry({
      radius: D.rf, width: D.wf, rim: D.rim, rear: false,
      rimColor, accentColor: spec.colors.accent,
    }),
    mats.wheel
  );
  frontWheel.position.set(0, D.rf, trail);
  frontWheel.castShadow = true;
  frontSusp.add(frontWheel);

  const rearWheel = new THREE.Mesh(
    createBikeWheelGeometry({
      radius: D.rr, width: D.wr, rim: D.rim, rear: true,
      rimColor, accentColor: spec.colors.accent,
    }),
    mats.wheel
  );
  rearWheel.position.set(0, D.rr, rearZ);
  rearWheel.castShadow = true;
  rearSusp.add(rearWheel);

  // Swingarm, chain run and axle hardware are common to every bike; the exact
  // arm shape, shocks and rear mudguards are added in the style sections.
  const armY = D.rr * 0.98;

  // Steering hardware is collected here and completed per style.
  if (style === 'sport') {
    // ---- Kawasaki Ninja H2R: supercharged hypersport ----------------------
    // Inverted forks, clip-ons and a compact cockpit.
    for (const side of [-1, 1]) {
      sfTube('metal', [side * 0.095, D.rf, frontZ], [side * 0.095, 0.67, frontZ + 0.072], 0.027, 0.031, 10);
      sfTube('dark', [side * 0.095, 0.67, frontZ + 0.072], [side * 0.095, 0.78, frontZ + 0.108], 0.037, 0.037, 10);
      sfBox('accent', 0.03, 0.11, 0.06, [side * 0.085, D.rf + 0.035, frontZ + 0.10], [-0.42, 0, 0]);
      fTube('dark', [side * 0.095, 0.78, frontZ + 0.108], [side * 0.095, 0.955, frontZ + 0.19], 0.032, 0.035, 10);
      fTube('gold', [side * 0.095, 0.955, frontZ + 0.19], [side * 0.095, 0.985, frontZ + 0.202], 0.024, 0.024, 8);
      fTube('metal', [side * 0.085, 0.93, frontZ + 0.175], [side * D.bar.x, D.bar.y, D.bar.z], 0.016, 0.016, 8);
      fTube('rubber', [side * 0.248, D.bar.y - 0.002, D.bar.z + 0.018], [side * (D.bar.x + 0.012), D.bar.y, D.bar.z], 0.022, 0.022, 8);
      fTube('metal', [side * (D.bar.x + 0.008), D.bar.y, D.bar.z], [side * (D.bar.x + 0.035), D.bar.y, D.bar.z], 0.017, 0.017, 7);
    }
    sfTube('metal', [-0.125, D.rf, frontZ], [0.125, D.rf, frontZ], 0.017, 0.017, 8);
    fBox('metal', 0.27, 0.032, 0.085, [0, 0.935, frontZ + 0.182], [0.24, 0, 0]);
    fBox('dark', 0.25, 0.028, 0.08, [0, 0.825, frontZ + 0.15], [0.24, 0, 0]);
    fTube('metal', [0, 0.825, frontZ + 0.15], [0, 0.955, frontZ + 0.19], 0.026, 0.026, 8);

    // Aerodynamic front cowl, windscreen, winglets and side fairings.
    fLoft('paint', [
      { z: -0.725, halfWidth: 0.085, bottom: 0.745, top: 0.875 },
      { z: -0.69, halfWidth: 0.17, bottom: 0.68, top: 0.94 },
      { z: -0.57, halfWidth: 0.235, bottom: 0.60, top: 0.975 },
      { z: -0.42, halfWidth: 0.24, bottom: 0.56, top: 0.93 },
      { z: -0.31, halfWidth: 0.17, bottom: 0.62, top: 0.84 },
    ]);
    fLoft('dark', [
      { z: -0.71, halfWidth: 0.07, bottom: 0.71, top: 0.80 },
      { z: -0.60, halfWidth: 0.16, bottom: 0.60, top: 0.74 },
      { z: -0.45, halfWidth: 0.16, bottom: 0.57, top: 0.73 },
    ]);
    for (const side of [-1, 1]) {
      fBox('paint', 0.045, 0.29, 0.43, [side * 0.225, 0.685, -0.36], [0.02, side * 0.08, side * -0.05]);
      fBox('accent', 0.055, 0.035, 0.35, [side * 0.235, 0.775, -0.36], [0.02, side * 0.08, side * -0.05]);
      fBox('dark', 0.06, 0.12, 0.20, [side * 0.232, 0.62, -0.50], [0, side * 0.12, 0]);
      // H2R winglets.
      fBox('accent', 0.19, 0.022, 0.15, [side * 0.312, 0.845, -0.50], [0.08, side * -0.12, side * -0.14]);
      fBox('dark', 0.14, 0.018, 0.08, [side * 0.312, 0.822, -0.49], [0.08, side * -0.12, side * -0.14]);
    }
    const screen = addFrontMesh(createScreenGeometry(0.34, 0.245, 0.52, 0.07), mats.glass, [0, 0.952, -0.635], [0.5, 0, 0]);
    screen.renderOrder = 2;
    // Ram-air intake and mirror stalks are part of the cowl.
    fBox('dark', 0.13, 0.055, 0.035, [0, 0.785, -0.732]);

    // Front mudguard, hugger and brake caliper travel with the wheel.
    sfArc('paint', D.rf + 0.043, 0.028, 1.72, Math.PI / 2 - 0.86, [0, D.rf, frontZ], 2.5);
    sfBox('accent', 0.04, 0.11, 0.06, [0.075, D.rf + 0.035, frontZ + 0.10], [-0.42, 0, 0]);

    // Trellis frame, subframe, swingarm and chain.
    for (const side of [-1, 1]) {
      rail([side * 0.12, 0.82, -0.43], [side * 0.165, 0.62, -0.08], 0.032, 0.032, b, 'dark', 8);
      rail([side * 0.165, 0.62, -0.08], [side * 0.17, 0.43, 0.20], 0.036, 0.036, b, 'dark', 8);
      rail([side * 0.13, 0.76, 0.22], [side * 0.095, 0.84, 0.62], 0.024, 0.024, b, 'dark', 6);
      rail([side * 0.10, 0.63, 0.16], [side * 0.10, 0.76, 0.54], 0.018, 0.018, b, 'dark', 6);
    }
    b.dark.push(tube([-0.12, 0.82, -0.43], [0.12, 0.82, -0.43], 0.03, 0.03, 8));
    b.dark.push(tube([0, 0.82, -0.43], [0, 0.52, -0.20], 0.035, 0.035, 8));
    rail([0.09, 0.36, 0.21], [0.125, 0.33, rearZ], 0.062, 0.085, b, 'dark', 8);
    b.metal.push(tube([0.06, 0.38, 0.25], [0.10, 0.345, rearZ + 0.02], 0.028, 0.028, 8));
    b.gold.push(tube([-0.095, 0.42, 0.20], [-0.06, 0.345, rearZ], 0.012, 0.012, 6));
    b.gold.push(tube([-0.095, 0.49, 0.20], [-0.06, 0.41, rearZ], 0.009, 0.009, 6));
    b.dark.push(box(0.025, 0.045, 0.48, [-0.105, 0.425, 0.48], [0.08, 0, 0]));
    // Monoshock tucked under the tank.
    b.accent.push(tube([0, 0.38, 0.40], [0, 0.69, 0.22], 0.032, 0.032, 8));
    coilSpring([0, 0.44, 0.35], [0, 0.66, 0.235], 5, 0.044, 0.009, b, 'gold');

    // Supercharged inline-four engine, clutch cover and supercharger.
    b.engine.push(box(0.33, 0.32, 0.44, [0, 0.48, 0.05]));
    b.engine.push(box(0.31, 0.16, 0.26, [0, 0.65, -0.055], [0.3, 0, 0]));
    for (let i = -1; i <= 1; i++) {
      b.metal.push(tube([i * 0.07, 0.66, -0.17], [i * 0.07, 0.49, -0.25], 0.028, 0.03, 8));
    }
    for (const side of [-1, 1]) {
      const cover = cylinder(0.125, 0.14, 0.045, [side * 0.178, 0.46, 0.10], [0, 0, Math.PI / 2]);
      b.metal.push(cover);
      b.accent.push(cylinder(0.07, 0.07, 0.05, [side * 0.185, 0.46, 0.10], [0, 0, Math.PI / 2]));
    }
    b.engine.push(sphere(0.105, [0, 0.56, -0.28], [1.0, 0.92, 1.25]));
    b.metal.push(cylinder(0.055, 0.055, 0.07, [0, 0.59, -0.39], [Math.PI / 2, 0, 0]));

    // Fuel tank with green side graphics.
    b.paint.push(loft([
      { z: -0.38, halfWidth: 0.12, bottom: 0.66, top: 0.80 },
      { z: -0.28, halfWidth: 0.185, bottom: 0.68, top: 0.885 },
      { z: -0.06, halfWidth: 0.20, bottom: 0.68, top: 0.905 },
      { z: 0.14, halfWidth: 0.145, bottom: 0.72, top: 0.86 },
      { z: 0.21, halfWidth: 0.10, bottom: 0.74, top: 0.82 },
    ]));
    for (const side of [-1, 1]) {
      b.accent.push(box(0.014, 0.052, 0.34, [side * 0.197, 0.795, -0.075], [0.02, 0, side * -0.05]));
      b.dark.push(box(0.03, 0.06, 0.22, [side * 0.13, 0.835, 0.26], [0.2, 0, 0]));
    }
    b.metal.push(cylinder(0.04, 0.04, 0.022, [0, 0.908, 0.02]));

    // Titanium exhaust: collector under the engine and a right-side silencer.
    b.metal.push(tube([0.04, 0.40, -0.20], [0.12, 0.25, 0.02], 0.033, 0.033, 8));
    b.metal.push(tube([0.12, 0.25, 0.02], [0.21, 0.30, 0.26], 0.038, 0.038, 8));
    b.metal.push(tube([0.21, 0.30, 0.26], [0.26, 0.42, 0.55], 0.055, 0.065, 10));
    b.dark.push(tube([0.26, 0.42, 0.55], [0.295, 0.495, 0.86], 0.072, 0.068, 12));
    b.metal.push(tube([0.295, 0.495, 0.86], [0.305, 0.512, 0.95], 0.075, 0.07, 12));
    b.engine.push(tube([0.305, 0.512, 0.95], [0.308, 0.518, 0.965], 0.052, 0.052, 10));

    // Seat, tail cowl and rear hugger.
    b.seat.push(loft([
      { z: 0.20, halfWidth: 0.115, bottom: 0.79, top: 0.835 },
      { z: 0.44, halfWidth: 0.105, bottom: 0.795, top: 0.845 },
      { z: 0.64, halfWidth: 0.075, bottom: 0.82, top: 0.875 },
    ]));
    b.paint.push(loft([
      { z: 0.22, halfWidth: 0.13, bottom: 0.73, top: 0.835 },
      { z: 0.48, halfWidth: 0.125, bottom: 0.755, top: 0.855 },
      { z: 0.78, halfWidth: 0.105, bottom: 0.785, top: 0.88 },
      { z: 0.99, halfWidth: 0.06, bottom: 0.815, top: 0.90 },
    ]));
    b.accent.push(box(0.18, 0.024, 0.12, [0, 0.893, 0.82], [-0.12, 0, 0]));
    rsArc('dark', D.rr + 0.045, 0.024, 1.5, Math.PI / 2 - 0.75, [0, D.rr, rearZ], 2.4);
    b.dark.push(tube([0.12, 0.52, 0.92], [0.12, 0.80, 0.93], 0.012, 0.012, 6));
    D.headlightShape = 'slim';
    D.dash = [0, 0.978, -0.50];
    D.indFront = [0.25, 0.845, -0.49];
    D.indRear = [0.16, 0.795, 0.94];
  } else if (style === 'adv') {
    // ---- Royal Enfield Himalayan: long-travel adventure tourer ------------
    for (const side of [-1, 1]) {
      sfTube('dark', [side * 0.105, D.rf, frontZ], [side * 0.105, D.rf + 0.19, frontZ + 0.045], 0.033, 0.035, 10);
      sfTube('metal', [side * 0.105, D.rf + 0.17, frontZ + 0.04], [side * 0.105, 0.88, frontZ + 0.155], 0.024, 0.024, 10);
      sfTube('rubber', [side * 0.105, D.rf + 0.16, frontZ + 0.038], [side * 0.105, D.rf + 0.25, frontZ + 0.06], 0.034, 0.034, 10);
      fTube('metal', [side * 0.105, 0.88, frontZ + 0.155], [side * 0.105, 1.12, frontZ + 0.215], 0.029, 0.029, 10);
      fTube('metal', [side * 0.065, 1.075, frontZ + 0.19], [side * 0.29, 1.145, -0.405], 0.015, 0.015, 8);
      fTube('metal', [side * 0.29, 1.145, -0.405], [side * D.bar.x, D.bar.y, D.bar.z], 0.015, 0.015, 8);
      fTube('rubber', [side * 0.29, D.bar.y - 0.002, D.bar.z + 0.02], [side * 0.38, D.bar.y, D.bar.z], 0.022, 0.022, 8);
      // Hand guards.
      fBox('dark', 0.045, 0.09, 0.15, [side * 0.392, D.bar.y + 0.015, D.bar.z - 0.03], [0.1, side * 0.12, side * 0.12]);
      fBox('accent', 0.012, 0.07, 0.12, [side * 0.412, D.bar.y + 0.02, D.bar.z - 0.035], [0.1, side * 0.12, side * 0.12]);
      // Fork guards.
      sfBox('accent', 0.045, 0.21, 0.065, [side * 0.135, D.rf + 0.12, frontZ + 0.028], [-0.2, 0, 0]);
    }
    sfTube('metal', [-0.135, D.rf, frontZ], [0.135, D.rf, frontZ], 0.018, 0.018, 8);
    fTube('dark', [-0.27, 1.095, -0.415], [0.27, 1.095, -0.415], 0.016, 0.016, 8);
    fBox('metal', 0.28, 0.034, 0.09, [0, 1.12, frontZ + 0.21], [0.17, 0, 0]);
    fBox('metal', 0.27, 0.034, 0.085, [0, 0.975, frontZ + 0.18], [0.17, 0, 0]);

    // Tall rally beak, low mudguard, round LED headlamp in a painted cowl.
    fLoft('paint', [
      { z: -0.875, halfWidth: 0.045, bottom: 0.70, top: 0.745 },
      { z: -0.72, halfWidth: 0.14, bottom: 0.73, top: 0.83 },
      { z: -0.52, halfWidth: 0.20, bottom: 0.70, top: 0.82 },
      { z: -0.40, halfWidth: 0.13, bottom: 0.70, top: 0.80 },
    ]);
    fBox('paint', 0.26, 0.24, 0.13, [0, 0.965, -0.655], [0.12, 0, 0]);
    fBox('dark', 0.20, 0.16, 0.07, [0, 0.96, -0.71], [0.12, 0, 0]);
    for (const side of [-1, 1]) {
      fBox('paint', 0.04, 0.25, 0.20, [side * 0.155, 0.94, -0.635], [0.1, side * 0.15, side * -0.08]);
      fBox('dark', 0.055, 0.09, 0.13, [side * 0.16, 0.81, -0.63], [0.1, side * 0.15, 0]);
    }
    const screen = addFrontMesh(createScreenGeometry(0.32, 0.34, 0.72, 0.055), mats.glass, [0, 1.045, -0.655], [0.3, 0, 0]);
    screen.renderOrder = 2;
    sfArc('dark', D.rf + 0.036, 0.028, 1.6, Math.PI / 2 - 0.8, [0, D.rf + 0.005, frontZ], 2.6);
    sfBox('accent', 0.04, 0.10, 0.055, [0.085, D.rf + 0.02, frontZ + 0.11], [-0.3, 0, 0]);

    // Tubular steel cradle frame and subframe with pannier rails.
    for (const side of [-1, 1]) {
      rail([side * 0.10, 0.94, -0.50], [side * 0.15, 0.64, -0.30], 0.026, 0.026, b, 'dark', 7);
      rail([side * 0.15, 0.64, -0.30], [side * 0.145, 0.30, -0.10], 0.026, 0.026, b, 'dark', 7);
      rail([side * 0.145, 0.30, -0.10], [side * 0.14, 0.37, 0.27], 0.026, 0.026, b, 'dark', 7);
      rail([side * 0.12, 0.76, 0.20], [side * 0.125, 0.78, 0.72], 0.024, 0.024, b, 'dark', 6);
      rail([side * 0.14, 0.38, 0.25], [side * 0.125, 0.72, 0.66], 0.020, 0.020, b, 'dark', 6);
      // Pannier frames and rear rack stays.
      rail([side * 0.19, 0.62, 0.52], [side * 0.21, 0.80, 0.86], 0.013, 0.013, b, 'metal', 6);
      rail([side * 0.21, 0.80, 0.86], [side * 0.15, 0.83, 1.02], 0.013, 0.013, b, 'metal', 6);
      rail([side * 0.19, 0.62, 0.52], [side * 0.12, 0.70, 0.30], 0.012, 0.012, b, 'metal', 6);
    }
    b.dark.push(tube([0, 0.93, -0.50], [0, 0.37, -0.26], 0.028, 0.028, 8));
    b.dark.push(tube([-0.15, 0.64, -0.30], [0.15, 0.64, -0.30], 0.02, 0.02, 7));
    // Swingarm, chain and rear monoshock.
    for (const side of [-1, 1]) {
      rail([side * 0.14, 0.37, 0.26], [side * 0.135, 0.335, rearZ], 0.042, 0.06, b, 'dark', 8);
    }
    b.dark.push(tube([-0.14, 0.36, 0.27], [0.14, 0.36, 0.27], 0.026, 0.026, 8));
    b.gold.push(tube([-0.115, 0.42, 0.26], [-0.075, 0.34, rearZ], 0.011, 0.011, 6));
    b.gold.push(tube([-0.115, 0.49, 0.26], [-0.075, 0.41, rearZ], 0.009, 0.009, 6));
    b.accent.push(tube([0, 0.40, 0.43], [0, 0.72, 0.24], 0.032, 0.032, 8));
    coilSpring([0, 0.47, 0.38], [0, 0.69, 0.26], 6, 0.048, 0.009, b, 'gold');
    b.metal.push(box(0.09, 0.07, 0.10, [0, 0.50, 0.47]));

    // Long-stroke single with cooling fins and sump guard.
    b.engine.push(box(0.29, 0.33, 0.40, [0, 0.46, 0.04]));
    b.engine.push(box(0.22, 0.22, 0.22, [0, 0.66, -0.075], [0.17, 0, 0]));
    for (let i = 0; i < 5; i++) {
      b.metal.push(box(0.26, 0.014, 0.25, [0, 0.60 + i * 0.036, -0.092 - i * 0.007], [0.17, 0, 0]));
    }
    b.metal.push(box(0.20, 0.045, 0.20, [0, 0.79, -0.115], [0.17, 0, 0]));
    for (const side of [-1, 1]) {
      b.metal.push(cylinder(0.115, 0.125, 0.04, [side * 0.165, 0.45, 0.09], [0, 0, Math.PI / 2]));
      b.accent.push(cylinder(0.055, 0.055, 0.045, [side * 0.17, 0.45, 0.09], [0, 0, Math.PI / 2]));
    }
    b.dark.push(box(0.30, 0.025, 0.38, [0, 0.285, 0.02]));
    b.metal.push(tube([-0.17, 0.30, -0.22], [0.17, 0.30, -0.22], 0.016, 0.016, 7));

    // Tall sculpted tank with knee recess and tubular tank guards.
    b.paint.push(loft([
      { z: -0.36, halfWidth: 0.12, bottom: 0.78, top: 0.90 },
      { z: -0.26, halfWidth: 0.185, bottom: 0.80, top: 0.995 },
      { z: -0.02, halfWidth: 0.205, bottom: 0.80, top: 1.02 },
      { z: 0.16, halfWidth: 0.155, bottom: 0.82, top: 0.95 },
      { z: 0.24, halfWidth: 0.10, bottom: 0.82, top: 0.89 },
    ]));
    for (const side of [-1, 1]) {
      b.accent.push(box(0.014, 0.06, 0.33, [side * 0.202, 0.92, -0.105], [0.06, 0, side * -0.07]));
      b.dark.push(box(0.035, 0.16, 0.17, [side * 0.19, 0.875, 0.075], [0.05, 0, side * -0.05]));
      // Crash / tank guards.
      b.metal.push(tube([side * 0.17, 0.92, -0.30], [side * 0.235, 0.86, -0.18], 0.014, 0.014, 7));
      b.metal.push(tube([side * 0.235, 0.86, -0.18], [side * 0.225, 0.72, -0.10], 0.014, 0.014, 7));
      b.metal.push(tube([side * 0.225, 0.72, -0.10], [side * 0.17, 0.74, -0.26], 0.014, 0.014, 7));
    }
    b.metal.push(cylinder(0.04, 0.04, 0.025, [0, 1.02, -0.02]));

    // Stepped seat, luggage rack and tail.
    b.seat.push(loft([
      { z: 0.23, halfWidth: 0.135, bottom: 0.80, top: 0.845 },
      { z: 0.46, halfWidth: 0.145, bottom: 0.80, top: 0.875 },
      { z: 0.70, halfWidth: 0.14, bottom: 0.80, top: 0.865 },
      { z: 0.82, halfWidth: 0.11, bottom: 0.80, top: 0.85 },
    ]));
    b.paint.push(loft([
      { z: 0.50, halfWidth: 0.145, bottom: 0.72, top: 0.81 },
      { z: 0.84, halfWidth: 0.13, bottom: 0.73, top: 0.82 },
      { z: 0.98, halfWidth: 0.09, bottom: 0.75, top: 0.80 },
    ]));
    b.metal.push(box(0.34, 0.025, 0.28, [0, 0.84, 0.945]));
    b.dark.push(box(0.30, 0.018, 0.025, [0, 0.815, 1.075]));
    b.metal.push(tube([-0.17, 0.84, 0.82], [-0.17, 0.84, 1.075], 0.012, 0.012, 6));
    b.metal.push(tube([0.17, 0.84, 0.82], [0.17, 0.84, 1.075], 0.012, 0.012, 6));
    rsArc('dark', D.rr + 0.05, 0.028, 1.6, Math.PI / 2 - 0.8, [0, D.rr, rearZ], 2.5);
    b.dark.push(tube([-0.13, 0.54, 0.94], [-0.13, 0.81, 0.94], 0.012, 0.012, 6));
    b.dark.push(tube([0.13, 0.54, 0.94], [0.13, 0.81, 0.94], 0.012, 0.012, 6));

    // High-mount exhaust on the right with a heat shield.
    b.metal.push(tube([0.12, 0.50, -0.20], [0.17, 0.31, -0.16], 0.03, 0.03, 8));
    b.metal.push(tube([0.17, 0.31, -0.16], [0.19, 0.30, 0.12], 0.03, 0.03, 8));
    b.metal.push(tube([0.19, 0.30, 0.12], [0.235, 0.47, 0.44], 0.038, 0.045, 8));
    b.metal.push(tube([0.235, 0.47, 0.44], [0.265, 0.63, 0.78], 0.058, 0.052, 10));
    b.accent.push(tube([0.238, 0.475, 0.46], [0.258, 0.60, 0.71], 0.065, 0.06, 10));
    b.dark.push(tube([0.265, 0.63, 0.78], [0.27, 0.65, 0.825], 0.042, 0.045, 8));
    b.metal.push(tube([0.18, 0.52, 0.35], [0.22, 0.48, 0.36], 0.012, 0.012, 6));
    D.headlightShape = 'led';
    D.dash = [0, 1.195, -0.465];
    D.indFront = [0.17, 0.93, -0.63];
    D.indRear = [0.17, 0.785, 0.955];
  } else if (style === 'classic') {
    // ---- Royal Enfield Classic 350: chrome, spokes and a thumping single --
    for (const side of [-1, 1]) {
      sfTube('dark', [side * 0.092, D.rf, frontZ], [side * 0.092, 0.55, frontZ + 0.085], 0.031, 0.035, 10);
      sfTube('metal', [side * 0.092, 0.55, frontZ + 0.085], [side * 0.092, 0.955, frontZ + 0.175], 0.024, 0.024, 10);
      coilSpring([side * 0.092, 0.555, fz(frontZ + 0.086)], [side * 0.092, 0.685, fz(frontZ + 0.119)], 4, 0.038, 0.007, sf, 'rubber');
      sfBox('accent', 0.035, 0.095, 0.05, [side * 0.088, D.rf + 0.035, frontZ + 0.105], [-0.35, 0, 0]);
      fTube('metal', [side * 0.075, 0.94, frontZ + 0.17], [side * 0.20, 1.005, -0.49], 0.016, 0.016, 8);
      fTube('metal', [side * 0.20, 1.005, -0.49], [side * D.bar.x, D.bar.y, D.bar.z], 0.016, 0.016, 8);
      fTube('rubber', [side * 0.245, D.bar.y - 0.002, D.bar.z + 0.022], [side * (D.bar.x + 0.018), D.bar.y, D.bar.z + 0.002], 0.023, 0.023, 8);
      fTube('metal', [side * (D.bar.x + 0.012), D.bar.y, D.bar.z + 0.002], [side * (D.bar.x + 0.04), D.bar.y, D.bar.z + 0.002], 0.018, 0.018, 7);
    }
    sfTube('metal', [-0.125, D.rf, frontZ], [0.125, D.rf, frontZ], 0.018, 0.018, 8);
    fBox('metal', 0.25, 0.032, 0.085, [0, 0.955, frontZ + 0.175], [0.22, 0, 0]);
    fBox('metal', 0.245, 0.03, 0.08, [0, 0.805, frontZ + 0.143], [0.22, 0, 0]);
    fCyl('metal', 0.032, 0.032, 0.03, [0, 0.985, frontZ + 0.18], [0.22, 0, 0], 10);
    fBox('metal', 0.17, 0.035, 0.06, [0, 0.98, frontZ + 0.185], [0.22, 0, 0]);

    // Chrome headlamp nacelle with a small peak.
    fCyl('metal', 0.10, 0.085, 0.15, [0, D.headlight[1], D.headlight[2] + 0.115], [Math.PI / 2, 0, 0], 20);
    fBox('metal', 0.19, 0.026, 0.11, [0, D.headlight[1] + 0.095, D.headlight[2] + 0.07], [0.18, 0, 0]);
    fCyl('metal', 0.075, 0.07, 0.065, [0, D.headlight[1] + 0.105, D.headlight[2] + 0.175], [Math.PI / 2 - 0.4, 0, 0], 18);
    // Deep chrome mudguard with stays.
    sfArc('metal', D.rf + 0.052, 0.048, 2.42, Math.PI / 2 - 1.21, [0, D.rf, frontZ], 2.3);
    sfTube('metal', [-0.09, D.rf + 0.22, frontZ + 0.18], [-0.10, D.rf + 0.02, frontZ + 0.02], 0.009, 0.009, 6);
    sfTube('metal', [0.09, D.rf + 0.22, frontZ + 0.18], [0.10, D.rf + 0.02, frontZ + 0.02], 0.009, 0.009, 6);

    // Single downtube frame with twin seat rails.
    b.dark.push(tube([0, 0.92, frontZ + 0.17], [0, 0.30, -0.13], 0.027, 0.027, 8));
    b.dark.push(tube([0, 0.30, -0.13], [0, 0.29, 0.20], 0.027, 0.027, 8));
    b.dark.push(tube([0, 0.83, frontZ + 0.16], [0, 0.755, 0.18], 0.025, 0.025, 8));
    for (const side of [-1, 1]) {
      rail([side * 0.12, 0.62, 0.12], [side * 0.135, 0.755, 0.22], 0.022, 0.022, b, 'dark', 6);
      rail([side * 0.135, 0.755, 0.22], [side * 0.135, 0.765, 0.74], 0.022, 0.022, b, 'dark', 6);
      rail([side * 0.135, 0.36, 0.22], [side * 0.13, 0.72, 0.58], 0.019, 0.019, b, 'dark', 6);
      rail([side * 0.13, 0.36, 0.22], [side * 0.13, 0.335, rearZ], 0.033, 0.045, b, 'dark', 7);
    }
    b.dark.push(tube([-0.13, 0.36, 0.23], [0.13, 0.36, 0.23], 0.024, 0.024, 8));
    b.gold.push(tube([-0.125, 0.41, 0.23], [-0.07, 0.34, rearZ], 0.011, 0.011, 6));
    b.gold.push(tube([-0.125, 0.48, 0.23], [-0.07, 0.40, rearZ], 0.009, 0.009, 6));
    b.dark.push(box(0.025, 0.04, 0.48, [-0.115, 0.44, 0.47], [0.08, 0, 0]));

    // Twin rear shock absorbers with exposed chrome springs.
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.145, 0.345, rearZ - 0.015], [side * 0.15, 0.72, 0.53], 0.016, 0.016, 7));
      coilSpring([side * 0.145, 0.40, rearZ - 0.06], [side * 0.149, 0.68, 0.57], 7, 0.033, 0.007, b, 'metal');
      b.dark.push(cylinder(0.036, 0.036, 0.12, [side * 0.146, 0.38, rearZ - 0.04], [0.56, 0, 0], 10));
      b.dark.push(cylinder(0.036, 0.036, 0.10, [side * 0.149, 0.69, 0.56], [0.56, 0, 0], 10));
    }

    // Long-stroke engine with cooling fins, polished cases and kick lever.
    b.engine.push(box(0.28, 0.20, 0.40, [0, 0.37, 0.06]));
    b.engine.push(box(0.20, 0.25, 0.20, [0, 0.585, -0.035], [0.08, 0, 0]));
    for (let i = 0; i < 6; i++) {
      b.metal.push(box(0.245, 0.011, 0.23, [0, 0.50 + i * 0.032, -0.043 - i * 0.0025], [0.08, 0, 0]));
    }
    b.metal.push(box(0.225, 0.045, 0.22, [0, 0.702, -0.057], [0.08, 0, 0]));
    b.metal.push(cylinder(0.015, 0.015, 0.035, [0.056, 0.742, -0.06], [0, 0, 0], 8));
    b.metal.push(cylinder(0.015, 0.015, 0.035, [-0.056, 0.742, -0.06], [0, 0, 0], 8));
    b.engine.push(cylinder(0.048, 0.048, 0.03, [0.056, 0.762, -0.06], [0, 0, 0], 10));
    b.engine.push(cylinder(0.048, 0.048, 0.03, [-0.056, 0.762, -0.06], [0, 0, 0], 10));
    b.metal.push(cylinder(0.108, 0.118, 0.04, [0.16, 0.37, 0.10], [0, 0, Math.PI / 2], 18));
    b.accent.push(cylinder(0.052, 0.052, 0.045, [0.168, 0.37, 0.10], [0, 0, Math.PI / 2], 16));
    b.metal.push(cylinder(0.10, 0.105, 0.04, [-0.16, 0.38, 0.10], [0, 0, Math.PI / 2], 18));
    b.metal.push(tube([0.185, 0.40, 0.14], [0.215, 0.34, 0.28], 0.012, 0.012, 6));
    b.rubber.push(tube([0.215, 0.34, 0.28], [0.225, 0.34, 0.37], 0.017, 0.017, 6));
    b.dark.push(tube([-0.18, 0.39, 0.02], [-0.24, 0.32, 0.14], 0.013, 0.013, 6));

    // Teardrop tank, knee pads and badges.
    b.paint.push(loft([
      { z: -0.38, halfWidth: 0.105, bottom: 0.74, top: 0.83 },
      { z: -0.28, halfWidth: 0.17, bottom: 0.74, top: 0.92 },
      { z: -0.08, halfWidth: 0.20, bottom: 0.74, top: 0.935 },
      { z: 0.12, halfWidth: 0.16, bottom: 0.75, top: 0.89 },
      { z: 0.22, halfWidth: 0.075, bottom: 0.76, top: 0.82 },
    ]));
    for (const side of [-1, 1]) {
      b.dark.push(box(0.032, 0.115, 0.17, [side * 0.192, 0.805, 0.015], [0, 0, side * -0.08]));
      b.accent.push(sphere(0.03, [side * 0.202, 0.855, -0.12], [0.35, 1, 1.1]));
      b.accent.push(box(0.018, 0.032, 0.36, [side * 0.176, 0.775, -0.085], [0.02, 0, side * -0.07]));
    }
    b.metal.push(cylinder(0.04, 0.04, 0.024, [0, 0.938, -0.06], [0, 0, 0], 14));

    // Painted side boxes, long sprung seat and chrome grab rail.
    for (const side of [-1, 1]) {
      b.paint.push(box(0.055, 0.145, 0.27, [side * 0.15, 0.675, 0.30], [0.06, 0, side * -0.05]));
      b.accent.push(box(0.06, 0.018, 0.22, [side * 0.152, 0.73, 0.30], [0.06, 0, side * -0.05]));
    }
    b.seat.push(loft([
      { z: 0.20, halfWidth: 0.13, bottom: 0.765, top: 0.79 },
      { z: 0.40, halfWidth: 0.14, bottom: 0.755, top: 0.80 },
      { z: 0.62, halfWidth: 0.135, bottom: 0.745, top: 0.795 },
      { z: 0.79, halfWidth: 0.105, bottom: 0.76, top: 0.805 },
    ]));
    for (let i = 0; i < 5; i++) {
      b.dark.push(box(0.165, 0.012, 0.022, [0, 0.775 - i * 0.018, 0.785 - i * 0.012]));
    }
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.11, 0.72, 0.66], [side * 0.12, 0.74, 0.86], 0.013, 0.013, 7));
      b.metal.push(tube([side * 0.12, 0.74, 0.86], [side * 0.065, 0.745, 0.92], 0.013, 0.013, 7));
    }

    // Valanced chrome rear mudguard, tail lamp housing and stays.
    b.metal.push(fenderArc(D.rr + 0.055, 0.052, 1.65, -0.55, [0, D.rr, rearZ + 0.015], 2.35));
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.10, D.rr + 0.25, rearZ + 0.16], [side * 0.10, D.rr + 0.02, rearZ], 0.009, 0.009, 6));
    }
    b.metal.push(sphere(0.06, [D.tail[0], D.tail[1], D.tail[2] - 0.01], [1, 1, 1.3]));

    // Chrome header pipe and long peashooter silencer.
    b.metal.push(tube([0.10, 0.55, -0.20], [0.155, 0.30, -0.22], 0.028, 0.028, 8));
    b.metal.push(tube([0.155, 0.30, -0.22], [0.17, 0.265, 0.06], 0.028, 0.028, 8));
    b.metal.push(tube([0.17, 0.265, 0.06], [0.20, 0.30, 0.36], 0.03, 0.033, 8));
    b.metal.push(tube([0.20, 0.30, 0.36], [0.225, 0.34, 0.54], 0.052, 0.048, 10));
    b.metal.push(tube([0.225, 0.34, 0.54], [0.238, 0.385, 1.01], 0.046, 0.058, 12));
    b.metal.push(cylinder(0.058, 0.052, 0.075, [0.238, 0.385, 1.0], [Math.PI / 2 - 0.1, 0, 0], 12));
    b.dark.push(cylinder(0.043, 0.043, 0.01, [0.238, 0.385, 1.04], [Math.PI / 2 - 0.1, 0, 0], 12));
    b.metal.push(tube([0.20, 0.30, 0.36], [0.12, 0.32, 0.24], 0.016, 0.016, 6));
    D.headlightShape = 'round';
    D.dash = [0, 1.04, -0.48];
    D.indFront = [0.19, D.headlight[1] - 0.045, D.headlight[2] + 0.12];
    D.indRear = [0.19, D.tail[1] - 0.01, D.tail[2] - 0.07];
  } else if (style === 'bullet') {
    // ---- Royal Enfield Bullet 350: heritage roadster, sprung saddle --------
    for (const side of [-1, 1]) {
      sfTube('dark', [side * 0.092, D.rf, frontZ], [side * 0.092, 0.54, frontZ + 0.083], 0.031, 0.035, 10);
      sfTube('metal', [side * 0.092, 0.54, frontZ + 0.083], [side * 0.092, 0.965, frontZ + 0.178], 0.024, 0.024, 10);
      coilSpring([side * 0.092, 0.54, fz(frontZ + 0.083)], [side * 0.092, 0.66, fz(frontZ + 0.114)], 4, 0.038, 0.007, sf, 'rubber');
      sfBox('accent', 0.035, 0.095, 0.05, [side * 0.088, D.rf + 0.035, frontZ + 0.105], [-0.35, 0, 0]);
      fTube('metal', [side * 0.075, 0.948, frontZ + 0.172], [side * 0.21, 1.02, -0.485], 0.016, 0.016, 8);
      fTube('metal', [side * 0.21, 1.02, -0.485], [side * D.bar.x, D.bar.y, D.bar.z], 0.016, 0.016, 8);
      fTube('rubber', [side * 0.25, D.bar.y - 0.002, D.bar.z + 0.022], [side * (D.bar.x + 0.02), D.bar.y, D.bar.z + 0.002], 0.024, 0.024, 8);
      fTube('metal', [side * (D.bar.x + 0.015), D.bar.y, D.bar.z + 0.002], [side * (D.bar.x + 0.042), D.bar.y, D.bar.z + 0.002], 0.018, 0.018, 7);
    }
    sfTube('metal', [-0.125, D.rf, frontZ], [0.125, D.rf, frontZ], 0.018, 0.018, 8);
    fBox('metal', 0.255, 0.032, 0.085, [0, 0.965, frontZ + 0.178], [0.22, 0, 0]);
    fBox('metal', 0.25, 0.03, 0.08, [0, 0.81, frontZ + 0.145], [0.22, 0, 0]);
    fBox('metal', 0.18, 0.036, 0.07, [0, 0.995, frontZ + 0.186], [0.22, 0, 0]);

    // Casquette headlamp: chrome nacelle with a hooded peak above the lens.
    fCyl('metal', 0.098, 0.088, 0.14, [0, D.headlight[1], D.headlight[2] + 0.115], [Math.PI / 2, 0, 0], 20);
    fBox('metal', 0.20, 0.03, 0.12, [0, D.headlight[1] + 0.095, D.headlight[2] + 0.06], [0.2, 0, 0]);
    fBox('gold', 0.022, 0.022, 0.10, [0, D.headlight[1] + 0.112, D.headlight[2] + 0.038], [0.2, 0, 0]);
    fCyl('metal', 0.07, 0.066, 0.06, [0, D.headlight[1] + 0.10, D.headlight[2] + 0.165], [Math.PI / 2 - 0.4, 0, 0], 16);
    // Deep valanced mudguards.
    sfArc('metal', D.rf + 0.058, 0.052, 2.62, Math.PI / 2 - 1.31, [0, D.rf, frontZ], 2.45);
    sfTube('metal', [-0.095, D.rf + 0.22, frontZ + 0.19], [-0.10, D.rf + 0.02, frontZ + 0.02], 0.009, 0.009, 6);
    sfTube('metal', [0.095, D.rf + 0.22, frontZ + 0.19], [0.10, D.rf + 0.02, frontZ + 0.02], 0.009, 0.009, 6);
    sfArc('gold', D.rf + 0.107, 0.007, 1.9, Math.PI / 2 - 0.95, [0, D.rf, frontZ], 2.2);

    // Heavy cradle frame with twin downtubes and a longer subframe.
    for (const side of [-1, 1]) {
      rail([side * 0.065, 0.92, frontZ + 0.16], [side * 0.12, 0.56, -0.27], 0.024, 0.024, b, 'dark', 7);
      rail([side * 0.12, 0.56, -0.27], [side * 0.125, 0.27, -0.08], 0.024, 0.024, b, 'dark', 7);
      rail([side * 0.125, 0.27, -0.08], [side * 0.135, 0.36, 0.23], 0.024, 0.024, b, 'dark', 7);
      rail([side * 0.13, 0.735, 0.20], [side * 0.135, 0.75, 0.80], 0.022, 0.022, b, 'dark', 6);
      rail([side * 0.135, 0.36, 0.22], [side * 0.13, 0.70, 0.62], 0.019, 0.019, b, 'dark', 6);
      rail([side * 0.13, 0.36, 0.22], [side * 0.13, 0.335, rearZ], 0.033, 0.045, b, 'dark', 7);
    }
    b.dark.push(tube([0, 0.82, frontZ + 0.16], [0, 0.75, 0.18], 0.026, 0.026, 8));
    b.dark.push(tube([-0.13, 0.36, 0.23], [0.13, 0.36, 0.23], 0.024, 0.024, 8));
    b.gold.push(tube([-0.125, 0.41, 0.23], [-0.07, 0.345, rearZ], 0.011, 0.011, 6));
    b.gold.push(tube([-0.125, 0.48, 0.23], [-0.07, 0.405, rearZ], 0.009, 0.009, 6));
    b.dark.push(box(0.025, 0.04, 0.48, [-0.115, 0.44, 0.47], [0.08, 0, 0]));

    // Heavier twin rear shocks with gold springs.
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.145, 0.34, rearZ - 0.01], [side * 0.15, 0.725, 0.53], 0.016, 0.016, 7));
      coilSpring([side * 0.145, 0.40, rearZ - 0.055], [side * 0.149, 0.685, 0.57], 7, 0.034, 0.0075, b, 'gold');
      b.dark.push(cylinder(0.037, 0.037, 0.13, [side * 0.146, 0.38, rearZ - 0.04], [0.56, 0, 0], 10));
    }

    // Tall long-stroke engine, polished cases, carburettor and kickstart.
    b.engine.push(box(0.275, 0.20, 0.42, [0, 0.37, 0.06]));
    b.engine.push(box(0.195, 0.275, 0.20, [0, 0.60, -0.04], [0.07, 0, 0]));
    for (let i = 0; i < 7; i++) {
      b.dark.push(box(0.24, 0.010, 0.225, [0, 0.50 + i * 0.031, -0.046 - i * 0.0022], [0.07, 0, 0]));
    }
    b.metal.push(box(0.225, 0.05, 0.22, [0, 0.725, -0.055], [0.07, 0, 0]));
    b.metal.push(cylinder(0.052, 0.052, 0.03, [0.056, 0.762, -0.06], [], 10));
    b.metal.push(cylinder(0.052, 0.052, 0.03, [-0.056, 0.762, -0.06], [], 10));
    b.metal.push(cylinder(0.112, 0.122, 0.04, [0.16, 0.37, 0.10], [0, 0, Math.PI / 2], 18));
    b.gold.push(cylinder(0.054, 0.054, 0.045, [0.168, 0.37, 0.10], [0, 0, Math.PI / 2], 16));
    b.metal.push(sphere(0.105, [-0.16, 0.38, 0.10], [0.45, 1.05, 1.25]));
    b.metal.push(cylinder(0.028, 0.03, 0.08, [0, 0.59, -0.18], [Math.PI / 2, 0, 0], 10));
    b.dark.push(box(0.09, 0.08, 0.12, [0, 0.60, -0.25]));
    b.dark.push(tube([-0.18, 0.39, 0.0], [-0.25, 0.31, 0.13], 0.013, 0.013, 6));
    b.rubber.push(tube([-0.25, 0.31, 0.13], [-0.26, 0.31, 0.23], 0.018, 0.018, 6));

    // Rounded tank with gold pinstripes, knee pads and a locking filler cap.
    b.paint.push(loft([
      { z: -0.37, halfWidth: 0.10, bottom: 0.74, top: 0.83 },
      { z: -0.27, halfWidth: 0.17, bottom: 0.74, top: 0.925 },
      { z: -0.08, halfWidth: 0.20, bottom: 0.74, top: 0.94 },
      { z: 0.11, halfWidth: 0.17, bottom: 0.75, top: 0.90 },
      { z: 0.21, halfWidth: 0.08, bottom: 0.76, top: 0.83 },
    ]));
    for (const side of [-1, 1]) {
      b.gold.push(box(0.012, 0.014, 0.44, [side * 0.188, 0.875, -0.08], [0.035, 0, side * -0.06]));
      b.gold.push(box(0.012, 0.012, 0.39, [side * 0.195, 0.81, -0.08], [0.02, 0, side * -0.08]));
      b.dark.push(box(0.034, 0.12, 0.17, [side * 0.193, 0.80, 0.02], [0, 0, side * -0.08]));
      b.gold.push(sphere(0.032, [side * 0.204, 0.855, -0.13], [0.32, 1, 1.15]));
    }
    b.metal.push(cylinder(0.042, 0.042, 0.03, [0, 0.943, -0.07], [], 14));

    // Solo sprung saddle, separate pillion pad, springs and chrome grab rail.
    b.seat.push(loft([
      { z: 0.15, halfWidth: 0.12, bottom: 0.775, top: 0.80 },
      { z: 0.30, halfWidth: 0.15, bottom: 0.76, top: 0.805 },
      { z: 0.48, halfWidth: 0.15, bottom: 0.755, top: 0.81 },
      { z: 0.58, halfWidth: 0.09, bottom: 0.77, top: 0.81 },
    ]));
    b.seat.push(loft([
      { z: 0.64, halfWidth: 0.085, bottom: 0.79, top: 0.845 },
      { z: 0.74, halfWidth: 0.105, bottom: 0.79, top: 0.855 },
      { z: 0.84, halfWidth: 0.085, bottom: 0.80, top: 0.845 },
    ]));
    for (const side of [-1, 1]) {
      coilSpring([side * 0.095, 0.68, 0.52], [side * 0.095, 0.765, 0.52], 5, 0.03, 0.007, b, 'metal');
      coilSpring([side * 0.07, 0.76, 0.72], [side * 0.07, 0.80, 0.72], 3, 0.024, 0.006, b, 'metal');
      b.metal.push(tube([side * 0.10, 0.70, 0.62], [side * 0.11, 0.74, 0.86], 0.013, 0.013, 7));
      b.metal.push(tube([side * 0.11, 0.74, 0.86], [side * 0.06, 0.75, 0.93], 0.013, 0.013, 7));
    }

    // Valanced rear mudguard with chrome tail lamp and a gold coachline.
    b.metal.push(fenderArc(D.rr + 0.064, 0.055, 1.8, -0.6, [0, D.rr, rearZ + 0.01], 2.4));
    b.gold.push(fenderArc(D.rr + 0.116, 0.008, 1.6, -0.52, [0, D.rr, rearZ + 0.01], 2.3));
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.11, D.rr + 0.25, rearZ + 0.16], [side * 0.10, D.rr + 0.02, rearZ], 0.009, 0.009, 6));
    }
    b.metal.push(sphere(0.062, [D.tail[0], D.tail[1], D.tail[2] - 0.01], [1, 1, 1.25]));
    b.metal.push(box(0.11, 0.022, 0.02, [0, 0.745, 0.985]));

    // Long chrome exhaust with a fishtail megaphone and heat shield.
    b.metal.push(tube([0.10, 0.56, -0.20], [0.155, 0.30, -0.23], 0.029, 0.029, 8));
    b.metal.push(tube([0.155, 0.30, -0.23], [0.17, 0.26, 0.05], 0.029, 0.029, 8));
    b.metal.push(tube([0.17, 0.26, 0.05], [0.20, 0.295, 0.37], 0.03, 0.034, 8));
    b.metal.push(tube([0.20, 0.295, 0.37], [0.222, 0.33, 0.55], 0.072, 0.058, 12));
    b.metal.push(tube([0.222, 0.33, 0.55], [0.235, 0.365, 0.92], 0.046, 0.07, 12));
    b.metal.push(cylinder(0.07, 0.044, 0.10, [0.24, 0.385, 1.07], [Math.PI / 2 - 0.08, 0, 0], 12));
    b.dark.push(cylinder(0.038, 0.038, 0.01, [0.24, 0.392, 1.125], [Math.PI / 2 - 0.08, 0, 0], 12));
    b.gold.push(box(0.035, 0.022, 0.22, [0.195, 0.36, 0.68], [0.08, 0, 0]));
    b.metal.push(tube([0.20, 0.295, 0.37], [0.12, 0.32, 0.24], 0.016, 0.016, 6));
    D.headlightShape = 'round';
    D.dash = [0, 1.02, -0.48];
    D.indFront = [0.19, D.headlight[1] - 0.045, D.headlight[2] + 0.12];
    D.indRear = [0.19, D.tail[1] - 0.01, D.tail[2] - 0.07];
  } else if (style === 'hunter') {
    // ---- Royal Enfield Hunter 350: compact neo-retro roadster --------------
    for (const side of [-1, 1]) {
      sfTube('dark', [side * 0.098, D.rf, frontZ], [side * 0.098, 0.55, frontZ + 0.078], 0.032, 0.035, 10);
      sfTube('metal', [side * 0.098, 0.55, frontZ + 0.078], [side * 0.098, 0.91, frontZ + 0.166], 0.025, 0.025, 10);
      sfTube('dark', [side * 0.098, 0.55, frontZ + 0.078], [side * 0.098, 0.70, frontZ + 0.113], 0.039, 0.036, 10);
      sfBox('accent', 0.036, 0.10, 0.055, [side * 0.09, D.rf + 0.035, frontZ + 0.104], [-0.35, 0, 0]);
      fTube('metal', [side * 0.07, 0.90, frontZ + 0.164], [side * 0.24, 1.04, -0.47], 0.016, 0.016, 8);
      fTube('metal', [side * 0.24, 1.04, -0.47], [side * D.bar.x, D.bar.y, D.bar.z], 0.016, 0.016, 8);
      fTube('rubber', [side * 0.25, D.bar.y - 0.002, D.bar.z + 0.022], [side * (D.bar.x + 0.015), D.bar.y, D.bar.z + 0.002], 0.024, 0.024, 8);
      fTube('metal', [side * (D.bar.x + 0.012), D.bar.y, D.bar.z + 0.002], [side * (D.bar.x + 0.04), D.bar.y, D.bar.z + 0.002], 0.018, 0.018, 7);
    }
    sfTube('metal', [-0.13, D.rf, frontZ], [0.13, D.rf, frontZ], 0.018, 0.018, 8);
    fBox('metal', 0.26, 0.034, 0.085, [0, 0.91, frontZ + 0.166], [0.22, 0, 0]);
    fBox('dark', 0.25, 0.032, 0.08, [0, 0.77, frontZ + 0.136], [0.22, 0, 0]);
    fBox('metal', 0.18, 0.036, 0.07, [0, 0.945, frontZ + 0.176], [0.22, 0, 0]);

    // Round LED headlamp in a dark alloy housing with a small flyscreen.
    fCyl('dark', 0.098, 0.086, 0.11, [0, D.headlight[1], D.headlight[2] + 0.075], [Math.PI / 2, 0, 0], 20);
    fBox('accent', 0.20, 0.18, 0.055, [0, D.headlight[1] + 0.035, D.headlight[2] + 0.11], [0.14, 0, 0]);
    const screen = addFrontMesh(createScreenGeometry(0.22, 0.13, 0.62, 0.035), mats.glass, [0, D.headlight[1] + 0.10, D.headlight[2] + 0.065], [0.36, 0, 0]);
    screen.renderOrder = 2;
    // Short painted front mudguard with a dark hugger inside it.
    sfArc('paint', D.rf + 0.042, 0.031, 1.85, Math.PI / 2 - 0.925, [0, D.rf, frontZ], 2.35);
    sfArc('dark', D.rf + 0.012, 0.016, 1.2, Math.PI / 2 - 0.6, [0, D.rf, frontZ], 2.2);

    // Compact tubular frame; the engine is a stressed member.
    b.dark.push(tube([0, 0.90, frontZ + 0.16], [0, 0.34, -0.19], 0.027, 0.027, 8));
    b.dark.push(tube([0, 0.34, -0.19], [0, 0.36, 0.22], 0.027, 0.027, 8));
    b.dark.push(tube([0, 0.83, frontZ + 0.17], [0, 0.74, 0.18], 0.025, 0.025, 8));
    for (const side of [-1, 1]) {
      rail([side * 0.12, 0.70, 0.10], [side * 0.13, 0.78, 0.24], 0.022, 0.022, b, 'dark', 6);
      rail([side * 0.13, 0.78, 0.24], [side * 0.11, 0.83, 0.62], 0.022, 0.022, b, 'dark', 6);
      rail([side * 0.13, 0.37, 0.22], [side * 0.12, 0.74, 0.58], 0.020, 0.020, b, 'dark', 6);
      rail([side * 0.13, 0.38, 0.22], [side * 0.13, 0.33, rearZ], 0.036, 0.048, b, 'dark', 7);
    }
    b.dark.push(tube([-0.13, 0.38, 0.23], [0.13, 0.38, 0.23], 0.026, 0.026, 8));
    b.gold.push(tube([-0.125, 0.43, 0.23], [-0.07, 0.335, rearZ], 0.011, 0.011, 6));
    b.gold.push(tube([-0.125, 0.50, 0.23], [-0.07, 0.40, rearZ], 0.009, 0.009, 6));
    b.dark.push(box(0.025, 0.042, 0.48, [-0.115, 0.46, 0.47], [0.08, 0, 0]));

    // Twin rear shocks with bright accent springs.
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.145, 0.34, rearZ - 0.01], [side * 0.15, 0.725, 0.54], 0.016, 0.016, 7));
      coilSpring([side * 0.145, 0.41, rearZ - 0.045], [side * 0.149, 0.685, 0.58], 6, 0.035, 0.008, b, 'accent');
      b.dark.push(cylinder(0.038, 0.038, 0.14, [side * 0.146, 0.39, rearZ - 0.03], [0.56, 0, 0], 10));
    }

    // Short-stroke J-series single with bronze-accented cases.
    b.engine.push(box(0.29, 0.34, 0.38, [0, 0.46, 0.04]));
    b.engine.push(box(0.21, 0.16, 0.20, [0, 0.685, -0.045], [0.22, 0, 0]));
    for (let i = 0; i < 3; i++) {
      b.dark.push(box(0.245, 0.012, 0.22, [0, 0.64 + i * 0.032, -0.058 - i * 0.012], [0.22, 0, 0]));
    }
    b.metal.push(box(0.22, 0.04, 0.21, [0, 0.755, -0.085], [0.22, 0, 0]));
    for (const side of [-1, 1]) {
      b.metal.push(cylinder(0.112, 0.12, 0.04, [side * 0.165, 0.44, 0.09], [0, 0, Math.PI / 2], 18));
      b.accent.push(cylinder(0.058, 0.058, 0.045, [side * 0.172, 0.44, 0.09], [0, 0, Math.PI / 2], 16));
    }
    b.dark.push(box(0.25, 0.028, 0.34, [0, 0.285, 0.04]));

    // Compact sculpted tank with an offset filler cap and accent graphics.
    b.paint.push(loft([
      { z: -0.35, halfWidth: 0.105, bottom: 0.76, top: 0.855 },
      { z: -0.25, halfWidth: 0.175, bottom: 0.76, top: 0.94 },
      { z: -0.02, halfWidth: 0.20, bottom: 0.76, top: 0.965 },
      { z: 0.14, halfWidth: 0.155, bottom: 0.77, top: 0.91 },
      { z: 0.21, halfWidth: 0.08, bottom: 0.78, top: 0.85 },
    ]));
    for (const side of [-1, 1]) {
      b.accent.push(box(0.014, 0.045, 0.28, [side * 0.197, 0.85, -0.085], [0.04, 0, side * -0.08]));
      b.dark.push(box(0.034, 0.125, 0.16, [side * 0.194, 0.815, 0.04], [0, 0, side * -0.08]));
      b.accent.push(box(0.018, 0.02, 0.38, [side * 0.178, 0.785, -0.07], [0.03, 0, side * -0.07]));
    }
    b.metal.push(cylinder(0.04, 0.04, 0.024, [-0.055, 0.97, -0.04], [], 14));

    // Compact side panels, short seat, upswept tail and LED rear lamp.
    for (const side of [-1, 1]) {
      b.dark.push(box(0.05, 0.14, 0.25, [side * 0.15, 0.675, 0.30], [0.08, 0, side * -0.05]));
      b.accent.push(box(0.056, 0.022, 0.20, [side * 0.151, 0.715, 0.31], [0.08, 0, side * -0.05]));
    }
    b.seat.push(loft([
      { z: 0.18, halfWidth: 0.12, bottom: 0.765, top: 0.80 },
      { z: 0.38, halfWidth: 0.135, bottom: 0.765, top: 0.80 },
      { z: 0.58, halfWidth: 0.115, bottom: 0.78, top: 0.83 },
      { z: 0.67, halfWidth: 0.075, bottom: 0.80, top: 0.85 },
    ]));
    b.paint.push(loft([
      { z: 0.54, halfWidth: 0.125, bottom: 0.72, top: 0.82 },
      { z: 0.74, halfWidth: 0.115, bottom: 0.75, top: 0.865 },
      { z: 0.88, halfWidth: 0.075, bottom: 0.785, top: 0.865 },
    ]));
    b.dark.push(loft([
      { z: 0.84, halfWidth: 0.07, bottom: 0.82, top: 0.885 },
      { z: 0.91, halfWidth: 0.05, bottom: 0.80, top: 0.885 },
      { z: 0.96, halfWidth: 0.02, bottom: 0.76, top: 0.86 },
    ]));
    b.dark.push(tube([0.0, 0.86, 0.88], [0.0, 0.74, 0.965], 0.011, 0.011, 6));
    rsArc('dark', D.rr + 0.05, 0.03, 1.8, Math.PI / 2 - 0.9, [0, D.rr, rearZ], 2.5);
    // Rear hugger stays.
    rsTube('dark', [-0.095, D.rr + 0.02, rearZ], [-0.115, D.rr + 0.19, rearZ - 0.19], 0.013, 0.013, 6);
    rsTube('dark', [0.095, D.rr + 0.02, rearZ], [0.115, D.rr + 0.19, rearZ - 0.19], 0.013, 0.013, 6);

    // Short black peashooter exhaust with a brushed tip.
    b.metal.push(tube([0.10, 0.52, -0.20], [0.155, 0.31, -0.19], 0.027, 0.027, 8));
    b.metal.push(tube([0.155, 0.31, -0.19], [0.17, 0.275, 0.08], 0.028, 0.028, 8));
    b.metal.push(tube([0.17, 0.275, 0.08], [0.205, 0.33, 0.34], 0.04, 0.035, 8));
    b.dark.push(tube([0.205, 0.33, 0.34], [0.225, 0.445, 0.79], 0.058, 0.048, 12));
    b.accent.push(tube([0.215, 0.38, 0.52], [0.225, 0.445, 0.79], 0.061, 0.058, 12));
    b.metal.push(tube([0.225, 0.445, 0.78], [0.227, 0.452, 0.83], 0.052, 0.05, 12));
    b.metal.push(tube([0.205, 0.33, 0.34], [0.12, 0.34, 0.24], 0.016, 0.016, 6));
    D.headlightShape = 'led';
    D.dash = [0, 1.01, -0.455];
    D.indFront = [0.165, D.headlight[1] - 0.045, D.headlight[2] + 0.11];
    D.indRear = [0.13, D.tail[1] - 0.045, D.tail[2] - 0.05];
  } else {
    // ---- Yamaha RX 100: featherweight two-stroke street classic -----------
    for (const side of [-1, 1]) {
      sfTube('dark', [side * 0.085, D.rf, frontZ], [side * 0.085, 0.52, frontZ + 0.078], 0.028, 0.032, 10);
      sfTube('metal', [side * 0.085, 0.52, frontZ + 0.078], [side * 0.085, 0.89, frontZ + 0.166], 0.022, 0.022, 10);
      coilSpring([side * 0.085, 0.525, fz(frontZ + 0.079)], [side * 0.085, 0.62, fz(frontZ + 0.104)], 3, 0.034, 0.006, sf, 'rubber');
      sfBox('accent', 0.032, 0.085, 0.045, [side * 0.082, D.rf + 0.03, frontZ + 0.10], [-0.35, 0, 0]);
      fTube('metal', [side * 0.065, 0.88, frontZ + 0.164], [side * 0.21, 0.985, -0.46], 0.015, 0.015, 8);
      fTube('metal', [side * 0.21, 0.985, -0.46], [side * D.bar.x, D.bar.y, D.bar.z], 0.015, 0.015, 8);
      fTube('rubber', [side * 0.245, D.bar.y - 0.002, D.bar.z + 0.02], [side * (D.bar.x + 0.015), D.bar.y, D.bar.z + 0.002], 0.021, 0.021, 8);
      fTube('metal', [side * (D.bar.x + 0.012), D.bar.y, D.bar.z + 0.002], [side * (D.bar.x + 0.035), D.bar.y, D.bar.z + 0.002], 0.016, 0.016, 7);
    }
    sfTube('metal', [-0.115, D.rf, frontZ], [0.115, D.rf, frontZ], 0.016, 0.016, 8);
    fTube('dark', [-0.24, D.bar.y - 0.035, -0.405], [0.24, D.bar.y - 0.035, -0.405], 0.016, 0.016, 8);
    fBox('metal', 0.22, 0.03, 0.075, [0, 0.89, frontZ + 0.166], [0.22, 0, 0]);
    fBox('dark', 0.21, 0.028, 0.07, [0, 0.77, frontZ + 0.14], [0.22, 0, 0]);

    // Small angular headlamp cowl with a rectangular lens and tinted visor.
    fBox('paint', 0.22, 0.135, 0.11, [0, D.headlight[1] + 0.02, D.headlight[2] + 0.085], [0.1, 0, 0]);
    const screen = addFrontMesh(createScreenGeometry(0.20, 0.085, 0.7, 0.025), mats.glass, [0, D.headlight[1] + 0.075, D.headlight[2] + 0.04], [0.55, 0, 0]);
    screen.renderOrder = 2;
    // Big chrome mudguards, a hallmark of the RX 100.
    sfArc('metal', D.rf + 0.05, 0.036, 2.5, Math.PI / 2 - 1.25, [0, D.rf, frontZ], 2.5);
    sfTube('metal', [-0.085, D.rf + 0.21, frontZ + 0.17], [-0.095, D.rf + 0.02, frontZ + 0.02], 0.008, 0.008, 6);
    sfTube('metal', [0.085, D.rf + 0.21, frontZ + 0.17], [0.095, D.rf + 0.02, frontZ + 0.02], 0.008, 0.008, 6);

    // Slim single-downtube frame and light subframe.
    b.dark.push(tube([0, 0.86, frontZ + 0.155], [0, 0.28, -0.15], 0.024, 0.024, 8));
    b.dark.push(tube([0, 0.28, -0.15], [0, 0.28, 0.18], 0.024, 0.024, 8));
    b.dark.push(tube([0, 0.80, frontZ + 0.16], [0, 0.72, 0.17], 0.023, 0.023, 8));
    for (const side of [-1, 1]) {
      rail([side * 0.10, 0.68, 0.12], [side * 0.115, 0.74, 0.24], 0.018, 0.018, b, 'dark', 6);
      rail([side * 0.115, 0.74, 0.24], [side * 0.115, 0.76, 0.78], 0.018, 0.018, b, 'dark', 6);
      rail([side * 0.115, 0.33, 0.20], [side * 0.115, 0.71, 0.60], 0.016, 0.016, b, 'dark', 6);
      rail([side * 0.12, 0.33, 0.20], [side * 0.12, 0.31, rearZ], 0.025, 0.034, b, 'dark', 7);
    }
    b.dark.push(tube([-0.12, 0.335, 0.21], [0.12, 0.335, 0.21], 0.02, 0.02, 8));
    b.gold.push(tube([-0.115, 0.38, 0.21], [-0.06, 0.315, rearZ], 0.009, 0.009, 6));
    b.gold.push(tube([-0.115, 0.44, 0.21], [-0.06, 0.375, rearZ], 0.007, 0.007, 6));
    b.dark.push(box(0.02, 0.035, 0.44, [-0.105, 0.41, 0.46], [0.08, 0, 0]));

    // Twin rear shocks with chrome springs.
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.125, 0.32, rearZ - 0.02], [side * 0.13, 0.715, 0.52], 0.014, 0.014, 7));
      coilSpring([side * 0.125, 0.38, rearZ - 0.065], [side * 0.129, 0.67, 0.555], 6, 0.029, 0.0065, b, 'metal');
    }

    // Compact finned two-stroke single; unfaired cases and light covers.
    b.engine.push(box(0.22, 0.23, 0.34, [0, 0.38, 0.04]));
    b.engine.push(box(0.16, 0.20, 0.16, [0, 0.555, -0.03], [0.12, 0, 0]));
    for (let i = 0; i < 5; i++) {
      b.metal.push(box(0.205, 0.010, 0.19, [0, 0.48 + i * 0.03, -0.035 - i * 0.004], [0.12, 0, 0]));
    }
    b.metal.push(box(0.18, 0.045, 0.18, [0, 0.675, -0.068], [0.12, 0, 0]));
    b.metal.push(cylinder(0.05, 0.05, 0.028, [0.035, 0.71, -0.075], [], 10));
    for (const side of [-1, 1]) {
      b.metal.push(cylinder(0.085, 0.09, 0.035, [side * 0.125, 0.37, 0.09], [0, 0, Math.PI / 2], 16));
      b.accent.push(cylinder(0.04, 0.04, 0.04, [side * 0.13, 0.37, 0.09], [0, 0, Math.PI / 2], 14));
    }
    b.metal.push(cylinder(0.034, 0.034, 0.07, [0, 0.55, -0.165], [Math.PI / 2, 0, 0], 10));
    b.dark.push(box(0.08, 0.065, 0.10, [0, 0.56, -0.225]));

    // Slim two-stroke tank with white graphics, badges and filler cap.
    b.paint.push(loft([
      { z: -0.36, halfWidth: 0.075, bottom: 0.72, top: 0.80 },
      { z: -0.26, halfWidth: 0.14, bottom: 0.71, top: 0.86 },
      { z: -0.02, halfWidth: 0.152, bottom: 0.71, top: 0.875 },
      { z: 0.12, halfWidth: 0.11, bottom: 0.72, top: 0.835 },
      { z: 0.18, halfWidth: 0.055, bottom: 0.73, top: 0.79 },
    ]));
    for (const side of [-1, 1]) {
      b.accent.push(box(0.012, 0.04, 0.30, [side * 0.151, 0.805, -0.075], [0.04, 0, side * -0.06]));
      b.accent.push(box(0.012, 0.02, 0.25, [side * 0.153, 0.765, -0.075], [0.02, 0, side * -0.06]));
      b.metal.push(sphere(0.024, [side * 0.156, 0.83, -0.15], [0.35, 1, 1.15]));
    }
    b.metal.push(cylinder(0.035, 0.035, 0.022, [0, 0.882, -0.03], [], 14));

    // Slim side covers, long flat bench seat, chrome grab rail.
    for (const side of [-1, 1]) {
      b.paint.push(box(0.04, 0.125, 0.25, [side * 0.125, 0.64, 0.28], [0.06, 0, side * -0.04]));
      b.accent.push(box(0.045, 0.022, 0.20, [side * 0.126, 0.685, 0.28], [0.06, 0, side * -0.04]));
    }
    b.seat.push(loft([
      { z: 0.16, halfWidth: 0.115, bottom: 0.75, top: 0.775 },
      { z: 0.38, halfWidth: 0.13, bottom: 0.745, top: 0.78 },
      { z: 0.62, halfWidth: 0.125, bottom: 0.745, top: 0.785 },
      { z: 0.80, halfWidth: 0.10, bottom: 0.76, top: 0.80 },
    ]));
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.10, 0.745, 0.74], [side * 0.105, 0.77, 0.88], 0.012, 0.012, 7));
      b.metal.push(tube([side * 0.105, 0.77, 0.88], [side * 0.05, 0.77, 0.93], 0.012, 0.012, 7));
    }

    // Chrome rear mudguard with a compact tail lamp.
    b.metal.push(fenderArc(D.rr + 0.048, 0.042, 1.7, -0.6, [0, D.rr, rearZ + 0.015], 2.6));
    for (const side of [-1, 1]) {
      b.metal.push(tube([side * 0.09, D.rr + 0.22, rearZ + 0.15], [side * 0.09, D.rr + 0.02, rearZ], 0.008, 0.008, 6));
    }
    b.metal.push(sphere(0.045, [D.tail[0], D.tail[1], D.tail[2] - 0.01], [1, 1, 1.25]));

    // Expansion-chamber exhaust: header, swollen chamber, stinger and muffler.
    b.metal.push(tube([0.085, 0.50, -0.19], [0.145, 0.29, -0.20], 0.024, 0.024, 8));
    b.metal.push(tube([0.145, 0.29, -0.20], [0.155, 0.25, 0.02], 0.024, 0.03, 8));
    b.metal.push(sphere(0.082, [0.16, 0.27, 0.17], [0.92, 0.95, 1.75]));
    b.metal.push(tube([0.16, 0.275, 0.28], [0.175, 0.30, 0.56], 0.032, 0.022, 8));
    b.metal.push(tube([0.175, 0.30, 0.56], [0.195, 0.345, 0.92], 0.04, 0.03, 10));
    b.accent.push(cylinder(0.045, 0.04, 0.08, [0.197, 0.35, 0.93], [Math.PI / 2 - 0.12, 0, 0], 10));
    b.dark.push(cylinder(0.027, 0.027, 0.01, [0.2, 0.36, 0.976], [Math.PI / 2 - 0.12, 0, 0], 10));
    b.gold.push(box(0.026, 0.018, 0.19, [0.15, 0.30, 0.15], [0.1, 0, 0]));
    b.metal.push(tube([0.15, 0.27, 0.16], [0.11, 0.30, 0.10], 0.014, 0.014, 6));
    D.headlightShape = 'rect';
    D.dash = [0, 0.955, -0.445];
    D.indFront = [0.14, D.headlight[1] - 0.04, D.headlight[2] + 0.08];
    D.indRear = [0.14, D.tail[1] - 0.01, D.tail[2] - 0.07];
  }

  // --- Common hardware: mirrors, dashboard, headlight, indicators, pegs ----
  const hl = D.headlight;
  const dash = createDashboard(spec.dashStyle, mats);
  dash.name = `dashboard-${spec.dashStyle}`;
  dash.position.set(D.dash[0], D.dash[1], fz(D.dash[2]));
  front.add(dash);

  const { groups: mirrorGroups, glass: mirrorGlassMeshes } = createMirrors(
    D, mats, mirrorMats.left, mirrorMats.right, FZ, fb
  );
  // Mirror groups use front-local coordinates (z - FZ), so parent them to the
  // steering assembly: they steer with the bars and can be broken independently.
  front.add(mirrorGroups.left);
  front.add(mirrorGroups.right);
  for (const mount of fb.mirrorMounts) {
    fTube('metal', mount.base, [mount.top[0] - mount.side * 0.012, mount.top[1], mount.top[2] + 0.012], 0.008, 0.008, 6);
    fSphere('dark', 0.016, [mount.top[0], mount.top[1], mount.top[2]], [1, 1, 1]);
  }

  // Headlight lens and bezel (shape is per style via D.headlightShape).
  const hlShape = D.headlightShape || 'round';
  const lamp = [];
  if (hlShape === 'round') {
    addFrontMesh(new THREE.CylinderGeometry(0.105, 0.095, 0.13, 22), mats.metal, [hl[0], hl[1], hl[2] + 0.07], [Math.PI / 2, 0, 0]);
    lamp.push(addFrontMesh(new THREE.CircleGeometry(0.092, 24), mats.headlight, [hl[0], hl[1], hl[2] - 0.002], [0, Math.PI, 0]));
    lamp.push(addFrontMesh(new THREE.TorusGeometry(0.096, 0.012, 6, 24), mats.metal, [hl[0], hl[1], hl[2] - 0.006], [0, 0, 0]));
  } else if (hlShape === 'slim') {
    for (const sx of [-0.068, 0.068]) {
      lamp.push(addFrontMesh(new THREE.BoxGeometry(0.105, 0.036, 0.025), mats.headlight, [hl[0] + sx, hl[1], hl[2] - 0.004], [0.1, sx * 1.4, sx * 2]));
    }
    lamp.push(addFrontMesh(new THREE.BoxGeometry(0.24, 0.03, 0.04), mats.dark, [hl[0], hl[1] - 0.042, hl[2] + 0.008]));
  } else if (hlShape === 'rect') {
    lamp.push(addFrontMesh(new THREE.BoxGeometry(0.17, 0.085, 0.03), mats.headlight, [hl[0], hl[1], hl[2]], [0.06, 0, 0]));
    lamp.push(addFrontMesh(new THREE.BoxGeometry(0.19, 0.012, 0.04), mats.metal, [hl[0], hl[1] + 0.05, hl[2] + 0.008]));
    lamp.push(addFrontMesh(new THREE.BoxGeometry(0.19, 0.012, 0.04), mats.metal, [hl[0], hl[1] - 0.05, hl[2] + 0.008]));
    for (const sx of [-0.092, 0.092]) {
      lamp.push(addFrontMesh(new THREE.BoxGeometry(0.012, 0.1, 0.04), mats.metal, [hl[0] + sx, hl[1], hl[2] + 0.008]));
    }
  } else {
    // Round LED lamp with a modern dark housing (Hunter / Himalayan).
    addFrontMesh(new THREE.CylinderGeometry(0.092, 0.082, 0.09, 22), mats.dark, [hl[0], hl[1], hl[2] + 0.06], [Math.PI / 2, 0, 0]);
    lamp.push(addFrontMesh(new THREE.CircleGeometry(0.08, 24), mats.headlight, [hl[0], hl[1], hl[2] + 0.012], [0, Math.PI, 0]));
    lamp.push(addFrontMesh(new THREE.TorusGeometry(0.085, 0.013, 6, 24), mats.accent, [hl[0], hl[1], hl[2] + 0.016], [0, 0, 0]));
  }
  for (const mesh of lamp) mesh.name = 'bike-headlight';

  // Pair of front indicators on short stalks.
  const indFront = D.indFront || [0.19, hl[1] - 0.04, hl[2] + 0.09];
  for (const side of [-1, 1]) {
    const mat = side < 0 ? mats.indLeft : mats.indRight;
    addFrontMesh(new THREE.SphereGeometry(0.028, 10, 7), mat, [side * indFront[0], indFront[1], indFront[2]], [0, 0, 0]);
    fTube('dark', [side * (indFront[0] - 0.055), indFront[1], indFront[2] + 0.01], [side * indFront[0], indFront[1], indFront[2]], 0.009, 0.009, 6);
  }

  // Rear light and indicators.
  const tl = D.tail;
  if (D.tailW <= 0.1) {
    addRootMesh(new THREE.SphereGeometry(0.048, 14, 10), mats.taillight, tl, [0, 0, 0]);
    addRootMesh(new THREE.TorusGeometry(0.047, 0.009, 6, 18), mats.metal, [tl[0], tl[1], tl[2] + 0.006]);
  } else {
    addRootMesh(new THREE.BoxGeometry(D.tailW, 0.034, 0.03), mats.taillight, tl, [-0.12, 0, 0]);
  }
  const indRear = D.indRear || [0.16, tl[1] - 0.03, tl[2] - 0.05];
  for (const side of [-1, 1]) {
    const mat = side < 0 ? mats.indLeft : mats.indRight;
    addRootMesh(new THREE.SphereGeometry(0.025, 9, 6), mat, [side * indRear[0], indRear[1], indRear[2]]);
    b.dark.push(tube([side * (indRear[0] - 0.055), indRear[1], indRear[2] - 0.01], [side * indRear[0], indRear[1], indRear[2]], 0.008, 0.008, 6));
  }

  // Engine / frame vibration cover, plate bracket and foot pegs.
  addPegs(D, b);

  // Headlight beam for night riding.
  const spot = new THREE.SpotLight(0xfff1cf, 0, 95, 0.42, 0.55, 1.4);
  spot.position.set(hl[0], hl[1], fz(hl[2]) - 0.02);
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(0, 0.35, fz(hl[2] - 26));
  front.add(spot);
  front.add(spotTarget);
  spot.target = spotTarget;

  // Merge buckets after every style section has contributed geometry.
  flushBuckets(b, mats, root);
  flushBuckets(fb, mats, front);
  flushBuckets(sf, mats, frontSusp);
  flushBuckets(rs, mats, rearSusp);

  return {
    root,
    front,
    frontSusp,
    rearSusp,
    frontWheel,
    rearWheel,
    wheels: [
      { mesh: rearWheel, radius: D.rr, name: 'rear' },
      { mesh: frontWheel, radius: D.rf, name: 'front' },
    ],
    mirrorGroups,
    mirrorGlassMeshes,
    dash,
    spot,
    spotTarget,
    dims: D,
    frontSuspBaseY: 0,
    rearSuspBaseY: 0,
  };
}
