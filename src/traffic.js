import * as THREE from 'three';
import { LANES, BIKE } from './config.js';
import { clamp } from './utils.js';
import { createSeededRandom, SIDE_ROAD } from './placement.js';
import { createWheelGeometry, WHEEL_MATERIAL } from './geometry.js';
import { obbOverlap, sweptObbMotion } from './collision.js';
import { makeVehicleModels } from './vehicleModels.js';
import { createContactShadowMaterial, disposeContactShadowTexture } from './contactShadows.js';
import {
  getHumanGeometry, disposeHumanGeometries, HUMAN_MATERIAL, randomProfile,
} from './humans.js';

// Muted real-world paint palette for private cars and SUVs.
const CAR_COLORS = [
  0xe6e7e8, 0xd9dbdc, 0xb4b9be, 0x7c828a, 0x4a4f56, 0x22252a,
  0x9b2424, 0x6e1b1e, 0x214b7a, 0x182b47, 0x2c5a45, 0xb7a487,
  0x3f6f88, 0xcfd2d4,
];
const COMMERCIAL_COLORS = [0xe9eaeb, 0xd5d7d9, 0x2f5fa8, 0xa52a2a, 0x3d7a55, 0x2e3338, 0xc9992e];
const MOTO_COLORS = [0x9b2424, 0x22252a, 0x214b7a, 0xc9ccd0, 0xd6a41f, 0x2c5a45, 0xe6e7e8];

const HIGHWAY_POOL_SIZE = 56;
const CROSS_POOL_SIZE = 12;
// Approximate kerb weights (kg) used for collision impulses. The player bike
// plus rider is 285 kg (see COLLISION_MASSES in main.js).
const VEHICLE_MASS = { car: 1450, suv: 1850, bus: 11000, truck: 12500, moto: 210 };
// Spawn exclusion window around junction centres (local z = vehicle.z - junction.z):
// a new car may appear at least 58 m before a junction (room to brake for a
// red) or at least 30 m past it (well clear of the junction box and its
// turning cross traffic).
const SPAWN_CLEAR_BEFORE_JUNCTION = 58;
const SPAWN_CLEAR_PAST_JUNCTION = 30;

// Driving personalities. All are physically plausible; they differ in how
// patiently a driver waits before overtaking, how large a gap they accept and
// how quickly they accelerate.
const PERSONALITIES = [
  { name: 'calm', aggression: 0.2, caution: 1.35, speedBias: 0.93, cooldown: [6.5, 11] },
  { name: 'normal', aggression: 0.5, caution: 1.0, speedBias: 1.0, cooldown: [4.5, 8] },
  { name: 'brisk', aggression: 0.85, caution: 0.78, speedBias: 1.07, cooldown: [3.5, 6.5] },
];

function moveToward(value, target, maxDelta) {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

function randomRange(random, range) {
  return range[0] + random() * (range[1] - range[0]);
}

export class TrafficSystem {
  constructor(scene, preset) {
    this.root = new THREE.Group();
    scene.add(this.root);

    this.randomSeed = 0x54524146; // "TRAF"
    this.random = createSeededRandom(this.randomSeed);
    this.models = makeVehicleModels();
    this.crossTraffic = null;
    this.emptyGeometry = new THREE.BufferGeometry();
    this.wheelGeometryCache = new Map();

    this.mats = {
      glass: new THREE.MeshPhysicalMaterial({
        color: 0xbcd2dd,
        metalness: 0.12,
        roughness: 0.05,
        reflectivity: 0.9,
        transparent: true,
        opacity: 0.32,
        envMapIntensity: 1.7,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        depthWrite: false,
        side: THREE.FrontSide,
      }),
      trim: new THREE.MeshStandardMaterial({ color: 0x24282d, metalness: 0.25, roughness: 0.72 }),
      chrome: new THREE.MeshStandardMaterial({ color: 0xbac2ca, metalness: 0.9, roughness: 0.22, envMapIntensity: 1.3 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x121417, metalness: 0.15, roughness: 0.9 }),
      interior: new THREE.MeshStandardMaterial({ color: 0x20242a, roughness: 0.92 }),
      headlight: new THREE.MeshStandardMaterial({
        color: 0xfff6dc, emissive: 0xfff0c4, emissiveIntensity: 0.3, roughness: 0.18, metalness: 0.1,
      }),
      taillight: new THREE.MeshStandardMaterial({
        color: 0x8a1111, emissive: 0xff1f1f, emissiveIntensity: 0.75, roughness: 0.25,
      }),
    };

    // Soft ground-contact decals under every vehicle (opacity driven by preset
    // and time of day in setPreset / setNightFactor).
    this.contactMat = createContactShadowMaterial(0.46);
    this.contactEnabled = preset.contactShadows !== false;
    this.nightFactor = 0;
    this.contactPlane = new THREE.PlaneGeometry(1, 1);

    this.pool = [];
    this.crossPool = [];
    this.active = [];
    this.spawnTimer = 0.65;
    this.density = 1;
    this.presetTrafficCount = preset.trafficCount;
    this.maxActive = preset.trafficCount;
    this.drawDistance = preset.drawDistance;
    this._hit = { hit: false, depth: 0, nx: 0, nz: 0 };
    this._pairHit = { hit: false, depth: 0, nx: 0, nz: 0 };
    this._blinkTime = 0;
    this.onHorn = null;

    for (let i = 0; i < HIGHWAY_POOL_SIZE; i++) this.createFleetVehicle(this.pool, 'highway');
    for (let i = 0; i < CROSS_POOL_SIZE; i++) this.createFleetVehicle(this.crossPool, 'cross');
  }

  wheelGeometryFor(radius) {
    const key = radius.toFixed(3);
    if (!this.wheelGeometryCache.has(key)) {
      this.wheelGeometryCache.set(key, createWheelGeometry(radius));
    }
    return this.wheelGeometryCache.get(key);
  }

  createFleetVehicle(fleet, ownership) {
    const vehicle = this.createVehicle();
    vehicle.fleet = fleet;
    vehicle.ownership = ownership;
    vehicle.active = false;
    vehicle.group.visible = false;
    this.root.add(vehicle.group);
    fleet.push(vehicle);
    return vehicle;
  }

  // Junction traffic borrows the exact same pooled vehicle model/material set.
  registerCrossVehicle(vehicle) {
    vehicle.ownership = 'cross';
    vehicle.fleet = this.crossPool;
  }

  createVehicle() {
    const group = new THREE.Group();
    // Sprung body: paint, glass, trim, lights and interior tilt/bounce here
    // during an impact while the wheels and contact shadow stay on the road.
    const body = new THREE.Group();
    group.add(body);
    const paint = new THREE.MeshStandardMaterial({
      color: 0xffffff, metalness: 0.6, roughness: 0.3, envMapIntensity: 0.95,
    });

    const meshes = {};
    const addMesh = (name, material, castShadow = false) => {
      const mesh = new THREE.Mesh(this.emptyGeometry, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = castShadow;
      body.add(mesh);
      meshes[name] = mesh;
      return mesh;
    };

    addMesh('paint', paint, true);
    const glass = addMesh('glass', this.mats.glass);
    glass.renderOrder = 3;
    addMesh('trim', this.mats.trim, true);
    addMesh('chrome', this.mats.chrome, false);
    addMesh('dark', this.mats.dark, false);
    addMesh('headlight', this.mats.headlight, false);
    addMesh('taillight', this.mats.taillight, false);

    const leftIndMat = new THREE.MeshStandardMaterial({
      color: 0x6b3d00, emissive: 0xff9900, emissiveIntensity: 0.05, roughness: 0.35,
    });
    const rightIndMat = new THREE.MeshStandardMaterial({
      color: 0x6b3d00, emissive: 0xff9900, emissiveIntensity: 0.05, roughness: 0.35,
    });
    addMesh('indLeft', leftIndMat);
    addMesh('indRight', rightIndMat);

    const wheels = [];
    for (let i = 0; i < 4; i++) {
      const wheel = new THREE.Mesh(this.emptyGeometry, WHEEL_MATERIAL);
      wheel.rotation.order = 'YXZ';
      wheel.castShadow = true;
      group.add(wheel);
      wheels.push(wheel);
    }

    // Near-field interior: seats, dashboard, steering wheel and occupants.
    const detail = new THREE.Group();
    body.add(detail);
    const interior = new THREE.Mesh(this.emptyGeometry, this.mats.interior);
    detail.add(interior);

    const occupants = [];
    for (let i = 0; i < 8; i++) {
      const human = new THREE.Mesh(this.emptyGeometry, HUMAN_MATERIAL);
      human.renderOrder = 2;
      human.visible = false;
      detail.add(human);
      occupants.push(human);
    }

    // Contact shadow decal (world-space footprint under the chassis).
    const contact = new THREE.Mesh(this.contactPlane, this.contactMat);
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.035;
    contact.renderOrder = 1;
    group.add(contact);

    return {
      group, body, paint, meshes, glass, wheels, interior, detail, occupants, leftIndMat, rightIndMat, contact,
      type: 'car', cfg: null, wheelRadius: 0.33, wheelSpin: 0, steerVis: 0, aiYaw: 0,
      mass: 1450, impact: null, impactSteer: 0, impactDecay: 0, damage: 0,
      lane: 0, targetLane: 0, laneChanging: false, laneChange: null, laneChangeCooldown: 0,
      blockedTime: 0, homeLane: 0,
      personality: PERSONALITIES[1],
      hornCooldown: 0, indicatorDir: 0,
      x: 0, z: -999, prevX: 0, prevZ: -999, halfWidth: 1, halfLength: 2,
      active: false, source: 'highway', ownership: 'highway', fleet: null,
      cruiseSpeed: 12, currentSpeed: 0, collided: false, inContact: false,
      hadCollision: false, passAwarded: false, minClearance: Infinity,
      headingYaw: 0, pathX: 0, pathZ: 0, signalCommit: null,
    };
  }

  configureVehicle(vehicle, type) {
    const cfg = this.models[type];
    vehicle.type = type;
    vehicle.cfg = cfg;
    vehicle.mass = VEHICLE_MASS[type] || 1450;
    vehicle.impact = null;
    vehicle.impactSteer = 0;
    vehicle.impactDecay = 0;
    vehicle.damage = 0;
    if (vehicle.body) {
      vehicle.body.position.set(0, 0, 0);
      vehicle.body.rotation.set(0, 0, 0);
    }
    vehicle.halfWidth = cfg.halfWidth;
    vehicle.halfLength = cfg.halfLength;
    vehicle.wheelRadius = cfg.wheelRadius;
    if (vehicle.contact) {
      vehicle.contact.scale.set(cfg.halfWidth * 2 + 1.1, cfg.halfLength * 2 + 1.0, 1);
    }

    const g = cfg.geometry;
    vehicle.meshes.paint.geometry = g.paint;
    vehicle.meshes.glass.geometry = g.glass;
    vehicle.meshes.trim.geometry = g.trim;
    vehicle.meshes.chrome.geometry = g.chrome;
    vehicle.meshes.dark.geometry = g.dark;
    vehicle.meshes.headlight.geometry = g.headlight;
    vehicle.meshes.taillight.geometry = g.taillight;
    vehicle.meshes.indLeft.geometry = g.indLeft;
    vehicle.meshes.indRight.geometry = g.indRight;
    vehicle.interior.geometry = g.interior;

    const palette = type === 'car' || type === 'suv' ? CAR_COLORS
      : type === 'moto' ? MOTO_COLORS : COMMERCIAL_COLORS;
    vehicle.paint.color.setHex(this.randomPick(palette));
    // Subtle per-vehicle paint finish variation (fleet, dusty or polished).
    vehicle.paint.roughness = 0.26 + this.random() * 0.14;

    vehicle.indicatorDir = 0;
    vehicle.leftIndMat.emissiveIntensity = 0.05;
    vehicle.rightIndMat.emissiveIntensity = 0.05;

    const wheelGeo = this.wheelGeometryFor(cfg.wheelRadius);
    const widthScale = cfg.wheelWidthScale || 1;
    const singleTrack = !!cfg.singleTrack;
    vehicle.wheels.forEach((wheel, i) => {
      const side = i % 2 === 0 ? -1 : 1;
      const z = i < 2 ? cfg.frontZ : cfg.rearZ;
      const visible = !singleTrack || i === 0 || i === 2;
      wheel.geometry = wheelGeo;
      wheel.visible = visible;
      wheel.position.set(singleTrack ? 0 : side * cfg.track, cfg.wheelRadius, z);
      // Motorcycle rear tyres are wider than front tyres.
      wheel.scale.set(singleTrack && i === 2 ? widthScale * 1.3 : widthScale, 1, 1);
      wheel.rotation.set(0, 0, 0);
    });
    vehicle.wheelSpin = 0;
    vehicle.steerVis = 0;
    vehicle.aiYaw = 0;

    // Drivers and passengers: one baked human mesh per occupied seat.
    let occupantIndex = 0;
    const addOccupant = (seatIndex) => {
      if (occupantIndex >= vehicle.occupants.length) return;
      const human = vehicle.occupants[occupantIndex++];
      const place = cfg.seats[seatIndex];
      if (!place) return;
      human.geometry = getHumanGeometry(randomProfile(this.random));
      human.position.set(place.x, cfg.occupantY, place.z);
      human.rotation.set(0, 0, 0);
      human.visible = true;
    };
    addOccupant(0);
    if (type === 'bus') {
      for (let i = 1; i < Math.min(cfg.seats.length, 5); i++) {
        if (this.random() > 0.3) addOccupant(i);
      }
    } else if (type === 'suv') {
      if (this.random() > 0.15) addOccupant(1);
      if (this.random() > 0.35) addOccupant(2);
      if (this.random() > 0.45) addOccupant(3);
      if (this.random() > 0.65) addOccupant(4);
    } else if (type === 'car') {
      if (this.random() > 0.3) addOccupant(1);
      if (this.random() > 0.6) addOccupant(2);
      if (this.random() > 0.78) addOccupant(3);
    } else if (type === 'truck') {
      if (this.random() > 0.5) addOccupant(1);
    }
    for (let i = occupantIndex; i < vehicle.occupants.length; i++) {
      vehicle.occupants[i].visible = false;
    }
  }

  randomPick(list) {
    return list[Math.floor(this.random() * list.length)];
  }

  // True when a potential spawn point is too close to a junction. New highway
  // cars must never appear inside an intersection, on top of a crosswalk, or
  // so close to a signalized stop line that they cannot stop for a red light.
  spawnZoneClear(z) {
    const junctions = this.crossTraffic ? this.crossTraffic.junctions : null;
    if (!junctions) return true;
    for (let i = 0; i < junctions.length; i++) {
      const local = z - junctions[i].group.position.z;
      if (local > -SPAWN_CLEAR_PAST_JUNCTION && local < SPAWN_CLEAR_BEFORE_JUNCTION) return false;
    }
    return true;
  }

  trySpawn() {
    if (this.active.length >= this.maxActive) return null;
    const vehicle = this.pool.find((v) => !v.active);
    if (!vehicle) return null;

    for (let attempt = 0; attempt < 12; attempt++) {
      const lane = Math.floor(this.random() * LANES.length);
      const z = -this.drawDistance - 8 - this.random() * 46;
      if (!this.spawnZoneClear(z)) continue;
      const type = this.weightedType();
      const cfg = this.models[type];
      const personality = PERSONALITIES[Math.floor(this.random() * PERSONALITIES.length)];
      const cruise = clamp((10 + this.random() * 9) * personality.speedBias, 9, 20);
      // Spawn gap must let the new car (at full cruise speed) brake to a stop
      // behind a leader that is already stationary, e.g. queued at a red light.
      const clearance = 4.5 + (cruise * cruise) / (2 * 8.5);
      if (this.laneBusy(lane, z, cfg.halfLength, clearance)) continue;

      this.configureVehicle(vehicle, type);
      vehicle.source = 'highway';
      vehicle.personality = personality;
      vehicle.lane = lane;
      vehicle.targetLane = lane;
      vehicle.homeLane = lane;
      vehicle.laneChanging = false;
      vehicle.laneChange = null;
      vehicle.laneChangeCooldown = 1.5;
      vehicle.blockedTime = 0;
      vehicle.hornCooldown = 0;
      vehicle.x = LANES[lane];
      vehicle.z = z;
      vehicle.prevX = vehicle.x;
      vehicle.prevZ = z;
      vehicle.cruiseSpeed = cruise;
      vehicle.currentSpeed = cruise * 0.9;
      vehicle.collided = false;
      vehicle.inContact = false;
      vehicle.hadCollision = false;
      vehicle.passAwarded = false;
      vehicle.minClearance = Infinity;
      vehicle.signalCommit = null;
      vehicle.active = true;
      vehicle.group.visible = true;
      vehicle.group.position.set(vehicle.x, 0, z);
      vehicle.group.rotation.set(0, 0, 0);
      this.active.push(vehicle);
      return vehicle;
    }
    return null;
  }

  weightedType() {
    let roll = this.random() * 100;
    if ((roll -= 42) <= 0) return 'car';
    if ((roll -= 24) <= 0) return 'suv';
    if ((roll -= 11) <= 0) return 'bus';
    if ((roll -= 15) <= 0) return 'truck';
    return 'moto';
  }

  reset() {
    for (const vehicle of this.pool) {
      vehicle.active = false;
      vehicle.inContact = false;
      vehicle.signalCommit = null;
      vehicle.laneChange = null;
      vehicle.laneChanging = false;
      vehicle.group.visible = false;
    }
    this.resetCrossVehicles();
    this.active.length = 0;
    this.random = createSeededRandom(this.randomSeed);
    this.spawnTimer = 0.65;
    this.crossTraffic?.reset();
  }

  resetCrossVehicles() {
    for (const vehicle of this.crossPool) {
      vehicle.active = false;
      vehicle.inContact = false;
      vehicle.group.visible = false;
      vehicle.junctionRuntime = null;
      vehicle.pathDef = null;
    }
  }

  // True while a junction vehicle is physically inside a highway lane: exit
  // cars driving down the lane towards their turn, or joining cars that have
  // reached the merge end of their join path. Once an exit car has turned onto
  // the side road it keeps the same z as the junction but is many metres to the
  // side, so it must not count as lane traffic there.
  crossCarInLane(other, laneIndex) {
    if (!other.active || !other.pathDef) return false;
    if (other.pathDef.laneIndex !== laneIndex) return false;
    const kind = other.pathDef.kind;
    if (kind !== 'exit' && kind !== 'join') return false;
    // Only the two outer lanes are ever used by turning junction traffic.
    if (laneIndex !== 0 && laneIndex !== 3) return false;
    const jz = other.junctionRuntime ? other.junctionRuntime.group.position.z : 0;
    const local = other.z - jz;
    if (kind === 'exit') {
      if (local < -20 || local > 80) return false;
    } else if (local < -34 || local > -3) {
      // Joining cars finish their curve at lane centre, local z = endZ (~-17.5).
      return false;
    }
    // Use the vehicle's actual oriented footprint: while a turning vehicle is
    // rotated, one corner reaches further sideways than its half width. It
    // counts as lane traffic as long as any part of its body still overlaps
    // the target lane's band, and stops counting the moment the whole body has
    // moved clear (onto the side road for exits, or out of the curve for a car
    // that was just adopted).
    const yaw = other.group.rotation.y;
    const extentX = other.halfWidth * Math.abs(Math.cos(yaw))
      + other.halfLength * Math.abs(Math.sin(yaw));
    const band = LANES[laneIndex] + (laneIndex === 3 ? 1.9 : -1.9);
    if (laneIndex === 3) return other.x - extentX < band;
    return other.x + extentX > band;
  }

  // Lane-hugging junction vehicles (exit cars and merging join cars) occupy a
  // highway lane, so highway cars must yield to them and never spawn on top of
  // them.
  laneBusyWithCross(laneIndex, z, halfLength, clearance) {
    if (!this.crossTraffic) return false;
    const list = this.crossTraffic.active;
    for (let i = 0; i < list.length; i++) {
      const other = list[i];
      if (!this.crossCarInLane(other, laneIndex)) continue;
      if (Math.abs(other.z - z) < clearance + halfLength + other.halfLength) return true;
    }
    return false;
  }

  // Look ahead for a red/amber signal at a signalized junction. Only vehicles
  // still on the approach side are controlled; once past the line they clear.
  signalControlFor(vehicle) {
    if (!this.crossTraffic) return null;
    // A car that was inside the dilemma zone when the light turned amber has
    // committed to crossing. It must not be re-captured by the red that
    // follows (it could no longer stop before the line), so the commit is
    // honoured until the car has cleared that junction or the light is green.
    const commit = vehicle.signalCommit;
    if (commit) {
      const commitLocal = vehicle.z - commit.group.position.z;
      const commitState = this.crossTraffic.getSignalState(commit.id).main;
      if (commitState === 'green' || commitLocal < -25 || commitLocal > 140) {
        vehicle.signalCommit = null;
      }
    }
    let nearest = null;
    let nearestLocal = Infinity;
    const junctionList = this.crossTraffic.junctions;
    for (let i = 0; i < junctionList.length; i++) {
      const junction = junctionList[i];
      if (!junction.signalized) continue;
      const jz = junction.group.position.z;
      if (jz > 6) continue;
      const local = vehicle.z - jz;
      if (local < 0 || local > 140) continue;
      if (local < nearestLocal) {
        nearestLocal = local;
        nearest = junction;
      }
    }
    if (!nearest) return null;
    const local = vehicle.z - nearest.group.position.z;
    const state = this.crossTraffic.getSignalState(nearest.id).main;
    const stopLineLocal = SIDE_ROAD.stopLocalZ;
    if (state === 'green') {
      // Green for the main road, but a side vehicle that was committed late
      // may still be finishing its crossing. Hold cars whose front bumper is
      // still upstream of the line until the carriageway is clear.
      if (local - vehicle.halfLength > stopLineLocal && this.crossTraffic.mainGreenBlocked(nearest)) {
        const stopCenterLocal = stopLineLocal + vehicle.halfLength + 1.0;
        return { dist: Math.max(0, local - stopCenterLocal), local, stopCenterLocal };
      }
      return null;
    }
    if (vehicle.signalCommit === nearest) return null;
    // The stop line spans the full carriageway at local z = stopLocalZ. A car's
    // front bumper is at (local - halfLength); once it is over the line the
    // car must clear the junction instead of stopping inside it.
    const frontGap = local - vehicle.halfLength - stopLineLocal;
    if (frontGap <= 0) {
      // Already over the line when the signal changed (or clearing after a
      // previous amber): let it clear and record the commit so the red that
      // follows never re-captures it inside the junction.
      vehicle.signalCommit = nearest;
      return null;
    }
    if (state === 'amber') {
      // Amber dilemma rule: commit only if the car physically cannot stop
      // before the stop line at maximum braking. Every other car keeps full
      // braking authority through the amber and the red and stops cleanly
      // short of the line (never creeping over it and accelerating again).
      const hardStopDist = (vehicle.currentSpeed * vehicle.currentSpeed) / (2 * 8.5)
        + vehicle.currentSpeed * 0.1;
      if (frontGap < hardStopDist) {
        vehicle.signalCommit = nearest;
        return null;
      }
    }
    // Stop with the front bumper ~1 m short of the line.
    const stopCenterLocal = stopLineLocal + vehicle.halfLength + 1.0;
    const dist = Math.max(0, local - stopCenterLocal);
    return { dist, local, stopCenterLocal };
  }

  // -------------------------------------------------------------------------
  // NPC lane-change planning (smooth, gap-checked, abortable)
  // -------------------------------------------------------------------------

  /** Physical lane occupancy: the vehicle's body overlaps a lane's band. */
  occupiesLane(other, laneIndex) {
    if (!other.active) return false;
    if (other.lane === laneIndex || (other.laneChanging && other.targetLane === laneIndex)) return true;
    return Math.abs(other.x - LANES[laneIndex]) < other.halfWidth + 1.68;
  }

  /**
   * Nearest traffic ahead of and behind `vehicle` in the target lane, with the
   * closing speed of a faster vehicle approaching from behind. Used both to
   * accept a lane change and to abort one that has become unsafe.
   */
  targetLaneGap(vehicle, targetLane) {
    let aheadGap = Infinity;
    let aheadSpeed = 0;
    let behindGap = Infinity;
    let behindClosing = 0;
    const active = this.active;
    for (let i = 0; i < active.length; i++) {
      const other = active[i];
      if (other === vehicle || !other.active) continue;
      if (!this.occupiesLane(other, targetLane)) continue;
      if (other.z < vehicle.z) {
        const gap = (vehicle.z - other.z) - (other.halfLength + vehicle.halfLength);
        if (gap < aheadGap) {
          aheadGap = gap;
          aheadSpeed = other.currentSpeed;
        }
      } else {
        const gap = (other.z - vehicle.z) - (other.halfLength + vehicle.halfLength);
        if (gap < behindGap) {
          behindGap = gap;
          behindClosing = other.currentSpeed - vehicle.currentSpeed;
        }
      }
    }
    // Junction traffic that is merging into or leaving through that lane.
    const cross = this.crossTraffic ? this.crossTraffic.active : null;
    if (cross) {
      for (let i = 0; i < cross.length; i++) {
        const other = cross[i];
        if (!this.crossCarInLane(other, targetLane)) continue;
        if (other.z < vehicle.z) {
          const gap = (vehicle.z - other.z) - (other.halfLength + vehicle.halfLength);
          if (gap < aheadGap) {
            aheadGap = gap;
            aheadSpeed = Math.abs(other.currentSpeed * Math.cos(other.group.rotation.y));
          }
        } else {
          const gap = (other.z - vehicle.z) - (other.halfLength + vehicle.halfLength);
          if (gap < behindGap) {
            behindGap = gap;
            behindClosing = 0;
          }
        }
      }
    }
    return { aheadGap, aheadSpeed, behindGap, behindClosing };
  }

  canEnterLane(vehicle, targetLane, playerX) {
    const p = vehicle.personality;
    const speed = Math.max(vehicle.currentSpeed, 6);
    const gap = this.targetLaneGap(vehicle, targetLane);
    const aheadNeed = (10 + speed * 0.85) * p.caution;
    const behindNeed = (7 + speed * 0.5) * p.caution + Math.max(0, gap.behindClosing) * 2.6;
    if (gap.aheadGap < aheadNeed) return false;
    if (gap.behindGap < behindNeed) return false;
    // Never swerve toward the player: the rider is not part of the AI pool,
    // so check their lateral position and the longitudinal window separately.
    const zWindow = vehicle.halfLength + BIKE.bikeHalfLength + 7 + speed * 0.55;
    if (Math.abs(vehicle.z) < zWindow
      && Math.abs(LANES[targetLane] - playerX) < vehicle.halfWidth + BIKE.bikeHalfWidth + 1.25) {
      return false;
    }
    return true;
  }

  tryStartLaneChange(vehicle, playerX) {
    // Only change lanes on open road, well clear of junction mouths.
    if (!this.spawnZoneClear(vehicle.z)) return false;
    if (vehicle.laneChange) return false;
    const candidates = [];
    if (vehicle.lane > 0) candidates.push(vehicle.lane - 1);
    if (vehicle.lane < LANES.length - 1) candidates.push(vehicle.lane + 1);
    if (candidates.length === 2) {
      // Brisk drivers prefer moving toward the inside (left) lane; calm
      // drivers tend to stay out of it unless it is clearly the only gap.
      const preferLeft = vehicle.personality.aggression > 0.6;
      candidates.sort((a, b) => {
        const sa = preferLeft ? a : -a;
        const sb = preferLeft ? b : -b;
        return sa - sb;
      });
    }
    for (const nextLane of candidates) {
      if (!this.canEnterLane(vehicle, nextLane, playerX)) continue;
      const p = vehicle.personality;
      // Realistic 2.8 - 4.2 s lane change: 3.5 m lateral travel, gentle yaw.
      const duration = clamp(randomRange(this.random, [2.6, 3.4])
        + p.caution * 0.55 - p.aggression * 0.35
        + Math.max(0, 14 - vehicle.currentSpeed) * 0.035, 2.4, 4.4);
      vehicle.laneChange = {
        fromX: vehicle.x,
        toX: LANES[nextLane],
        fromLane: vehicle.lane,
        toLane: nextLane,
        t: 0,
        duration,
        aborted: false,
        prevX: vehicle.x,
      };
      vehicle.targetLane = nextLane;
      vehicle.laneChanging = true;
      vehicle.indicatorDir = nextLane > vehicle.lane ? 1 : -1;
      return true;
    }
    return false;
  }

  abortLaneChange(vehicle) {
    const lc = vehicle.laneChange;
    if (!lc || lc.aborted) return;
    lc.aborted = true;
    lc.prevX = vehicle.x;
    lc.fromX = vehicle.x;
    lc.toX = LANES[lc.fromLane];
    lc.t = 0;
    lc.duration = clamp(1.4 + lc.duration * 0.25, 1.5, 2.4);
    vehicle.targetLane = lc.fromLane;
    const deltaX = lc.toX - vehicle.x;
    vehicle.indicatorDir = Math.abs(deltaX) < 0.08 ? 0 : (deltaX > 0 ? 1 : -1);
    const p = vehicle.personality;
    vehicle.laneChangeCooldown = Math.max(vehicle.laneChangeCooldown, randomRange(this.random, p.cooldown) * 0.6);
  }

  updateLaneChange(vehicle, delta) {
    const lc = vehicle.laneChange;
    if (!lc) {
      vehicle.x = LANES[vehicle.lane];
      vehicle.laneChanging = false;
      return;
    }
    // Mid-manoeuvre re-check: if the target lane suddenly closes up (a car
    // ahead brakes hard, or someone approaches fast from behind) and we are
    // not almost finished, steer smoothly back to the original lane.
    if (!lc.aborted && lc.t < 0.8) {
      const gap = this.targetLaneGap(vehicle, lc.toLane);
      const speed = Math.max(vehicle.currentSpeed, 4);
      const stopGap = (speed * speed) / (2 * 6.0);
      const aheadMin = Math.max(3.0, stopGap * 0.45);
      const behindMin = 1.8 + Math.max(0, gap.behindClosing) * 1.15;
      if (gap.aheadGap < aheadMin || gap.behindGap < behindMin) {
        this.abortLaneChange(vehicle);
      }
    }
    lc.t = Math.min(1, lc.t + delta / lc.duration);
    const t = lc.t;
    const s = t * t * (3 - 2 * t);
    const x = lc.fromX + (lc.toX - lc.fromX) * s;
    const lateralVelocity = ((lc.toX - lc.fromX) * 6 * t * (1 - t)) / lc.duration;
    vehicle.x = x;

    const yawTarget = clamp(-Math.atan2(lateralVelocity, Math.max(vehicle.currentSpeed, 3)), -0.15, 0.15);
    const k = 1 - Math.exp(-7 * delta);
    vehicle.aiYaw += (yawTarget - vehicle.aiYaw) * k;
    vehicle.steerVis += (clamp(yawTarget * 2.4, -0.34, 0.34) - vehicle.steerVis) * k;

    if (t >= 1) {
      const p = vehicle.personality;
      if (lc.aborted) {
        vehicle.lane = lc.fromLane;
        vehicle.targetLane = lc.fromLane;
      } else {
        vehicle.lane = lc.toLane;
        vehicle.targetLane = lc.toLane;
      }
      vehicle.x = LANES[vehicle.lane];
      vehicle.laneChanging = false;
      vehicle.laneChange = null;
      vehicle.indicatorDir = 0;
      vehicle.laneChangeCooldown = randomRange(this.random, p.cooldown);
      vehicle.blockedTime = 0;
    }
  }

  updateVehicleIndicators(vehicle, blinkOn) {
    const dir = vehicle.indicatorDir || 0;
    vehicle.leftIndMat.emissiveIntensity = dir < 0 && blinkOn ? 2.8 : 0.05;
    vehicle.rightIndMat.emissiveIntensity = dir > 0 && blinkOn ? 2.8 : 0.05;
  }

  resolveVehicleCollisions() {
    const active = this.active;
    const count = active.length;
    for (let i = 0; i < count; i++) {
      const a = active[i];
      if (!a.active) continue;
      for (let j = i + 1; j < count; j++) {
        const b = active[j];
        if (!b.active) continue;
        if (Math.abs(a.z - b.z) > a.halfLength + b.halfLength + 0.5) continue;
        if (Math.abs(a.x - b.x) > a.halfWidth + b.halfWidth + 0.5) continue;
        const hit = obbOverlap(
          a.x, a.z, a.halfWidth, a.halfLength, a.group.rotation.y,
          b.x, b.z, b.halfWidth, b.halfLength, b.group.rotation.y,
          this._pairHit
        );
        if (!hit) continue;
        const aIsTrailing = a.z >= b.z;
        const trailer = aIsTrailing ? a : b;
        const leader = aIsTrailing ? b : a;
        if (Math.abs(this._pairHit.nx) > Math.abs(this._pairHit.nz)) {
          // Lateral overlap: separate cleanly along X without snapping Z.
          const push = (this._pairHit.depth + 0.04) * 0.5;
          a.x += this._pairHit.nx * push;
          b.x -= this._pairHit.nx * push;
          a.group.position.x = a.x;
          b.group.position.x = b.x;
        } else {
          // Longitudinal overlap: trailing vehicle yields behind leader.
          const minCenterDist = trailer.halfLength + leader.halfLength + 0.35;
          trailer.z = Math.max(trailer.z, leader.z + minCenterDist);
          trailer.currentSpeed = Math.min(trailer.currentSpeed, leader.currentSpeed);
          trailer.group.position.z = trailer.z;
        }
      }
    }

    // Highway-vs-crossTraffic overlaps: separate using the full 2D MTV vector
    // rather than Z-only clamping. Cross-traffic vehicles remain anchored to
    // their junction PolyPath, so push the highway vehicle clear along (nx, nz)
    // and rely on its smooth damped lateral recovery to rejoin lane centre.
    const cross = this.crossTraffic ? this.crossTraffic.active : null;
    if (cross && cross.length > 0) {
      for (let i = 0; i < count; i++) {
        const a = active[i];
        if (!a.active) continue;
        for (let j = 0; j < cross.length; j++) {
          const b = cross[j];
          if (!b.active) continue;
          const reach = a.halfLength + b.halfLength + 0.5;
          if (Math.abs(a.z - b.z) > reach) continue;
          if (Math.abs(a.x - b.x) > reach) continue;
          const hit = obbOverlap(
            a.x, a.z, a.halfWidth, a.halfLength, a.group.rotation.y,
            b.x, b.z, b.halfWidth, b.halfLength, b.group.rotation.y,
            this._pairHit
          );
          if (!hit) continue;
          const push = this._pairHit.depth + 0.04;
          a.x += this._pairHit.nx * push;
          a.z += this._pairHit.nz * push;
          a.group.position.x = a.x;
          a.group.position.z = a.z;
          if (this._pairHit.nz > 0.25) {
            const crossAlongZ = Math.max(0, b.currentSpeed * Math.cos(b.group.rotation.y));
            a.currentSpeed = Math.min(a.currentSpeed, crossAlongZ);
          }
          if (a.laneChange && Math.abs(this._pairHit.nx) > 0.35) {
            const lc = a.laneChange;
            if (!lc.aborted && (lc.toX - lc.fromX) * this._pairHit.nx < 0) {
              this.abortLaneChange(a);
            }
          }
        }
      }
    }
  }

  update(delta, playerSpeed, playerX) {
    if (!(delta > 0)) return;
    this._blinkTime += delta;
    const blinkOn = Math.floor(this._blinkTime * 4) % 2 === 0;

    this.spawnTimer -= delta;
    if (this.spawnTimer <= 0) {
      let spawned = null;
      for (let attempt = 0; attempt < 3 && this.active.length < this.maxActive; attempt++) {
        const result = this.trySpawn();
        if (result) spawned = result;
      }
      this.spawnTimer = spawned ? 0.38 + this.random() * 0.72 : 0.25;
    }

    const active = this.active;
    for (let i = active.length - 1; i >= 0; i--) {
      const vehicle = active[i];
      vehicle.prevX = vehicle.x;
      vehicle.prevZ = vehicle.z;
      if (vehicle.laneChangeCooldown > 0) vehicle.laneChangeCooldown -= delta;
      if (vehicle.hornCooldown > 0) vehicle.hornCooldown -= delta;

      const p = vehicle.personality;
      let targetSpeed = vehicle.cruiseSpeed;

      // Signalized stop line ahead: brake smoothly or hold on red/amber.
      const control = this.signalControlFor(vehicle);
      if (control) {
        const stopSpeed = Math.sqrt(2 * 3.9 * Math.max(0, control.dist));
        if (stopSpeed < targetSpeed) targetSpeed = stopSpeed;
      }

      // --- Car following. Uses the physical corridor the vehicle currently
      // occupies (or is sweeping into during a lane change) rather than lane
      // IDs, so two cars can never share the same patch of asphalt.
      const targetX = vehicle.laneChanging ? LANES[vehicle.targetLane] : vehicle.x;
      const corridorCentre = (vehicle.x + targetX) * 0.5;
      const corridorHalf = Math.abs(targetX - vehicle.x) * 0.5 + 1.62;
      let minGap = Infinity;
      let leader = null;
      for (let j = 0; j < active.length; j++) {
        const other = active[j];
        if (other === vehicle || !other.active) continue;
        if (other.z >= vehicle.z) continue; // only vehicles ahead (more negative)
        if (Math.abs(other.x - corridorCentre) > other.halfWidth + corridorHalf) continue;
        const gap = (vehicle.z - other.z) - (other.halfLength + vehicle.halfLength);
        if (gap < minGap) {
          minGap = gap;
          leader = other;
        }
      }
      // Highway cars also yield to slow junction-exit cars in their lane.
      const cross = this.crossTraffic ? this.crossTraffic.active : null;
      if (cross) {
        for (let k = 0; k < cross.length; k++) {
          const other = cross[k];
          const inLane = this.crossCarInLane(other, vehicle.lane)
            || (vehicle.laneChanging && this.crossCarInLane(other, vehicle.targetLane));
          if (!inLane) continue;
          if (other.z >= vehicle.z) continue;
          const gap = (vehicle.z - other.z) - (other.halfLength + vehicle.halfLength);
          if (gap < minGap) {
            minGap = gap;
            leader = other;
          }
        }
      }
      if (leader) {
        const safe = Math.max(0, minGap - (2.3 + vehicle.currentSpeed * 0.06));
        const brakeRate = control ? 8.5 : 6.6;
        const closing = Math.min(safe * 0.9, Math.sqrt(2 * brakeRate * safe));
        const leaderSpeed = leader.currentSpeed ?? 0;
        const followSpeed = Math.max(0, leaderSpeed + closing);
        if (followSpeed < targetSpeed) targetSpeed = followSpeed;
      }

      // React to a stopped or much slower player motorcycle ahead.
      let blockedByPlayer = false;
      if (vehicle.z > 0 && Math.abs(vehicle.x - playerX) < vehicle.halfWidth + BIKE.bikeHalfWidth + 0.55) {
        const playerGap = vehicle.z - (vehicle.halfLength + BIKE.bikeHalfLength);
        if (playerGap > 0 && playerGap < 48 && vehicle.currentSpeed > playerSpeed + 1.2) {
          blockedByPlayer = true;
          const safe = Math.max(0, playerGap - 2.6);
          const closing = Math.min(safe * 0.9, Math.sqrt(2 * 8.5 * safe));
          const followPlayer = Math.max(0, playerSpeed + closing);
          if (followPlayer < targetSpeed) targetSpeed = followPlayer;
          if (playerGap < 24 && vehicle.currentSpeed > playerSpeed + 3.0 && vehicle.hornCooldown <= 0) {
            vehicle.hornCooldown = 2.6 + this.random() * 2.2;
            this.onHorn?.(vehicle);
          }
        }
      }

      // --- Overtaking decision: only change lanes for a real reason, after
      // the blocker has persisted for a short reaction time.
      const leaderSlow = leader && (leader.currentSpeed ?? 0) < vehicle.cruiseSpeed - 2.0;
      const triggerGap = 10 + vehicle.currentSpeed * (1.15 + p.caution * 0.6);
      const wantPass = !control && !vehicle.laneChange && (
        blockedByPlayer
        || (leaderSlow && minGap < triggerGap)
      );
      if (wantPass) vehicle.blockedTime += delta;
      else vehicle.blockedTime = Math.max(0, vehicle.blockedTime - delta * 2);
      const reaction = 0.45 + p.caution * 0.85;
      if (!vehicle.laneChanging && vehicle.laneChangeCooldown <= 0 && !control
        && vehicle.blockedTime >= reaction && wantPass) {
        if (this.tryStartLaneChange(vehicle, playerX)) vehicle.blockedTime = 0;
      }

      // Lift off gently at the start of a lane change, then resume cruising.
      if (vehicle.laneChange) {
        const t = vehicle.laneChange.t;
        targetSpeed *= 1 - 0.06 * Math.sin(Math.PI * t) * (1.15 - p.aggression * 0.6);
      }

      targetSpeed = Math.max(0, targetSpeed);
      const diff = targetSpeed - vehicle.currentSpeed;
      const rate = diff > 0
        ? 2.7 + p.aggression * 0.9
        : control || blockedByPlayer ? 8.5 : 6.6;
      vehicle.currentSpeed = moveToward(vehicle.currentSpeed, targetSpeed, rate * delta);
      if (vehicle.currentSpeed < 0.02 && targetSpeed <= 0.02) vehicle.currentSpeed = 0;

      // --- Lateral motion: smooth cubic lane change or damped hold to lane centre.
      if (vehicle.laneChange) {
        this.updateLaneChange(vehicle, delta);
      } else {
        const laneTargetX = LANES[vehicle.lane];
        const dx = laneTargetX - vehicle.x;
        if (Math.abs(dx) > 0.004) {
          // Smoothly glide back to lane centre (prevents instant snap after a crash impulse).
          const step = Math.sign(dx) * Math.min(Math.abs(dx), (2.6 + Math.abs(dx) * 3.5) * delta);
          vehicle.x += step;
        } else {
          vehicle.x = laneTargetX;
        }
        vehicle.aiYaw += (0 - vehicle.aiYaw) * (1 - Math.exp(-7 * delta));
        vehicle.steerVis += (0 - vehicle.steerVis) * (1 - Math.exp(-7 * delta));
      }

      // Relative to the player: closing speed = player speed - vehicle speed.
      vehicle.z += (playerSpeed - vehicle.currentSpeed) * delta;
      vehicle.group.position.set(vehicle.x, 0, vehicle.z);
      vehicle.group.rotation.y = vehicle.aiYaw;
      vehicle.headingYaw = vehicle.aiYaw;
      this.updateImpact(vehicle, delta);

      this.updateVehicleIndicators(vehicle, blinkOn);

      // Wheel spin follows real distance; the front pair also steers and
      // counter-steers briefly while an impact wobble is active.
      vehicle.wheelSpin -= (vehicle.currentSpeed * delta) / vehicle.wheelRadius;
      const impactSteer = vehicle.impact ? vehicle.impactSteer * vehicle.impactDecay : 0;
      for (let w = 0; w < vehicle.wheels.length; w++) {
        const wheel = vehicle.wheels[w];
        wheel.rotation.x = vehicle.wheelSpin;
        if (w < 2) wheel.rotation.y = vehicle.steerVis + impactSteer;
      }

      // LOD: interior details and occupants disappear once far from the camera.
      vehicle.detail.visible = vehicle.x * vehicle.x + vehicle.z * vehicle.z < 70 * 70;

      if (vehicle.z > 22 || vehicle.z < -(this.drawDistance + 95)) {
        vehicle.active = false;
        vehicle.inContact = false;
        vehicle.signalCommit = null;
        vehicle.laneChanging = false;
        vehicle.laneChange = null;
        vehicle.indicatorDir = 0;
        vehicle.group.visible = false;
        active.splice(i, 1);
      }
    }

    this.resolveVehicleCollisions();

    if (this.crossTraffic) {
      const crossList = this.crossTraffic.active;
      for (let i = 0; i < crossList.length; i++) {
        const other = crossList[i];
        this.updateImpact(other, delta);
        this.updateVehicleIndicators(other, blinkOn);
      }
    }
  }

  // Applies a collision impulse to an NPC vehicle. `dvx`/`dvz` are the
  // vehicle's velocity changes in m/s (world X/Z). The speed change is real
  // and persists in the AI; the body yaw/roll/pitch/bounce is a damped visual
  // response on the sprung body group. Returns the visual impact state.
  applyImpact(vehicle, dvx, dvz, strength = 1) {
    if (!vehicle) return null;
    const s = clamp(strength, 0.2, 2.2);
    const forwardDelta = -dvz; // vehicles face -Z, so +Z velocity change slows them
    const cap = Math.max((vehicle.cruiseSpeed || 16) * 1.35, (vehicle.currentSpeed || 0) + 2);
    vehicle.currentSpeed = clamp((vehicle.currentSpeed || 0) + forwardDelta, 0, cap);
    const impact = {
      t: 0,
      duration: 1.15,
      strength: s,
      x: clamp(dvx * 0.085, -0.36, 0.36),
      z: clamp(dvz * 0.045, -0.24, 0.24),
      yaw: clamp(-dvx * 0.032, -0.18, 0.18),
      roll: clamp(dvx * 0.03, -0.11, 0.11),
      pitch: clamp(dvz * 0.02, -0.075, 0.075),
      bounce: clamp(0.022 + (Math.abs(dvz) + Math.abs(dvx)) * 0.008, 0.02, 0.085),
    };
    vehicle.impact = impact;
    vehicle.impactSteer = clamp(dvx * 0.055, -0.28, 0.28);
    vehicle.impactDecay = 1;
    vehicle.damage = Math.min(1, (vehicle.damage || 0) + 0.28 * s);
    // NPC reaction: abandon the lane change, sound the horn and re-stabilise.
    vehicle.laneChange = null;
    vehicle.laneChanging = false;
    vehicle.laneChangeCooldown = Math.max(vehicle.laneChangeCooldown || 0, 1.6);
    vehicle.blockedTime = 0;
    vehicle.hornCooldown = 2.2;
    this.onHorn?.(vehicle);
    return impact;
  }

  updateImpact(vehicle, delta) {
    const imp = vehicle.impact;
    const body = vehicle.body;
    if (!imp) {
      vehicle.impactDecay = 0;
      if (body && (body.position.y !== 0 || body.rotation.x !== 0 || body.rotation.z !== 0)) {
        body.position.set(0, 0, 0);
        body.rotation.set(0, 0, 0);
      }
      return 0;
    }
    imp.t += delta;
    const q = clamp(1 - imp.t / imp.duration, 0, 1);
    const decay = q * q;
    vehicle.impactDecay = decay;
    if (body) {
      const wob = Math.sin(imp.t * 27) * Math.exp(-imp.t * 5);
      body.position.set(imp.x * decay, imp.bounce * wob, imp.z * decay);
      body.rotation.set(
        imp.pitch * decay + imp.bounce * wob * 0.5,
        imp.yaw * decay,
        imp.roll * decay + imp.roll * wob * 0.35
      );
    }
    if (imp.t >= imp.duration) {
      vehicle.impact = null;
      vehicle.impactSteer = 0;
      vehicle.impactDecay = 0;
      if (body) {
        body.position.set(0, 0, 0);
        body.rotation.set(0, 0, 0);
      }
    }
    return decay;
  }

  laneBusy(laneIndex, z, halfLength, clearance = 9) {
    for (const other of this.active) {
      if (!other.active) continue;
      if (!this.occupiesLane(other, laneIndex)) continue;
      if (Math.abs(other.z - z) < clearance + halfLength + other.halfLength) return true;
    }
    return this.laneBusyWithCross(laneIndex, z, halfLength, clearance);
  }

  adoptVehicle(vehicle, laneIndex, z, entrySpeed) {
    vehicle.source = 'highway';
    vehicle.lane = laneIndex;
    vehicle.targetLane = laneIndex;
    vehicle.homeLane = laneIndex;
    vehicle.laneChanging = false;
    vehicle.laneChange = null;
    vehicle.laneChangeCooldown = 2.0;
    vehicle.blockedTime = 0;
    vehicle.hornCooldown = 0;
    vehicle.indicatorDir = 0;
    vehicle.x = LANES[laneIndex];
    vehicle.z = z;
    vehicle.prevX = vehicle.x;
    vehicle.prevZ = z;
    vehicle.aiYaw = 0;
    vehicle.steerVis = 0;
    vehicle.cruiseSpeed = clamp(entrySpeed + 2 + this.random() * 4, 9, 20);
    vehicle.currentSpeed = Math.max(5, Math.min(entrySpeed, vehicle.cruiseSpeed));
    vehicle.personality = PERSONALITIES[Math.floor(this.random() * PERSONALITIES.length)];
    vehicle.collided = false;
    vehicle.inContact = false;
    vehicle.hadCollision = false;
    vehicle.passAwarded = false;
    vehicle.minClearance = Infinity;
    vehicle.signalCommit = null;
    vehicle.impact = null;
    vehicle.impactSteer = 0;
    vehicle.impactDecay = 0;
    vehicle.damage = 0;
    if (vehicle.body) {
      vehicle.body.position.set(0, 0, 0);
      vehicle.body.rotation.set(0, 0, 0);
    }
    vehicle.active = true;
    vehicle.group.visible = true;
    vehicle.group.position.set(vehicle.x, 0, z);
    vehicle.group.rotation.set(0, 0, 0);
    this.active.push(vehicle);
  }

  // Returns the deepest overlap, preferring a newly-touched vehicle so contact
  // with the same car cannot re-trigger penalties every frame. Uses swept OBBs
  // so high-speed passes and lateral moves onto lane markings never tunnel.
  checkCollision(playerX, playerXPrev = playerX) {
    let best = null;
    const xPrev = Number.isFinite(playerXPrev) ? playerXPrev : playerX;
    const halfW = this.playerHalfWidth ?? BIKE.bikeHalfWidth;
    const halfL = this.playerHalfLength ?? BIKE.bikeHalfLength;
    const testList = (list) => {
      for (let i = 0; i < list.length; i++) {
        const vehicle = list[i];
        if (!vehicle.active) continue;
        const vx = vehicle.x;
        const vz = vehicle.z;
        const pvx = Number.isFinite(vehicle.prevX) ? vehicle.prevX : vx;
        const pvz = Number.isFinite(vehicle.prevZ) ? vehicle.prevZ : vz;
        // Cheap broad phase on the swept bounding range before the SAT test.
        const reach = vehicle.halfLength + halfL + 1 + Math.abs(vz - pvz);
        if (Math.min(vz, pvz) > reach || Math.max(vz, pvz) < -reach) {
          vehicle.inContact = false;
          continue;
        }
        const sideReach = vehicle.halfWidth + halfW + 2 + Math.abs(vx - pvx) + Math.abs(playerX - xPrev);
        if (Math.abs(vx - playerX) > sideReach) {
          vehicle.inContact = false;
          continue;
        }
        // Teleport guard (tests / state resets can move a car far in one step).
        const jump = Math.abs(vz - pvz) > 12;
        const yaw = vehicle.group.rotation.y;
        const hit = jump
          ? obbOverlap(
            playerX, 0, halfW, halfL, 0,
            vx, vz, vehicle.halfWidth, vehicle.halfLength, yaw, this._hit
          )
          : sweptObbMotion(
            xPrev, 0, playerX, 0, halfW, halfL, 0,
            pvx, pvz, vx, vz, vehicle.halfWidth, vehicle.halfLength, yaw, this._hit
          );
        if (!hit) {
          vehicle.inContact = false;
          continue;
        }
        const fresh = !vehicle.inContact;
        vehicle.inContact = true;
        if (fresh) {
          vehicle.collided = true;
          vehicle.hadCollision = true;
        }
        const result = {
          vehicle,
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
    };
    testList(this.active);
    if (this.crossTraffic) testList(this.crossTraffic.active);
    return best;
  }

  setNightFactor(night) {
    this.nightFactor = night;
    this.mats.headlight.emissiveIntensity = 0.3 + night * 3.4;
    this.mats.taillight.emissiveIntensity = 0.55 + night * 2.2;
    // Direct sun shadows fade at night, so the tight contact occlusion carries
    // more of the grounding weight after dark.
    this.contactMat.opacity = this.contactEnabled ? 0.44 + night * 0.12 : 0;
  }

  setQuality(preset) {
    this.drawDistance = preset.drawDistance;
    this.applyDensity();
  }

  setTrafficDensity(factor) {
    this.density = factor;
    this.applyDensity();
  }

  applyDensity() {
    this.maxActive = Math.max(3, Math.round(this.presetTrafficCount * this.density));
    while (this.active.length > this.maxActive) {
      const vehicle = this.active.pop();
      vehicle.active = false;
      vehicle.inContact = false;
      vehicle.signalCommit = null;
      vehicle.laneChanging = false;
      vehicle.laneChange = null;
      vehicle.group.visible = false;
    }
  }

  setPreset(preset) {
    this.presetTrafficCount = preset.trafficCount;
    this.contactEnabled = preset.contactShadows !== false;
    this.setNightFactor(this.nightFactor);
    this.setQuality(preset);
  }

  dispose() {
    const geometries = new Set([this.emptyGeometry]);
    for (const model of Object.values(this.models)) {
      for (const geometry of Object.values(model.geometry)) geometries.add(geometry);
    }
    for (const geometry of this.wheelGeometryCache.values()) geometries.add(geometry);
    for (const geometry of geometries) geometry.dispose();
    disposeHumanGeometries();
    for (const material of Object.values(this.mats)) material.dispose();
    HUMAN_MATERIAL.dispose();
    WHEEL_MATERIAL.dispose();
    this.contactPlane.dispose();
    this.contactMat.dispose();
    disposeContactShadowTexture();
    for (const vehicle of [...this.pool, ...this.crossPool]) {
      vehicle.paint.dispose();
      vehicle.leftIndMat.dispose();
      vehicle.rightIndMat.dispose();
    }
    this.root.removeFromParent();
  }
}
