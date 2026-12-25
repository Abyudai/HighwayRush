import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Low-poly SEATED people, baked into ONE vertex-coloured geometry per profile.
// A family inside a car therefore costs one draw call per occupant, not one
// draw call per body part. The local origin is the seat cushion.
const MAX_CACHE_SIZE = 128;
const cache = new Map();
const cacheKeys = [];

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

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function matrix(x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz)
  );
}

function limbBetween(a, b, radiusTop, radiusBottom, segments = 6) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const direction = end.clone().sub(start);
  const length = direction.length();
  const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    Y_AXIS,
    direction.normalize()
  );
  geometry.applyMatrix4(new THREE.Matrix4().compose(
    start.clone().add(end).multiplyScalar(0.5),
    quaternion,
    new THREE.Vector3(1, 1, 1)
  ));
  return geometry;
}

function part(geometry, hex, transform) {
  geometry.applyMatrix4(transform);
  return colourise(geometry, hex);
}

export function getHumanGeometry(profile) {
  const key = [
    profile.skin, profile.shirt, profile.pants, profile.hair, profile.hairStyle || 'short',
  ].join('-');
  if (cache.has(key)) return cache.get(key);

  // Bounded cache: once the cap is reached, reuse an existing geometry
  // deterministically so pooled traffic meshes never hold a disposed buffer.
  if (cache.size >= MAX_CACHE_SIZE) {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = ((hash << 5) - hash + key.charCodeAt(i)) | 0;
    }
    const existingKey = cacheKeys[Math.abs(hash) % cacheKeys.length];
    return cache.get(existingKey);
  }

  const pieces = [];

  // Hips and torso: the torso leans gently forward toward the dashboard (-Z).
  pieces.push(part(
    new THREE.SphereGeometry(0.16, 10, 7),
    profile.pants,
    matrix(0, 0.14, 0.08, 0, 0, 0, 1, 0.58, 0.9)
  ));
  pieces.push(part(
    new THREE.CapsuleGeometry(0.13, 0.26, 3, 8),
    profile.shirt,
    matrix(0, 0.36, 0.02, -0.18)
  ));

  // Neck, head, ears and hair give the occupant a recognisably human outline.
  pieces.push(part(
    new THREE.CylinderGeometry(0.045, 0.05, 0.08, 7),
    profile.skin,
    matrix(0, 0.54, -0.02)
  ));
  pieces.push(part(
    new THREE.SphereGeometry(0.115, 12, 9),
    profile.skin,
    matrix(0, 0.63, -0.04, 0, 0, 0, 0.95, 1.12, 1)
  ));
  for (const side of [-1, 1]) {
    pieces.push(part(
      new THREE.SphereGeometry(0.027, 6, 5),
      profile.skin,
      matrix(side * 0.11, 0.63, -0.03)
    ));
  }
  if (profile.hairStyle !== 'bald') {
    pieces.push(part(
      new THREE.SphereGeometry(0.12, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
      profile.hair,
      matrix(0, 0.65, -0.03)
    ));
    if (profile.hairStyle === 'long') {
      pieces.push(part(
        new THREE.SphereGeometry(0.115, 9, 7),
        profile.hair,
        matrix(0, 0.56, 0.045, 0, 0, 0, 1, 1.25, 0.65)
      ));
    }
  }

  // Arms reach forward to the wheel; hands are separate for a natural pose.
  for (const side of [-1, 1]) {
    pieces.push(part(
      limbBetween([side * 0.16, 0.45, 0], [side * 0.19, 0.34, -0.19], 0.045, 0.04),
      profile.shirt,
      new THREE.Matrix4()
    ));
    pieces.push(part(
      new THREE.SphereGeometry(0.048, 7, 5),
      profile.skin,
      matrix(side * 0.19, 0.33, -0.3)
    ));

    // Thighs and shins follow the seated posture instead of dangling.
    pieces.push(part(
      limbBetween([side * 0.085, 0.14, 0.09], [side * 0.095, 0.13, -0.16], 0.066, 0.058),
      profile.pants,
      new THREE.Matrix4()
    ));
    pieces.push(part(
      limbBetween([side * 0.095, 0.13, -0.16], [side * 0.1, 0.07, -0.28], 0.052, 0.045),
      profile.pants,
      new THREE.Matrix4()
    ));
    pieces.push(part(
      new THREE.BoxGeometry(0.12, 0.07, 0.17),
      0x1b1d21,
      matrix(side * 0.1, 0.045, -0.33)
    ));
  }

  const geometry = mergeGeometries(pieces, false);
  for (const piece of pieces) piece.dispose();
  if (!geometry) {
    throw new Error('Failed to merge human geometry pieces');
  }
  geometry.computeVertexNormals();
  cache.set(key, geometry);
  cacheKeys.push(key);
  return geometry;
}

export function disposeHumanGeometries() {
  for (const geometry of cache.values()) geometry.dispose();
  cache.clear();
  cacheKeys.length = 0;
}

export const HUMAN_MATERIAL = new THREE.MeshStandardMaterial({
  vertexColors: true,
  roughness: 0.82,
  metalness: 0.02,
});

export const SKIN_TONES = [0xf1c9a5, 0xd6a17a, 0xa86b4b, 0x7b4f35, 0xe8b98f];
export const SHIRTS = [0x2e5d8a, 0xb8453f, 0x3f7c56, 0xd3a13a, 0x6c5b9a, 0xe6e9ed, 0x27313d];
export const PANTS = [0x263042, 0x3b3f46, 0x4f4235, 0x1f2937];
export const HAIRS = [0x201913, 0x4a2f1d, 0x8a5a32, 0xc7a15c, 0x111215];

export function randomProfile(random) {
  return {
    skin: SKIN_TONES[Math.floor(random() * SKIN_TONES.length)],
    shirt: SHIRTS[Math.floor(random() * SHIRTS.length)],
    pants: PANTS[Math.floor(random() * PANTS.length)],
    hair: HAIRS[Math.floor(random() * HAIRS.length)],
    hairStyle: ['short', 'short', 'long', 'bald'][Math.floor(random() * 4)],
  };
}
