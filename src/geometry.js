import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function colourise(geometry, hex) {
  const colour = new THREE.Color(hex);
  const count = geometry.attributes.position.count;
  const colours = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colours[i * 3] = colour.r;
    colours[i * 3 + 1] = colour.g;
    colours[i * 3 + 2] = colour.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  return geometry;
}

function transform(geometry, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4();
  m.compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
  geometry.applyMatrix4(m);
  return geometry;
}

// Builds a smooth, chamfered vehicle shell by lofting an 8-point cross section
// through several Z stations. This replaces the old scaled boxes.
export function createLoftGeometry(sections) {
  const positions = [];
  const indices = [];
  const ring = (s) => {
    const w = s.halfWidth;
    const b = s.bottom;
    const t = s.top;
    return [
      [-w, b + 0.05], [-w * 0.95, b], [w * 0.95, b], [w, b + 0.05],
      [w * 0.92, t - 0.12], [w * 0.62, t], [-w * 0.62, t], [-w * 0.92, t - 0.12],
    ];
  };

  for (const section of sections) {
    for (const [x, y] of ring(section)) positions.push(x, y, section.z);
  }

  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < 8; j++) {
      const a = i * 8 + j;
      const b = i * 8 + ((j + 1) % 8);
      const c = (i + 1) * 8 + j;
      const d = (i + 1) * 8 + ((j + 1) % 8);
      indices.push(a, b, c, b, d, c);
    }
  }

  const addCap = (sectionIndex, front) => {
    const section = sections[sectionIndex];
    const centreIndex = positions.length / 3;
    positions.push(0, (section.bottom + section.top) / 2, section.z);
    for (let j = 0; j < 8; j++) {
      const a = sectionIndex * 8 + j;
      const b = sectionIndex * 8 + ((j + 1) % 8);
      if (front) indices.push(centreIndex, b, a);
      else indices.push(centreIndex, a, b);
    }
  };
  addCap(0, true);
  addCap(sections.length - 1, false);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// A wheel with tyre, rim, brake disc and 18 tread blocks merged into ONE
// vertex-coloured geometry, so four wheels cost only four draw calls.
export function createWheelGeometry(radius = 0.37) {
  const pieces = [];

  const tyre = new THREE.TorusGeometry(radius, radius * 0.2, 7, 20);
  transform(tyre, 0, 0, 0, 0, Math.PI / 2);
  pieces.push(colourise(tyre, 0x151619));

  const rim = new THREE.CylinderGeometry(radius * 0.7, radius * 0.7, 0.14, 16);
  transform(rim, 0, 0, 0, 0, 0, Math.PI / 2);
  pieces.push(colourise(rim, 0xb7bec5));

  const disc = new THREE.CylinderGeometry(radius * 0.46, radius * 0.46, 0.035, 14);
  transform(disc, 0.085, 0, 0, 0, 0, Math.PI / 2);
  pieces.push(colourise(disc, 0x8d949b));

  const treadBase = new THREE.BoxGeometry(0.17, 0.055, 0.09);
  for (let i = 0; i < 18; i++) {
    const angle = (i / 18) * Math.PI * 2;
    const block = treadBase.clone();
    transform(block, 0, Math.cos(angle) * radius, Math.sin(angle) * radius, -angle);
    pieces.push(colourise(block, 0x1d1e22));
  }

  const geometry = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  treadBase.dispose();
  geometry.computeVertexNormals();
  return geometry;
}

export const WHEEL_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: 0.72, metalness: 0.18,
});
