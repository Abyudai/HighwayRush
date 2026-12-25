import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, damp } from './utils.js';
import { getMotorcycleSpec } from './bikes.js';
import { applyClearcoatFlakes } from './advancedMaterials.js';
import {
  BIKE_DIMS,
  buildBikeModel,
  createCrackedMirrorTexture,
  createScreenGeometry,
} from './bikeModels.js';

// Real-scale motorcycle + rider (1 world unit = 1 metre). The chassis model is
// built by bikeModels.js; this class owns materials, rider posture and
// customisation, steering/lean/suspension animation, cameras and mirrors.

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function ensureUV(geometry) {
  if (!geometry.attributes.uv) {
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
  }
  return geometry;
}

function tube(a, b, rTop, rBottom = rTop, seg = 10) {
  const start = new THREE.Vector3(a[0], a[1], a[2]);
  const end = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = end.clone().sub(start);
  const len = Math.max(0.0001, dir.length());
  const g = new THREE.CylinderGeometry(rTop, rBottom, len, seg);
  const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, dir.normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(start.add(end).multiplyScalar(0.5), q, new THREE.Vector3(1, 1, 1)));
  return ensureUV(g);
}

function orb(radius, p, scale = [1, 1, 1], rot = [0, 0, 0], w = 12, h = 9) {
  const g = new THREE.SphereGeometry(radius, w, h);
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(p[0], p[1], p[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    new THREE.Vector3(scale[0], scale[1], scale[2])
  ));
  return ensureUV(g);
}

function block(sx, sy, sz, p, rot = [0, 0, 0]) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(p[0], p[1], p[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])),
    new THREE.Vector3(1, 1, 1)
  ));
  return ensureUV(g);
}

function mergedMesh(parts, material, parent) {
  if (!parts.length) return null;
  const list = parts.map((part) => ensureUV(part));
  const geometry = mergeGeometries(list, false);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// Unit-length bone geometry growing along +Y from the joint origin. Scaling
// the mesh on Y stretches it to the solved bone length without rebuilding
// geometry every frame.
function makeBoneGeometry(rStart, rEnd, seg = 10) {
  const g = new THREE.CylinderGeometry(rEnd, rStart, 1, seg);
  g.translate(0, 0.5, 0);
  return ensureUV(g);
}

function smoothstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

// Reusable scratch vectors for the two-bone leg solver (no per-frame GC).
const IK = {
  hip: new THREE.Vector3(),
  ankle: new THREE.Vector3(),
  pole: new THREE.Vector3(),
  delta: new THREE.Vector3(),
  dir: new THREE.Vector3(),
  perp: new THREE.Vector3(),
  knee: new THREE.Vector3(),
  seg: new THREE.Vector3(),
};

// Dispose only geometry under a group; shared materials stay alive for the
// next bike/rider rebuild.
function disposeGeometry(root) {
  root.traverse((object) => {
    if (object.geometry) object.geometry.dispose();
  });
}

// Bounding box in the chassis group's local space (ignores current lean/x).
function localBounds(root, parent) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
  const box = new THREE.Box3();
  const temp = new THREE.Box3();
  const m = new THREE.Matrix4();
  root.traverse((object) => {
    if (!object.isMesh || !object.geometry) return;
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    m.multiplyMatrices(inv, object.matrixWorld);
    temp.copy(object.geometry.boundingBox).applyMatrix4(m);
    box.union(temp);
  });
  return box;
}

export class Motorcycle {
  constructor(scene, camera, bikeId = 'ninja-h2r') {
    this.scene = scene;
    this.camera = camera;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.bikeId = bikeId;
    this.spec = getMotorcycleSpec(bikeId);
    this.steer = 0;
    this.steerTarget = 0;
    this.mode = 'chase';
    this.cameraSnap = true;
    this.wheels = [];
    this._camTarget = new THREE.Vector3();
    this._pitch = 0;
    this._rideTime = 0;
    this._frontTravel = 0;
    this._rearTravel = 0;

    // Rider stop-balance rig: 0 = feet on pegs, 1 = both feet on the road.
    this._legRigs = [];
    this._stopBlend = 0;
    this._stopTarget = 0;
    this._riderPitch = 0;
    this._riderJolt = { t: 0, duration: 0.8, amount: 0, side: 0, dirZ: 0 };
    this._frontKick = 0;
    this._rearKick = 0;
    this._currentSpeed = 0;

    // Camera orbit angles (used in orbit mode)
    this.orbitYaw = 0;
    this.orbitPitch = 0.22;
    this.orbitDistance = 5.1;

    // Turn indicator state (-1 left, 0 off, 1 right)
    this.indicatorDir = 0;
    this._blinkTime = 0;

    // Breakable mirrors + live rear-view render targets
    this.mirrorsBroken = { left: false, right: false };
    this._mirrorFrame = 0;
    this.mirrorTargets = {
      left: new THREE.WebGLRenderTarget(144, 96, { depthBuffer: true, stencilBuffer: false }),
      right: new THREE.WebGLRenderTarget(144, 96, { depthBuffer: true, stencilBuffer: false }),
    };
    this.mirrorCameras = {
      left: new THREE.PerspectiveCamera(62, 1.5, 0.25, 220),
      right: new THREE.PerspectiveCamera(62, 1.5, 0.25, 220),
    };
    this.crackedTex = createCrackedMirrorTexture();

    this.riderConfig = {
      helmetType: 'sport',
      helmetColor: '#e9edf2',
      outfitType: 'sport',
      outfitColor: '#24384c',
    };

    const colours = this.spec.colors;
    this.mats = {
      paint: new THREE.MeshPhysicalMaterial({
        color: colours.paint, metalness: 0.62, roughness: 0.22,
        clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.35,
      }),
      accent: new THREE.MeshStandardMaterial({ color: colours.accent, metalness: 0.4, roughness: 0.36 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x121419, metalness: 0.3, roughness: 0.6 }),
      seat: new THREE.MeshStandardMaterial({ color: colours.seat, roughness: 0.9, metalness: 0.0 }),
      metal: new THREE.MeshStandardMaterial({ color: colours.metal, metalness: 0.92, roughness: 0.18 }),
      engine: new THREE.MeshStandardMaterial({ color: 0x3b4047, metalness: 0.72, roughness: 0.42 }),
      gold: new THREE.MeshStandardMaterial({ color: 0xb8924d, metalness: 0.85, roughness: 0.3 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x101114, metalness: 0.05, roughness: 0.94 }),
      wheel: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.32 }),
      glass: new THREE.MeshPhysicalMaterial({
        color: 0x1a3a48, metalness: 0.15, roughness: 0.05, transparent: true, opacity: 0.38,
        envMapIntensity: 1.6, clearcoat: 1, depthWrite: false, side: THREE.DoubleSide,
      }),
      mirrorLeft: new THREE.MeshBasicMaterial({ map: this.mirrorTargets.left.texture }),
      mirrorRight: new THREE.MeshBasicMaterial({ map: this.mirrorTargets.right.texture }),
      mirrorBroken: new THREE.MeshBasicMaterial({ map: this.crackedTex }),
      headlight: new THREE.MeshStandardMaterial({
        color: 0xfff8df, emissive: 0xfff0c8, emissiveIntensity: 0.35, roughness: 0.12,
      }),
      taillight: new THREE.MeshStandardMaterial({
        color: 0x7d1010, emissive: 0xff2222, emissiveIntensity: 0.6, roughness: 0.2,
      }),
      indLeft: new THREE.MeshStandardMaterial({ color: 0x6b3d00, emissive: 0xff9900, emissiveIntensity: 0.05, roughness: 0.3 }),
      indRight: new THREE.MeshStandardMaterial({ color: 0x6b3d00, emissive: 0xff9900, emissiveIntensity: 0.05, roughness: 0.3 }),
      screen: new THREE.MeshStandardMaterial({
        color: 0x06141a, emissive: 0x2ad4ff, emissiveIntensity: 0.6, roughness: 0.25,
      }),
      jacket: new THREE.MeshStandardMaterial({ color: 0x24384c, roughness: 0.82 }),
      pants: new THREE.MeshStandardMaterial({ color: 0x161a20, roughness: 0.9 }),
      helmet: new THREE.MeshPhysicalMaterial({ color: 0xe9edf2, metalness: 0.22, roughness: 0.26, clearcoat: 0.85 }),
    };
    // Embedded metallic microflakes in the clearcoat (quality-scaled).
    applyClearcoatFlakes(this.mats.paint, { scale: 210 });

    this.chassisGroup = new THREE.Group();
    this.group.add(this.chassisGroup);

    this.rider = new THREE.Group();
    this.group.add(this.rider);

    this.mirrorGroups = {};
    this.mirrorGlassMeshes = {};
    this.front = null;
    this.frontSusp = null;
    this.rearSusp = null;
    this.spot = null;
    this.dash = null;
    this.dims = BIKE_DIMS.sport;
    this.eye = new THREE.Vector3(0, 1.58, -0.4);
    this.eyeHeight = 1.58;
    this.eyeZ = -0.4;
    this.riderHeight = 1.72;

    this.buildBike();
    this.buildRider();
  }

  setBike(bikeId) {
    if (bikeId === this.bikeId && this.chassisGroup.children.length > 0) return;
    this.bikeId = bikeId;
    this.spec = getMotorcycleSpec(bikeId);
    const colours = this.spec.colors;
    this.mats.paint.color.setHex(colours.paint);
    this.mats.accent.color.setHex(colours.accent);
    this.mats.metal.color.setHex(colours.metal);
    this.mats.seat.color.setHex(colours.seat);

    disposeGeometry(this.chassisGroup);
    this.chassisGroup.clear();
    this.wheels = [];
    this.mirrorGroups = {};
    this.mirrorGlassMeshes = {};
    this.buildBike();
    this.buildRider();
    this.applyMirrorState();
    this.rider.visible = this.mode !== 'first';
    this.cameraSnap = true;
  }

  buildBike() {
    const model = buildBikeModel(this.spec, this.mats, {
      left: this.mats.mirrorLeft,
      right: this.mats.mirrorRight,
    });
    this.model = model;
    this.chassisGroup.add(model.root);
    this.wheels = model.wheels;
    this.front = model.front;
    this.frontSusp = model.frontSusp;
    this.rearSusp = model.rearSusp;
    this.dash = model.dash;
    this.spot = model.spot;
    this.spotTarget = model.spotTarget;
    this.mirrorGroups = model.mirrorGroups;
    this.mirrorGlassMeshes = model.mirrorGlassMeshes;
    this.dims = model.dims;

    // Local-space bounds give real length/width/height for collision review.
    this.group.updateMatrixWorld(true);
    const box = localBounds(model.root, this.chassisGroup);
    const size = box.getSize(new THREE.Vector3());
    this.dimensions = {
      length: +size.z.toFixed(3),
      width: +size.x.toFixed(3),
      height: +size.y.toFixed(3),
      wheelbase: this.dims.wheelbase,
      frontWheelRadius: this.dims.rf,
      rearWheelRadius: this.dims.rr,
      seatHeight: this.dims.seatY,
    };
    this._frontTravel = 0;
    this._rearTravel = 0;
    if (this.frontSusp) this.frontSusp.position.y = 0;
    if (this.rearSusp) this.rearSusp.position.y = 0;
    this.applyMirrorState();
  }

  buildRider() {
    disposeGeometry(this.rider);
    this.rider.clear();

    const { helmetType, helmetColor, outfitType, outfitColor } = this.riderConfig;
    const style = this.spec.style;
    const D = BIKE_DIMS[style] || BIKE_DIMS.sport;
    const J = D.rider;
    const jacketColor = outfitColor || '#24384c';
    this.mats.helmet.color.set(helmetColor || '#e9edf2');
    this.mats.jacket.color.set(jacketColor);
    if (outfitType === 'sport') this.mats.pants.color.set(jacketColor);
    else if (outfitType === 'casual') this.mats.pants.color.set('#2a3546');
    else this.mats.pants.color.set('#171b21');

    const jacket = [];
    const pants = [];
    const dark = [];
    const helmet = [];
    const visor = [];

    const [px, py, pz] = J.pelvis;
    const [cx, cy, cz] = J.chest;
    const [hx, hy, hz] = J.head;

    // Torso: hips to shoulders with a broad chest, plus a collar and optional
    // racing hump / backpack shape depending on outfit style.
    const waist = [px, py + 0.055, pz];
    const shoulder = [cx, cy, cz];
    jacket.push(tube(waist, shoulder, 0.172, 0.142, 14));
    jacket.push(orb(0.16, [cx, cy - 0.015, cz - 0.005], [1.28, 0.72, 0.74]));
    for (const side of [-1, 1]) {
      jacket.push(orb(0.082, [cx + side * J.shoulderX, cy - 0.005, cz], [1.05, 0.95, 1.0]));
    }
    jacket.push(tube([cx, cy + 0.02, cz + 0.02], [hx, hy - 0.095, hz + 0.02], 0.07, 0.085, 10));
    if (outfitType === 'sport') {
      jacket.push(orb(0.135, [cx, cy + 0.045, cz + 0.115], [0.82, 0.62, 0.95], [-0.3, 0, 0]));
      // Subtle chest protector ridges.
      for (const side of [-1, 1]) {
        jacket.push(orb(0.075, [cx + side * 0.075, cy - 0.02, cz - 0.115], [0.9, 0.85, 0.5]));
      }
    } else if (outfitType === 'casual') {
      // Open-collar casual jacket over a tee-shaped chest panel.
      jacket.push(orb(0.085, [cx, cy + 0.035, cz + 0.005], [1.15, 0.65, 0.9]));
    } else {
      // Touring jacket with padded shoulders.
      for (const side of [-1, 1]) {
        jacket.push(orb(0.088, [cx + side * J.shoulderX, cy + 0.015, cz], [0.9, 0.75, 1.05]));
      }
    }

    // Arms, elbows and gloved hands reaching the bars.
    for (const side of [-1, 1]) {
      const sh = [cx + side * J.shoulderX, cy - 0.015, cz - 0.005];
      const el = [side * J.elbowX, J.elbowY, J.elbowZ];
      const hand = [side * J.handX, J.handY, J.handZ];
      jacket.push(tube(sh, el, 0.060, 0.070, 10));
      jacket.push(tube(el, hand, 0.045, 0.060, 10));
      jacket.push(orb(0.061, el, [1, 1, 1]));
      dark.push(orb(0.048, hand, [1.05, 0.85, 1.1]));
      dark.push(tube([hand[0], hand[1], hand[2] + 0.02], [hand[0], hand[1] + 0.006, hand[2] + 0.095], 0.05, 0.042, 8));
    }

    // Only the pelvis/seat join stays in the merged pants bucket. The legs
    // themselves are an articulated two-bone IK rig built below so they can
    // move between the foot pegs and the road.
    pants.push(orb(0.158, [px, py, pz], [1.08, 0.72, 0.9]));

    // Helmet shell; top of shell sits around 1.67-1.78 m above the road.
    helmet.push(orb(0.135, [hx, hy, hz], [0.94, 1.03, 1.0], [0.02, 0, 0], 20, 14));
    const fullFace = helmetType !== 'open';
    if (fullFace) {
      helmet.push(orb(0.09, [hx, hy - 0.072, hz - 0.088], [0.94, 0.8, 0.9]));
      helmet.push(block(0.155, 0.065, 0.075, [hx, hy - 0.083, hz - 0.115], [0.12, 0, 0]));
      // Rear exhaust vent.
      helmet.push(block(0.055, 0.03, 0.02, [hx, hy + 0.045, hz + 0.126], [-0.2, 0, 0]));
    }
    if (helmetType === 'sport') {
      helmet.push(block(0.135, 0.038, 0.11, [hx, hy + 0.105, hz + 0.098], [0.32, 0, 0]));
      helmet.push(block(0.05, 0.05, 0.055, [hx, hy + 0.015, hz + 0.135], [-0.15, 0, 0]));
    } else if (helmetType === 'open') {
      // Small peak and goggle strap for the open-face helmet.
      helmet.push(block(0.19, 0.018, 0.085, [hx, hy + 0.085, hz - 0.10], [-0.12, 0, 0]));
      dark.push(tube([hx - 0.13, hy + 0.035, hz + 0.005], [hx + 0.13, hy + 0.035, hz + 0.005], 0.012, 0.012, 6));
    } else {
      helmet.push(block(0.13, 0.02, 0.06, [hx, hy + 0.095, hz - 0.105], [-0.12, 0, 0]));
    }
    // Visor / goggles curve around the front of the shell.
    const thetaStart = fullFace ? Math.PI * 0.36 : Math.PI * 0.405;
    const thetaLength = fullFace ? Math.PI * 0.26 : Math.PI * 0.14;
    const vg = new THREE.SphereGeometry(0.138, 22, 10, Math.PI * 1.06, Math.PI * 0.88, thetaStart, thetaLength);
    vg.applyMatrix4(new THREE.Matrix4().compose(
      new THREE.Vector3(hx, hy, hz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0.02, 0, 0)),
      new THREE.Vector3(0.94, 1.03, 1.0)
    ));
    visor.push(ensureUV(vg));
    if (!fullFace) {
      // Goggle rims.
      for (const side of [-1, 1]) {
        const rim = new THREE.TorusGeometry(0.036, 0.009, 6, 14);
        rim.applyMatrix4(new THREE.Matrix4().compose(
          new THREE.Vector3(hx + side * 0.045, hy + 0.02, hz - 0.122),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, side * -0.25, 0)),
          new THREE.Vector3(1.05, 0.85, 0.7)
        ));
        dark.push(ensureUV(rim));
      }
    }

    mergedMesh(jacket, this.mats.jacket, this.rider);
    mergedMesh(pants, this.mats.pants, this.rider);
    mergedMesh(dark, this.mats.dark, this.rider);
    mergedMesh(helmet, this.mats.helmet, this.rider);
    const visorMesh = mergedMesh(visor, this.mats.glass, this.rider);
    if (visorMesh) {
      visorMesh.castShadow = false;
      visorMesh.renderOrder = 3;
    }

    this.eye.set(D.eye[0], D.eye[1], D.eye[2]);
    this.eyeHeight = D.eye[1];
    this.eyeZ = D.eye[2];
    this.riderHeight = +(hy + 0.139).toFixed(3);
    this.riderDims = { helmetTop: this.riderHeight, seatHeight: D.seatY, style };
    this._buildRiderLegs(D, J, outfitType);
  }

  // Articulated legs: thigh and shin are unit bone meshes stretched between
  // solved hip/knee/ankle joints; each boot is its own group. While riding,
  // the IK target is the original peg pose (so the seated silhouette is
  // preserved); at a stop the hips settle, the feet move to the road on both
  // sides and a two-bone solver keeps the knees bent naturally.
  _buildRiderLegs(D, J, outfitType) {
    this._legRigs = [];
    const [px, py, pz] = J.pelvis;
    const seatTop = D.seatY;
    const thighGeo = makeBoneGeometry(0.094, 0.086, 10);
    const shinGeo = makeBoneGeometry(0.079, 0.064, 10);
    const ballGeo = new THREE.SphereGeometry(1, 12, 9);

    for (const side of [-1, 1]) {
      const hipPeg = new THREE.Vector3(side * J.hipX, Math.max(py - 0.02, seatTop + 0.035), pz - 0.005);
      const kneePeg = new THREE.Vector3(side * J.kneeX, J.kneeY, J.kneeZ);
      const anklePeg = new THREE.Vector3(side * J.footX, J.footY + 0.075, J.footZ - 0.015);
      const L1 = hipPeg.distanceTo(kneePeg);
      const L2 = kneePeg.distanceTo(anklePeg);

      // Derive the pole direction from the authored knee so the riding pose
      // reproduces the original silhouette exactly.
      const d = hipPeg.distanceTo(anklePeg);
      const dir = anklePeg.clone().sub(hipPeg).multiplyScalar(1 / d);
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const polePeg = kneePeg.clone().sub(hipPeg).addScaledVector(dir, -a).normalize();

      // Boot sole sits 0.106 m below the ankle joint; 0.112 leaves a 6 mm
      // contact clearance so the sole never penetrates the asphalt.
      const ankleStop = new THREE.Vector3(
        side * (J.footX + 0.06),
        0.112,
        Math.min(0.16, Math.max(0.05, J.footZ * 0.55 + 0.02))
      );
      // Taller seats (ADV / cruisers) leave the rider's leg too short to
      // reach the road from the seated hip height, so the stop pose settles
      // the hips down just far enough for the sole to reach the asphalt with
      // the knee still bent. The horizontal offsets match the IK solve below.
      const hipStopX = J.hipX + 0.03;
      const hipStopZ = hipPeg.z - 0.02;
      const stopReach = (L1 + L2) * 0.96;
      const stopDx = Math.abs(hipStopX - Math.abs(ankleStop.x));
      const stopDz = Math.abs(hipStopZ - ankleStop.z);
      const stopMaxVertical = Math.sqrt(Math.max(0.0025, stopReach * stopReach - stopDx * stopDx - stopDz * stopDz));
      const hipStopY = Math.min(hipPeg.y - 0.085, ankleStop.y + stopMaxVertical);
      const hipStop = new THREE.Vector3(side * hipStopX, hipStopY, hipStopZ);
      const poleStop = new THREE.Vector3(side * 0.28, 0.05, -1).normalize();

      const thigh = new THREE.Mesh(thighGeo, this.mats.pants);
      const shin = new THREE.Mesh(shinGeo, this.mats.pants);
      const hipBall = new THREE.Mesh(ballGeo, this.mats.pants);
      const kneeBall = new THREE.Mesh(ballGeo, this.mats.pants);
      hipBall.scale.set(0.09, 0.086, 0.09);
      kneeBall.scale.set(0.077, 0.078, 0.078);
      for (const mesh of [thigh, shin, hipBall, kneeBall]) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.rider.add(mesh);
      }

      let pad = null;
      if (outfitType === 'sport') {
        pad = new THREE.Mesh(ballGeo, this.mats.dark);
        pad.scale.set(0.042, 0.058, 0.052);
        pad.castShadow = true;
        this.rider.add(pad);
      }

      const boot = new THREE.Group();
      const bootParts = [
        tube([0, 0.072, 0.008], [0, -0.022, 0.0], 0.060, 0.068, 9),
        orb(0.058, [0, -0.050, -0.06], [0.92, 0.78, 1.95]),
        orb(0.05, [0, -0.046, -0.148], [0.92, 0.7, 1.0]),
        block(0.102, 0.016, 0.24, [0, -0.098, -0.058]),
      ];
      const bootMesh = mergedMesh(bootParts, this.mats.dark, boot);
      if (bootMesh) bootMesh.castShadow = true;
      this.rider.add(boot);

      this._legRigs.push({
        side, L1, L2,
        hipPeg, hipStop, anklePeg, ankleStop, polePeg, poleStop,
        thigh, shin, hipBall, kneeBall, pad, boot,
        knee: new THREE.Vector3(), ankle: new THREE.Vector3(),
      });
    }
    this._applyRiderLegs(0, this._currentSpeed || 0, true);
  }

  _applyRiderLegs(delta, speed, snap = false) {
    if (!this._legRigs || this._legRigs.length === 0) return;
    if (snap) {
      this._stopTarget = speed < 0.6 ? 1 : 0;
      this._stopBlend = this._stopTarget;
    } else {
      // Small hysteresis keeps the feet from flickering at walking pace.
      if (speed < 0.35) this._stopTarget = 1;
      else if (speed > 1.2) this._stopTarget = 0;
      this._stopBlend = damp(this._stopBlend, this._stopTarget, 4.6, delta);
      if (Math.abs(this._stopBlend - this._stopTarget) < 0.002) this._stopBlend = this._stopTarget;
    }
    const b = smoothstep01(this._stopBlend);
    // Combined tilt of bike + rider so planted boots stay level on the asphalt.
    const totalRoll = (this.group.rotation.z || 0) + (this.rider.rotation.z || 0);
    const totalPitch = (this.group.rotation.x || 0) + (this.rider.rotation.x || 0);
    const riderOffsetY = this.rider.position.y || 0;

    for (const rig of this._legRigs) {
      IK.hip.copy(rig.hipPeg).lerp(rig.hipStop, b);
      IK.ankle.copy(rig.anklePeg).lerp(rig.ankleStop, b);
      // Compensate ankle stop height for lean, pitch, and rider vertical jolt.
      if (b > 0.01) {
        const leanLift = Math.sin(totalRoll) * rig.ankleStop.x;
        const pitchLift = -Math.sin(totalPitch) * rig.ankleStop.z;
        const compensatedY = Math.max(0.112, rig.ankleStop.y - leanLift - pitchLift - riderOffsetY);
        IK.ankle.y = IK.ankle.y + (compensatedY - rig.ankleStop.y) * b;
      }
      IK.pole.copy(rig.polePeg).lerp(rig.poleStop, b).normalize();

      IK.delta.copy(IK.ankle).sub(IK.hip);
      let dist = IK.delta.length();
      const maxReach = (rig.L1 + rig.L2) * 0.992;
      const minReach = Math.abs(rig.L1 - rig.L2) + 0.02;
      if (dist > maxReach) {
        dist = maxReach;
        IK.delta.setLength(dist);
        IK.ankle.copy(IK.hip).add(IK.delta);
      } else if (dist < minReach) {
        dist = minReach;
        IK.delta.setLength(dist);
        IK.ankle.copy(IK.hip).add(IK.delta);
      }
      dist = Math.max(dist, 1e-5);
      IK.dir.copy(IK.delta).multiplyScalar(1 / dist);
      const along = (rig.L1 * rig.L1 - rig.L2 * rig.L2 + dist * dist) / (2 * dist);
      const height = Math.sqrt(Math.max(0, rig.L1 * rig.L1 - along * along));
      IK.perp.copy(IK.pole).addScaledVector(IK.dir, -IK.pole.dot(IK.dir));
      if (IK.perp.lengthSq() < 1e-6) IK.perp.set(0, 0, -1).addScaledVector(IK.dir, IK.dir.z);
      IK.perp.normalize();
      IK.knee.copy(IK.hip).addScaledVector(IK.dir, along).addScaledVector(IK.perp, height);
      rig.knee.copy(IK.knee);
      rig.ankle.copy(IK.ankle);

      // Thigh: hip -> knee.
      rig.thigh.position.copy(IK.hip);
      IK.seg.copy(IK.knee).sub(IK.hip);
      const l1 = Math.max(IK.seg.length(), 1e-5);
      rig.thigh.quaternion.setFromUnitVectors(Y_AXIS, IK.seg.multiplyScalar(1 / l1));
      rig.thigh.scale.set(1, l1, 1);
      // Shin: knee -> ankle.
      rig.shin.position.copy(IK.knee);
      IK.seg.copy(IK.ankle).sub(IK.knee);
      const l2 = Math.max(IK.seg.length(), 1e-5);
      rig.shin.quaternion.setFromUnitVectors(Y_AXIS, IK.seg.multiplyScalar(1 / l2));
      rig.shin.scale.set(1, l2, 1);

      rig.hipBall.position.copy(IK.hip);
      rig.kneeBall.position.copy(IK.knee);
      if (rig.pad) {
        rig.pad.position.set(IK.knee.x + rig.side * 0.038, IK.knee.y - 0.02, IK.knee.z - 0.048);
      }
      rig.boot.position.copy(IK.ankle);
      // Keep the boot sole level with the road while transitioning to/from stop.
      rig.boot.rotation.set(-totalPitch * b, rig.side * 0.16 * b, -totalRoll * b);
    }
  }

  get riderPose() {
    return {
      stopBlend: +this._stopBlend.toFixed(3),
      stopTarget: this._stopTarget,
      legs: this._legRigs.map((rig) => ({
        side: rig.side,
        knee: rig.knee.toArray().map((v) => +v.toFixed(3)),
        ankle: rig.ankle.toArray().map((v) => +v.toFixed(3)),
        soleY: +(rig.boot.position.y - 0.106).toFixed(4),
      })),
    };
  }

  // Impact feedback for the rider and suspension. Kept separate from the
  // chassis transform so the rider visibly reacts independently of the bike.
  applyImpact(strength = 1, nx = 0, nz = 1) {
    const s = clamp(strength, 0.2, 1.8);
    this._riderJolt.t = this._riderJolt.duration;
    this._riderJolt.amount = Math.min(1, 0.35 + s * 0.45);
    this._riderJolt.side = Math.sign(nx) || 0;
    this._riderJolt.dirZ = nz;
    this._frontKick = Math.max(this._frontKick, 0.055 * s * (nz > 0 ? 1 : 0.55));
    this._rearKick = Math.max(this._rearKick, 0.04 * s);
  }

  setRiderCustomization(config) {
    this.riderConfig = { ...this.riderConfig, ...config };
    this.buildRider();
  }

  setSteer(value) {
    this.steerTarget = value;
  }

  setIndicator(dir) {
    this.indicatorDir = dir;
  }

  breakMirror(side) {
    if (side !== 'left' && side !== 'right') return false;
    if (this.mirrorsBroken[side]) return false;
    this.mirrorsBroken[side] = true;
    this.applyMirrorState();
    return true;
  }

  repairMirrors() {
    this.mirrorsBroken.left = false;
    this.mirrorsBroken.right = false;
    this.applyMirrorState();
  }

  applyMirrorState() {
    for (const side of ['left', 'right']) {
      const broken = this.mirrorsBroken[side];
      const glass = this.mirrorGlassMeshes[side];
      const mg = this.mirrorGroups[side];
      if (!glass || !mg) continue;
      glass.material = broken
        ? this.mats.mirrorBroken
        : (side === 'left' ? this.mats.mirrorLeft : this.mats.mirrorRight);
      mg.rotation.z = broken ? (side === 'left' ? 0.6 : -0.6) : 0;
      mg.rotation.x = broken ? 0.45 : 0;
    }
  }

  // Renders the scene behind the bike into the left/right mirror targets,
  // alternating sides each frame to keep GPU overhead low.
  renderMirrors(renderer) {
    if (this.mode === 'orbit' || !this.mirrorCameras) return;
    this._mirrorFrame++;
    const side = this._mirrorFrame % 2 === 0 ? 'left' : 'right';
    if (this.mirrorsBroken[side]) return;

    const cam = this.mirrorCameras[side];
    const sign = side === 'left' ? -1 : 1;
    const x = this.group.position.x;
    const eyeH = this.eyeHeight;
    cam.position.set(x + sign * 0.34, eyeH, this.eyeZ + 0.05);
    cam.lookAt(x + sign * 2.1, eyeH - 0.25, 34);

    const prevTarget = renderer.getRenderTarget();
    const wasRiderVisible = this.rider.visible;
    this.rider.visible = false;
    renderer.setRenderTarget(this.mirrorTargets[side]);
    renderer.render(this.scene, cam);
    renderer.setRenderTarget(prevTarget);
    this.rider.visible = wasRiderVisible;
  }

  setNightFactor(night) {
    this.mats.headlight.emissiveIntensity = 0.3 + night * 4.2;
    this.mats.taillight.emissiveIntensity = 0.5 + night * 3.2;
    this.mats.screen.emissiveIntensity = 0.5 + night * 0.6;
    if (this.spot) this.spot.intensity = night * 55;
  }

  setCameraMode(mode) {
    if (mode === 'first') this.mode = 'first';
    else if (mode === 'orbit') this.mode = 'orbit';
    else this.mode = 'chase';
    this.rider.visible = this.mode !== 'first';
    this.cameraSnap = true;
    return this.mode;
  }

  toggleCamera() {
    const next = this.mode === 'chase' ? 'first' : this.mode === 'first' ? 'orbit' : 'chase';
    return this.setCameraMode(next);
  }

  orbitBy(dx, dy) {
    this.orbitYaw = clamp(this.orbitYaw - dx * 0.0065, -Math.PI, Math.PI);
    this.orbitPitch = clamp(this.orbitPitch + dy * 0.005, 0.06, 0.85);
  }

  resetOrbit() {
    this.orbitYaw = 0;
    this.orbitPitch = 0.22;
    this.orbitDistance = 5.1;
  }

  update(delta, speed, playerX, state = null) {
    this._currentSpeed = speed;
    if (!(delta > 0)) {
      // Zero-delta calls (reset / bike swap while parked) snap the pose.
      this.rider.position.set(0, 0, 0);
      this.rider.rotation.x = 0;
      this._riderPitch = 0;
      this._applyRiderLegs(0, speed, true);
      return;
    }
    this._blinkTime += delta;
    const blinkOn = Math.floor(this._blinkTime * 4) % 2 === 0;
    this.mats.indLeft.emissiveIntensity = this.indicatorDir < 0 && blinkOn ? 3.0 : 0.05;
    this.mats.indRight.emissiveIntensity = this.indicatorDir > 0 && blinkOn ? 3.0 : 0.05;

    const lean = state?.lean ?? 0;
    const steering = state?.steer ?? this.steerTarget;
    const frontAngle = state?.frontAngle ?? -steering * 0.2;
    const acceleration = state?.acceleration ?? 0;
    this.steer = steering;
    this.group.position.x = playerX;
    this.group.rotation.z = -lean;
    this.group.rotation.y = -lean * 0.1;
    this.rider.rotation.z = -lean * 0.09;

    const pitchTarget = clamp(acceleration * 0.0032, -0.045, 0.028);
    this._pitch = damp(this._pitch, pitchTarget, 9, delta);
    this.group.rotation.x = this._pitch;

    // Impact response: chassis rolls/pitches and compresses on its springs
    // while the rider (a separate group) is thrown with a short damped jolt.
    const impact = state?.impact;
    if (impact) {
      this.group.rotation.z -= impact.roll;
      this.group.rotation.x += impact.pitch;
      this.chassisGroup.position.y = impact.bounce;
      this.rider.rotation.z -= impact.riderRoll;
    } else {
      this.chassisGroup.position.y = 0;
    }

    if (this.front) this.front.rotation.y = frontAngle;

    // Rotating wheels use each model's real rolling radius.
    for (const entry of this.wheels) {
      entry.mesh.rotation.x -= (speed * delta) / entry.radius;
    }

    // Suspension travel: small non-negative bumps plus brake dive; wheels
    // only ever move upward from the road so they never sink through it.
    const moving = clamp(speed / 10, 0, 1);
    this._rideTime += delta * (0.8 + Math.min(speed / 32, 1.5));
    const t = this._rideTime;
    const travelAmp = (this.spec.style === 'adv' ? 0.017 : 0.011) * moving + 0.0025;
    const dive = clamp(-acceleration * 0.0011, 0, 0.016) * moving;
    this._frontKick = damp(this._frontKick, 0, 7.5, delta);
    this._rearKick = damp(this._rearKick, 0, 7.5, delta);
    const frontTarget = Math.max(0,
      (0.5 + 0.5 * Math.sin(t * 8.4)) * travelAmp
      + (0.5 + 0.5 * Math.sin(t * 17.3 + 0.8)) * travelAmp * 0.35 + dive + this._frontKick
    );
    const rearTarget = Math.max(0,
      (0.5 + 0.5 * Math.sin(t * 6.7 + 1.2)) * travelAmp * 0.9
      + (0.5 + 0.5 * Math.sin(t * 14.1)) * travelAmp * 0.28 + this._rearKick
    );
    this._frontTravel = damp(this._frontTravel, frontTarget, 18, delta);
    this._rearTravel = damp(this._rearTravel, rearTarget, 18, delta);
    if (this.frontSusp) this.frontSusp.position.y = this._frontTravel;
    if (this.rearSusp) this.rearSusp.position.y = this._rearTravel;

    // Rider torso responds to acceleration/braking (and relaxes at a stop).
    const bodyPitch = clamp(acceleration * 0.0011, -0.055, 0.03) * (1 - this._stopBlend);
    this._riderPitch = damp(this._riderPitch, bodyPitch, 6, delta);

    // Damped rider jolt after a collision.
    const jolt = this._riderJolt;
    let joltK = 0;
    if (jolt.t > 0) {
      jolt.t = Math.max(0, jolt.t - delta);
      const q = jolt.t / jolt.duration;
      joltK = q * q * jolt.amount;
    }
    this.rider.rotation.x = this._riderPitch - jolt.dirZ * joltK * 0.3;
    if (joltK > 0) {
      this.rider.rotation.z += jolt.side * joltK * 0.24;
      this.rider.position.x = -jolt.side * joltK * 0.075;
      this.rider.position.z = jolt.dirZ * joltK * 0.045;
      this.rider.position.y = -Math.abs(joltK) * 0.02;
    } else {
      this.rider.position.set(0, 0, 0);
    }

    // Stop-balance legs: feet stay on the pegs while moving and smoothly
    // deploy to the asphalt as the bike comes to rest.
    this._applyRiderLegs(delta, speed, false);
  }

  updateCamera(playerX, delta, state = null) {
    const camera = this.camera;
    const lean = state?.lean ?? 0;
    const steering = state?.steer ?? this.steer;
    const shake = state?.shake ?? 0;
    const shakePhase = state?.shakePhase ?? 0;
    const impactRoll = state?.impactRoll ?? 0;
    const shakeX = Math.sin(shakePhase * 37.7) * 0.2 * shake;
    const shakeY = Math.cos(shakePhase * 47.3) * 0.14 * shake;
    const k = this.cameraSnap ? 1 : 1 - Math.exp(-(this.mode === 'first' ? 16 : this.mode === 'orbit' ? 10 : 7.5) * delta);
    this.cameraSnap = false;

    const targetFov = this.mode === 'first' ? 70 : this.mode === 'orbit' ? 54 : 58;
    if (Math.abs(camera.fov - targetFov) > 0.01) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }

    if (this.mode === 'first') {
      const eyeH = this.eyeHeight;
      const eyeX = playerX + Math.sin(lean) * eyeH + steering * 0.03 + shakeX * 0.35;
      this._camTarget.set(eyeX, eyeH + shakeY, this.eyeZ);
      camera.position.lerp(this._camTarget, k);
      camera.lookAt(eyeX + steering * 2.8, eyeH - 0.10 - shakeY * 0.5, -42);
      camera.rotateZ(lean * 0.4 + shakeX * 0.02);
    } else if (this.mode === 'orbit') {
      const horiz = Math.cos(this.orbitPitch) * this.orbitDistance;
      const oy = 0.82 + Math.sin(this.orbitPitch) * this.orbitDistance;
      const ox = playerX + Math.sin(this.orbitYaw) * horiz;
      const oz = Math.cos(this.orbitYaw) * horiz;
      this._camTarget.set(ox + shakeX, Math.max(0.55, oy + shakeY), oz);
      camera.position.lerp(this._camTarget, k);
      camera.lookAt(playerX, 0.82, -0.05);
    } else {
      // Chase camera: behind and above the 2.1 m bike with a clear view of the
      // road ahead and proportional traffic around the rider.
      const speedBob = 0;
      this._camTarget.set(playerX * 0.62 + shakeX, 2.12 + shakeY + speedBob, 5.75);
      camera.position.lerp(this._camTarget, k);
      camera.lookAt(playerX * 0.94 + shakeX * 0.25, 1.06, -10);
      camera.rotateZ(lean * 0.055 + impactRoll);
    }
  }

  dispose() {
    this._legRigs = [];
    disposeGeometry(this.group);
    const seen = new Set();
    for (const material of Object.values(this.mats)) {
      if (material && !seen.has(material)) {
        seen.add(material);
        material.dispose();
      }
    }
    this.mirrorTargets.left.dispose();
    this.mirrorTargets.right.dispose();
    this.crackedTex.dispose();
    this.group.removeFromParent();
  }
}
