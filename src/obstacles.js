import * as THREE from 'three';
import { ROAD, BIKE } from './config.js';
import { createSeededRandom, JUNCTIONS } from './placement.js';
import { createLoftGeometry, createWheelGeometry, WHEEL_MATERIAL } from './geometry.js';
import { sweptObbMotion } from './collision.js';

// Emergency-lane obstacles: parked heavy trucks, broken-down cars, roadside
// emergency vehicles with beacons, warning triangles, and cones/barriers.
// Placed strictly in the emergency lane outside the solid white edge line
// (x = +-7.05) and inside the guardrail (x = +-9.3), clear of all junctions.

const EMERGENCY_X = 8.1; // centre of emergency strip (clear of lane 0/3 at +-5.25)
const JUNCTION_CLEARANCE = 44; // keep well clear of junction mouths & exit arcs

export class ObstacleSystem {
  constructor(scene) {
    this.root = new THREE.Group();
    scene.add(this.root);

    this.span = ROAD.segment;
    this.randomSeed = 0x4f425354; // "OBST"
    this.random = createSeededRandom(this.randomSeed);

    this.box = new THREE.BoxGeometry(1, 1, 1);
    this.coneGeo = new THREE.ConeGeometry(0.22, 0.58, 8);
    this.triangleGeo = new THREE.ConeGeometry(0.28, 0.42, 3);
    this.wheelGeo = createWheelGeometry(0.36);

    this.mats = {
      truck: new THREE.MeshStandardMaterial({ color: 0x5c6873, metalness: 0.45, roughness: 0.45 }),
      car: new THREE.MeshStandardMaterial({ color: 0x8e3b36, metalness: 0.5, roughness: 0.32 }),
      emergency: new THREE.MeshStandardMaterial({ color: 0xf0f4f8, metalness: 0.35, roughness: 0.3 }),
      stripe: new THREE.MeshStandardMaterial({ color: 0xe67e22, roughness: 0.4 }),
      cone: new THREE.MeshStandardMaterial({ color: 0xff5a1f, roughness: 0.5 }),
      triangle: new THREE.MeshStandardMaterial({
        color: 0xff2a2a, emissive: 0xff1a1a, emissiveIntensity: 0.6, roughness: 0.4,
      }),
      hazard: new THREE.MeshStandardMaterial({
        color: 0x8a4b00, emissive: 0xff9d00, emissiveIntensity: 0.1, roughness: 0.3,
      }),
      beaconRed: new THREE.MeshStandardMaterial({
        color: 0x660000, emissive: 0xff1c1c, emissiveIntensity: 0.2, roughness: 0.2,
      }),
      beaconBlue: new THREE.MeshStandardMaterial({
        color: 0x001a66, emissive: 0x2675ff, emissiveIntensity: 0.2, roughness: 0.2,
      }),
      trim: new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: 0.7 }),
    };

    this.geometries = {
      truckBody: createLoftGeometry([
        { z: -3.2, halfWidth: 0.92, bottom: 0.45, top: 2.45 },
        { z: 3.2, halfWidth: 0.94, bottom: 0.45, top: 2.45 },
      ]),
      carBody: createLoftGeometry([
        { z: -2.0, halfWidth: 0.78, bottom: 0.32, top: 0.96 },
        { z: 0.0, halfWidth: 0.85, bottom: 0.32, top: 1.38 },
        { z: 2.0, halfWidth: 0.78, bottom: 0.32, top: 0.96 },
      ]),
    };

    this.obstacles = [];
    this._hit = { hit: false, depth: 0, nx: 0, nz: 0 };
    this._blinkTime = 0;

    this.buildObstacles();
  }

  zoneClear(z) {
    for (const j of JUNCTIONS) {
      if (Math.abs(z - j.z) < JUNCTION_CLEARANCE) return false;
    }
    for (const other of this.obstacles) {
      if (Math.abs(z - other.z) < 42) return false;
    }
    return true;
  }

  buildObstacles() {
    // 5 well-spaced emergency-lane obstacles across the 600 m repeating segment.
    const kinds = ['breakdown', 'truck', 'emergency', 'roadwork', 'breakdown'];
    for (let i = 0; i < kinds.length; i++) {
      let z = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        const candidate = 20 - this.random() * (this.span - 30);
        if (this.zoneClear(candidate)) {
          z = candidate;
          break;
        }
      }
      if (z === null) continue;

      const side = this.random() < 0.5 ? -1 : 1;
      const kind = kinds[i];
      const obs = this.createObstacle(kind, side, z);
      this.obstacles.push(obs);
      this.root.add(obs.group);
    }
  }

  createObstacle(kind, side, z) {
    const group = new THREE.Group();
    const x = side * EMERGENCY_X;
    group.position.set(x, 0, z);

    let halfWidth = 0.88;
    let halfLength = 2.05;
    let hasBeacons = false;

    if (kind === 'truck') {
      halfWidth = 0.96;
      halfLength = 3.25;
      const body = new THREE.Mesh(this.geometries.truckBody, this.mats.truck);
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      for (const wz of [-2.1, 2.1]) {
        for (const ws of [-1, 1]) {
          const w = new THREE.Mesh(this.wheelGeo, WHEEL_MATERIAL);
          w.position.set(ws * 0.86, 0.36, wz);
          group.add(w);
        }
      }
      this.addHazardLights(group, 0.8, 0.72, 3.22);
    } else if (kind === 'emergency') {
      halfWidth = 0.88;
      halfLength = 2.15;
      hasBeacons = true;
      const body = new THREE.Mesh(this.geometries.carBody, this.mats.emergency);
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      const stripe = new THREE.Mesh(this.box, this.mats.stripe);
      stripe.scale.set(1.74, 0.16, 2.8);
      stripe.position.set(0, 0.72, 0);
      group.add(stripe);

      const redBar = new THREE.Mesh(this.box, this.mats.beaconRed);
      redBar.scale.set(0.45, 0.14, 0.25);
      redBar.position.set(-0.24, 1.46, 0);
      group.add(redBar);

      const blueBar = new THREE.Mesh(this.box, this.mats.beaconBlue);
      blueBar.scale.set(0.45, 0.14, 0.25);
      blueBar.position.set(0.24, 1.46, 0);
      group.add(blueBar);

      for (const wz of [-1.3, 1.3]) {
        for (const ws of [-1, 1]) {
          const w = new THREE.Mesh(this.wheelGeo, WHEEL_MATERIAL);
          w.position.set(ws * 0.78, 0.36, wz);
          group.add(w);
        }
      }
      this.addHazardLights(group, 0.65, 0.68, 2.02);
      this.addWarningTriangle(group, 6.5);
    } else if (kind === 'roadwork') {
      halfWidth = 0.75;
      halfLength = 2.2;
      for (let c = -1; c <= 1; c++) {
        const cone = new THREE.Mesh(this.coneGeo, this.mats.cone);
        cone.position.set(c * 0.25, 0.29, c * 1.4);
        cone.castShadow = true;
        group.add(cone);
      }
      const barrier = new THREE.Mesh(this.box, this.mats.stripe);
      barrier.scale.set(1.35, 0.72, 0.16);
      barrier.position.set(0, 0.48, 0);
      barrier.castShadow = true;
      group.add(barrier);
      this.addHazardLights(group, 0.55, 0.9, 0.08);
    } else {
      // broken-down car with warning triangle behind it
      halfWidth = 0.86;
      halfLength = 2.05;
      const body = new THREE.Mesh(this.geometries.carBody, this.mats.car);
      body.castShadow = true;
      body.receiveShadow = true;
      group.add(body);

      for (const wz of [-1.3, 1.3]) {
        for (const ws of [-1, 1]) {
          const w = new THREE.Mesh(this.wheelGeo, WHEEL_MATERIAL);
          w.position.set(ws * 0.78, 0.36, wz);
          group.add(w);
        }
      }
      this.addHazardLights(group, 0.65, 0.68, 2.02);
      this.addWarningTriangle(group, 7.5);
    }

    return {
      group,
      kind,
      side,
      x,
      z,
      prevZ: z,
      initialZ: z,
      halfWidth,
      halfLength,
      hasBeacons,
      contact: false,
      lastCollisionTime: null,
      source: 'obstacle',
      type: kind,
      currentSpeed: 0,
    };
  }

  addHazardLights(group, hx, hy, hz) {
    for (const s of [-1, 1]) {
      const rear = new THREE.Mesh(this.box, this.mats.hazard);
      rear.scale.set(0.22, 0.12, 0.08);
      rear.position.set(s * hx, hy, hz);
      group.add(rear);
      const front = new THREE.Mesh(this.box, this.mats.hazard);
      front.scale.set(0.22, 0.12, 0.08);
      front.position.set(s * hx, hy, -hz);
      group.add(front);
    }
  }

  addWarningTriangle(group, offsetZ) {
    const tri = new THREE.Mesh(this.triangleGeo, this.mats.triangle);
    tri.position.set(0, 0.21, offsetZ);
    tri.rotation.y = Math.PI;
    group.add(tri);
  }

  reset() {
    this._blinkTime = 0;
    for (const obs of this.obstacles) {
      obs.z = obs.initialZ;
      obs.prevZ = obs.initialZ;
      obs.contact = false;
      obs.lastCollisionTime = null;
      obs.group.position.z = obs.z;
    }
  }

  update(delta, playerSpeed) {
    if (!(delta > 0)) return;
    this._blinkTime += delta;
    const move = playerSpeed * delta;
    for (const obs of this.obstacles) {
      obs.prevZ = obs.z;
      obs.z += move;
      if (obs.z > 24) {
        while (obs.z > 24) obs.z -= this.span;
        obs.prevZ = obs.z - move;
      }
      obs.group.position.z = obs.z;
    }

    const hazardOn = Math.floor(this._blinkTime * 2.4) % 2 === 0;
    this.mats.hazard.emissiveIntensity = hazardOn ? 2.6 : 0.08;

    const beaconPhase = Math.floor(this._blinkTime * 6) % 2 === 0;
    this.mats.beaconRed.emissiveIntensity = beaconPhase ? 3.4 : 0.15;
    this.mats.beaconBlue.emissiveIntensity = beaconPhase ? 0.15 : 3.4;
  }

  checkCollision(playerX, playerXPrev = playerX) {
    let best = null;
    const xPrev = Number.isFinite(playerXPrev) ? playerXPrev : playerX;
    const halfW = this.playerHalfWidth ?? BIKE.bikeHalfWidth;
    const halfL = this.playerHalfLength ?? BIKE.bikeHalfLength;
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      const minZ = Math.min(obs.prevZ, obs.z);
      const maxZ = Math.max(obs.prevZ, obs.z);
      if (maxZ < -(obs.halfLength + halfL + 1) || minZ > (obs.halfLength + halfL + 1)) {
        obs.contact = false;
        continue;
      }
      const sideReach = obs.halfWidth + halfW + 2 + Math.abs(playerX - xPrev);
      if (Math.abs(obs.x - playerX) > sideReach) {
        obs.contact = false;
        continue;
      }
      // Both bodies move laterally and longitudinally in the player's frame,
      // so sweep the full 2D relative motion (0.35 m sub-steps).
      const hit = sweptObbMotion(
        xPrev, 0, playerX, 0, halfW, halfL, 0,
        obs.x, obs.prevZ, obs.x, obs.z, obs.halfWidth, obs.halfLength, 0, this._hit
      );
      if (!hit) {
        obs.contact = false;
        continue;
      }
      const fresh = !obs.contact;
      obs.contact = true;
      const result = {
        vehicle: obs,
        fresh,
        depth: this._hit.depth,
        nx: this._hit.nx,
        nz: this._hit.nz,
      };
      if (
        !best ||
        (result.fresh && !best.fresh) ||
        (result.fresh === best.fresh && result.depth > best.depth)
      ) {
        best = result;
      }
    }
    return best;
  }

  dispose() {
    this.box.dispose();
    this.coneGeo.dispose();
    this.triangleGeo.dispose();
    this.wheelGeo.dispose();
    this.geometries.truckBody.dispose();
    this.geometries.carBody.dispose();
    for (const mat of Object.values(this.mats)) mat.dispose();
    this.root.removeFromParent();
  }
}
