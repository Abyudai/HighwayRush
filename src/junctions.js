import { LANES } from './config.js';
import { createSeededRandom, JUNCTIONS, SIDE_ROAD } from './placement.js';

const EXIT_START_Z = 70; // exit cars join the outer lane this far south of the junction
const EXIT_CORE_RELEASE_X = 14;
const EXIT_TURN_RADIUS = 8; // metres; wide enough that bus/truck tails stay in lane
const TURN_ARC_KAPPA = 0.5523; // cubic Bezier quarter-circle constant
const EXIT_MIN_GREEN = 2.8; // don't start an exit turn with less green than this

function moveToward(value, target, maxDelta) {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

// Dense polyline with arc-length lookup. Sampling is allocation-free and the
// baked tangents give smooth vehicle orientation all the way through a turn.
class PolyPath {
  constructor(startX, startZ) {
    this.points = [{ x: startX, z: startZ }];
    this.cumulative = [];
    this.length = 0;
  }

  lineTo(x, z) {
    const last = this.points[this.points.length - 1];
    const dx = x - last.x;
    const dz = z - last.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-5) return this;
    const steps = Math.max(1, Math.ceil(dist / 0.8));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      this.points.push({ x: last.x + dx * t, z: last.z + dz * t });
    }
    return this;
  }

  curveTo(c1x, c1z, c2x, c2z, ex, ez, steps = 28) {
    const p0 = this.points[this.points.length - 1];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const u = 1 - t;
      const x = u * u * u * p0.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex;
      const z = u * u * u * p0.z + 3 * u * u * t * c1z + 3 * u * t * t * c2z + t * t * t * ez;
      this.points.push({ x, z });
    }
    return this;
  }

  finish() {
    this.cumulative.length = this.points.length;
    this.cumulative[0] = 0;
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i];
      this.cumulative[i] = this.cumulative[i - 1] + Math.hypot(b.x - a.x, b.z - a.z);
    }
    this.length = this.cumulative[this.cumulative.length - 1];
    const end = this.points[this.points.length - 1];
    this.endX = end.x;
    this.endZ = end.z;
    return this;
  }

  // First distance at which the path crosses a given x or z coordinate.
  distanceAtX(targetX) {
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i];
      const da = a.x - targetX;
      const db = b.x - targetX;
      if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
        if (Math.abs(db - da) < 1e-9) return this.cumulative[i];
        const t = da / (da - db);
        return this.cumulative[i - 1] + (this.cumulative[i] - this.cumulative[i - 1]) * t;
      }
    }
    return this.length;
  }

  distanceAtZ(targetZ) {
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i];
      const da = a.z - targetZ;
      const db = b.z - targetZ;
      if ((da <= 0 && db >= 0) || (da >= 0 && db <= 0)) {
        if (Math.abs(db - da) < 1e-9) return this.cumulative[i];
        const t = da / (da - db);
        return this.cumulative[i - 1] + (this.cumulative[i] - this.cumulative[i - 1]) * t;
      }
    }
    return this.length;
  }

  sample(s, out) {
    const total = this.length;
    const clamped = Math.max(0, Math.min(total, s));
    let lo = 0;
    let hi = this.cumulative.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cumulative[mid] <= clamped) lo = mid;
      else hi = mid;
    }
    const a = this.points[lo];
    const b = this.points[hi];
    const span = this.cumulative[hi] - this.cumulative[lo];
    const t = span > 1e-9 ? (clamped - this.cumulative[lo]) / span : 0;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    out.tx = dx / len;
    out.tz = dz / len;
    return out;
  }
}

function makePathDef(id, kind, side, laneIndex, builder, extra = {}) {
  const path = builder().finish();
  const def = { id, kind, side, laneIndex, path, ...extra };
  if (kind === 'straight') {
    // Release the single-occupancy intersection token once the tail has
    // crossed the opposite edge of the main carriageway.
    const releaseX = side > 0 ? -10.6 : 10.6;
    def.coreReleaseS = path.distanceAtX(releaseX);
  } else if (kind === 'exit') {
    def.coreReleaseS = path.distanceAtX(side * EXIT_CORE_RELEASE_X);
  } else {
    // Joining cars keep the token until they are fully merged into the lane.
    def.coreReleaseS = path.length;
  }
  return def;
}

// Junction-local coordinates: +Z is south (player approach side), -Z is north
// (ahead of the player), +X is east/right. The main highway runs toward -Z.
function buildPathDefs(desc) {
  const defs = [];
  const hasRight = desc.sides.includes(1);
  const hasLeft = desc.sides.includes(-1);

  if (hasRight) {
    if (desc.kind === 'fourway') {
      defs.push(makePathDef('right-straight', 'straight', 1, -1, () =>
        new PolyPath(62, -SIDE_ROAD.laneOffset).lineTo(-62, -SIDE_ROAD.laneOffset)
      ));
    }
    // Right turn from the east side road onto the northbound outer lane.
    defs.push(makePathDef('right-join', 'join', 1, 3, () =>
      new PolyPath(62, -SIDE_ROAD.laneOffset)
        .lineTo(15.5, -SIDE_ROAD.laneOffset)
        .curveTo(8.4, -SIDE_ROAD.laneOffset, LANES[3], -6.5, LANES[3], -17.5, 30)
    ));
    // Right-turn exit from the highway onto the east side road. The turn is a
    // wide constant-radius quarter arc (cubic approximation) that starts at
    // the stop line and stays inside the highway/side-road asphalt. A tight
    // turn here would swing the long tail of a bus or truck into the adjacent
    // highway lane; with this radius even the longest vehicle stays clear of
    // it (swept inner edge ~3.17 m from centre vs adjacent lane traffic at
    // ~2.95 m).
    defs.push(makePathDef('right-exit', 'exit', 1, 3, () =>
      new PolyPath(LANES[3], EXIT_START_Z)
        .lineTo(LANES[3], SIDE_ROAD.laneOffset + EXIT_TURN_RADIUS)
        .curveTo(
          LANES[3], SIDE_ROAD.laneOffset + EXIT_TURN_RADIUS * (1 - TURN_ARC_KAPPA),
          LANES[3] + EXIT_TURN_RADIUS * (1 - TURN_ARC_KAPPA), SIDE_ROAD.laneOffset,
          LANES[3] + EXIT_TURN_RADIUS, SIDE_ROAD.laneOffset, 30
        )
        .lineTo(62, SIDE_ROAD.laneOffset)
    ));
  }

  if (hasLeft) {
    if (desc.kind === 'fourway') {
      defs.push(makePathDef('left-straight', 'straight', -1, -1, () =>
        new PolyPath(-62, SIDE_ROAD.laneOffset).lineTo(62, SIDE_ROAD.laneOffset)
      ));
    }
    // Left turn from the west side road onto the northbound outer lane.
    defs.push(makePathDef('left-join', 'join', -1, 0, () =>
      new PolyPath(-62, SIDE_ROAD.laneOffset)
        .lineTo(-15.5, SIDE_ROAD.laneOffset)
        .curveTo(-8.4, SIDE_ROAD.laneOffset, LANES[0], -6.5, LANES[0], -17.5, 30)
    ));
    // Left-turn exit from the highway onto the west side road (mirror of the
    // right-turn exit, same wide arc so long vehicles stay in their own lane).
    defs.push(makePathDef('left-exit', 'exit', -1, 0, () =>
      new PolyPath(LANES[0], EXIT_START_Z)
        .lineTo(LANES[0], -SIDE_ROAD.laneOffset + EXIT_TURN_RADIUS)
        .curveTo(
          LANES[0], -SIDE_ROAD.laneOffset + EXIT_TURN_RADIUS * (1 - TURN_ARC_KAPPA),
          LANES[0] - EXIT_TURN_RADIUS * (1 - TURN_ARC_KAPPA), -SIDE_ROAD.laneOffset,
          LANES[0] - EXIT_TURN_RADIUS, -SIDE_ROAD.laneOffset, 30
        )
        .lineTo(-62, -SIDE_ROAD.laneOffset)
    ));
  }
  return defs;
}

const VEHICLE_WEIGHTS = [
  ['car', 42], ['suv', 24], ['bus', 11], ['truck', 15], ['moto', 8],
];
const VEHICLE_WEIGHT_TOTAL = VEHICLE_WEIGHTS.reduce((sum, item) => sum + item[1], 0);
const DEFAULT_SIGNAL_STATE = Object.freeze({ main: 'green', side: 'red', phase: 'none', remaining: 0 });

// Signal cycle: 32 s total, with a long main-road green because this is a
// highway, a short side-road green, and all-red clearance buffers.
const PHASES = {
  MAIN_GREEN: 18,
  MAIN_AMBER: 21,
  ALL_RED_A: 22,
  SIDE_GREEN: 29,
  SIDE_AMBER: 31,
  CYCLE: 32,
};

// Junction traffic system: signal controller, side-road car spawning, smooth
// path following, stop lines, yielding, one-at-a-time intersection occupancy,
// and conversion of joining cars into regular highway traffic.
export class JunctionTraffic {
  constructor(scene, traffic, environment) {
    this.traffic = traffic;
    this.environment = environment;
    this.randomSeed = 0x4a554e43; // "JUNC"
    this.random = createSeededRandom(this.randomSeed);
    this.signalTime = 0;
    this.active = [];
    this._sample = { x: 0, z: 0, tx: 0, tz: 0 };
    this._lastDelta = 0;
    this.poolCursor = 0;

    this.junctions = JUNCTIONS.map((desc) => {
      const view = environment.junctionViews.get(desc.id);
      const paths = buildPathDefs(desc);
      const spawnWeights = paths.map((def) => (def.kind === 'exit' ? 2 : 3));
      let spawnWeightTotal = 0;
      for (let i = 0; i < spawnWeights.length; i++) spawnWeightTotal += spawnWeights[i];
      return {
        id: desc.id,
        desc,
        group: view.group,
        kind: desc.kind,
        sides: desc.sides,
        signalized: desc.signalized,
        cycle: desc.cycle || PHASES.CYCLE,
        offset: desc.offset || 0,
        signalState: { main: 'green', side: 'red', phase: 'main-green', remaining: 0 },
        signalSignature: '',
        coreToken: null,
        spawnTimer: 1,
        wrapVersionSeen: view.group.userData.wrapVersion || 0,
        paths,
        spawnWeights,
        spawnWeightTotal,
      };
    });
    this.junctionById = new Map();
    for (let i = 0; i < this.junctions.length; i++) {
      this.junctionById.set(this.junctions[i].id, this.junctions[i]);
    }
    this.reset();
  }

  // Deterministic, allocation-free phase lookup.
  updateSignalState(junction, force = false) {
    const state = junction.signalState;
    if (!junction.signalized) {
      state.main = 'green';
      state.side = 'red';
      state.phase = 'unsignalized';
      state.remaining = 0;
      return state;
    }
    const cycle = junction.cycle || PHASES.CYCLE;
    const t = ((this.signalTime + junction.offset) % cycle + cycle) % cycle;
    let main;
    let side;
    let phase;
    let remaining;
    if (t < PHASES.MAIN_GREEN) {
      main = 'green'; side = 'red'; phase = 'main-green'; remaining = PHASES.MAIN_GREEN - t;
    } else if (t < PHASES.MAIN_AMBER) {
      main = 'amber'; side = 'red'; phase = 'main-amber'; remaining = PHASES.MAIN_AMBER - t;
    } else if (t < PHASES.ALL_RED_A) {
      main = 'red'; side = 'red'; phase = 'all-red'; remaining = PHASES.ALL_RED_A - t;
    } else if (t < PHASES.SIDE_GREEN) {
      main = 'red'; side = 'green'; phase = 'side-green'; remaining = PHASES.SIDE_GREEN - t;
    } else if (t < PHASES.SIDE_AMBER) {
      main = 'red'; side = 'amber'; phase = 'side-amber'; remaining = PHASES.SIDE_AMBER - t;
    } else {
      main = 'red'; side = 'red'; phase = 'all-red'; remaining = cycle - t;
    }
    state.main = main;
    state.side = side;
    state.phase = phase;
    state.remaining = remaining;
    if (force || junction.signalSignature !== `${main}:${side}`) {
      junction.signalSignature = `${main}:${side}`;
      this.environment.setSignalState(junction.id, main, side);
    }
    return state;
  }

  getSignalState(junctionId) {
    const junction = this.junctionById.get(junctionId);
    return junction ? junction.signalState : DEFAULT_SIGNAL_STATE;
  }

  setSignalTime(seconds) {
    this.signalTime = Number(seconds) || 0;
    for (const junction of this.junctions) this.updateSignalState(junction, true);
  }

  reset() {
    for (const vehicle of this.active) {
      this.despawn(vehicle, vehicle.junctionRuntime, true);
    }
    this.active.length = 0;
    this.traffic.resetCrossVehicles?.();
    this.random = createSeededRandom(this.randomSeed);
    this.signalTime = 0;
    this._lastDelta = 0;
    this.poolCursor = 0;
    for (const junction of this.junctions) {
      junction.coreToken = null;
      junction.wrapVersionSeen = junction.group.userData.wrapVersion || 0;
      junction.spawnTimer = 0.55 + this.random() * 1.1;
      junction.signalSignature = '';
      this.updateSignalState(junction, true);
    }
  }

  activeCountFor(junction) {
    let count = 0;
    for (const v of this.active) if (v.junctionRuntime === junction) count++;
    return count;
  }

  acquireVehicle() {
    const pool = this.traffic.crossPool;
    for (let i = 0; i < pool.length; i++) {
      const index = (this.poolCursor + i) % pool.length;
      const vehicle = pool[index];
      if (!vehicle.active) {
        this.poolCursor = (index + 1) % pool.length;
        return vehicle;
      }
    }
    return null;
  }

  pickType() {
    let roll = this.random() * VEHICLE_WEIGHT_TOTAL;
    for (let i = 0; i < VEHICLE_WEIGHTS.length; i++) {
      roll -= VEHICLE_WEIGHTS[i][1];
      if (roll <= 0) return VEHICLE_WEIGHTS[i][0];
    }
    return 'car';
  }

  pickPath(junction) {
    let roll = this.random() * junction.spawnWeightTotal;
    for (let i = 0; i < junction.paths.length; i++) {
      roll -= junction.spawnWeights[i];
      if (roll <= 0) return junction.paths[i];
    }
    return junction.paths[0];
  }

  canSpawnOnPath(junction, def) {
    const jz = junction.group.position.z;
    if (def.kind === 'exit') {
      // Exit cars start in a real highway lane far beyond the draw distance,
      // so they drive into view rather than popping in next to the rider.
      const startZ = jz + EXIT_START_Z;
      if (startZ > -(this.traffic.drawDistance - 6)) return false;
      if (junction.signalized && junction.signalState.main !== 'green') return false;
      let exitCount = 0;
      for (const v of this.active) {
        if (v.junctionRuntime !== junction || v.pathDef.kind !== 'exit') continue;
        exitCount++;
        if (v.pathDef.laneIndex === def.laneIndex) return false;
      }
      if (exitCount >= (junction.sides.length > 1 ? 2 : 1)) return false;
      if (this.traffic.active.length >= this.traffic.maxActive + 3) return false;
      return !this.traffic.laneBusy(def.laneIndex, startZ, 2.8, 14);
    }
    // Side-road starts share their first straight segment across all paths on
    // the same side, so keep the spawn mouth clear. The clearance is larger
    // than one vehicle length so a new car always spawns with enough distance
    // to stop behind a leader that is already queued at the stop line.
    for (const v of this.active) {
      if (v.junctionRuntime !== junction || v.pathDef.kind === 'exit') continue;
      if (v.pathDef.side === def.side && v.s < 26) return false;
    }
    return true;
  }

  spawnVehicle(junction) {
    if (this.activeCountFor(junction) >= 4) return null;
    const vehicle = this.acquireVehicle();
    if (!vehicle) return null;

    for (let attempt = 0; attempt < 5; attempt++) {
      const def = this.pickPath(junction);
      if (!this.canSpawnOnPath(junction, def)) continue;

      this.traffic.configureVehicle(vehicle, this.pickType());
      vehicle.source = 'junction';
      vehicle.active = true;
      vehicle.collided = false;
      vehicle.inContact = false;
      vehicle.hadCollision = false;
      vehicle.passAwarded = false;
      vehicle.minClearance = Infinity;
      vehicle.junctionRuntime = junction;
      vehicle.pathDef = def;
      vehicle.indicatorDir = def.kind === 'straight' ? 0 : def.side;
      vehicle.s = 0;
      vehicle.hasToken = false;
      vehicle.stopS = 0;
      vehicle.cruiseSpeed = 7.5 + this.random() * 3.0;
      vehicle.currentSpeed = vehicle.cruiseSpeed * 0.85;
      vehicle.group.visible = true;
      vehicle.group.rotation.set(0, 0, 0);
      this.active.push(vehicle);
      this.placeOnPath(vehicle, junction, def, 0, true);
      return vehicle;
    }
    return null;
  }

  stopDistanceFor(vehicle, def) {
    const path = def.path;
    if (def.kind === 'exit') {
      return path.distanceAtZ(SIDE_ROAD.stopLocalZ + vehicle.halfLength + 0.8);
    }
    const targetX = def.side > 0
      ? SIDE_ROAD.stopLineX + vehicle.halfLength + 0.6
      : -(SIDE_ROAD.stopLineX + vehicle.halfLength + 0.6);
    return path.distanceAtX(targetX);
  }

  placeOnPath(vehicle, junction, def, s, snap = false) {
    const sample = def.path.sample(s, this._sample);
    const x = junction.group.position.x + sample.x;
    const z = junction.group.position.z + sample.z;
    vehicle.x = x;
    vehicle.z = z;
    vehicle.pathX = sample.x;
    vehicle.pathZ = sample.z;
    vehicle.group.position.set(x, 0, z);
    const yaw = Math.atan2(-sample.tx, -sample.tz);
    vehicle.group.rotation.y = yaw;
    vehicle.headingYaw = yaw;
    if (!snap) {
      for (const wheel of vehicle.wheels) {
        wheel.rotation.x -= (vehicle.currentSpeed * this._lastDelta) / (vehicle.wheelRadius || 0.37);
      }
    }
  }

  playerConflict(junction, horizon, playerSpeed) {
    // Never pull out directly in front of a rider who is about to arrive.
    const jz = junction.group.position.z;
    if (jz > -10) return true;
    if (playerSpeed > 3 && (-jz) / playerSpeed < horizon) return true;
    return false;
  }

  mainTrafficConflict(junction, horizon, def = null) {
    const jz = junction.group.position.z;
    const list = this.traffic.active;
    // Joining cars only ever touch the outer lane of their own side (the join
    // curve stays at lane-centre x once it enters the carriageway), so only
    // that lane has to be clear. Straight-through traffic crosses every lane.
    const joinLane = def && def.kind === 'join' ? def.laneIndex : -1;
    // While side traffic has priority the main signal is red (amber/red):
    // highway cars still upstream of the stop line are under that red and
    // will stop before the line, so only cars at or past the line (amber
    // runners still clearing the junction) can actually be in the way. On an
    // unsignalized junction, or if the main signal were green, approaching
    // vehicles keep their full braking reach.
    const mainRed = junction.signalized && junction.signalState.main !== 'green';
    for (let i = 0; i < list.length; i++) {
      const other = list[i];
      if (!other.active) continue;
      if (joinLane >= 0 && other.lane !== joinLane) continue;
      const local = other.z - jz;
      if (local < -9) continue; // already beyond the junction
      if (mainRed) {
        // Controlled cars come to rest with the front bumper ~1 m upstream of
        // the stop line; anything with its bumper on or past the line is
        // uncontrolled and must finish clearing before side traffic enters.
        if (local - other.halfLength >= SIDE_ROAD.stopLocalZ + 0.45) continue;
        return true;
      }
      if (other.currentSpeed > 0.8) {
        const reach = 7 + other.currentSpeed * horizon + other.halfLength;
        if (local < reach) return true;
      }
    }
    return false;
  }

  // True while a side-to-side crossing vehicle still occupies the highway
  // carriageway. Main-road cars released by a green light wait at their line
  // instead of driving into a slow bus or truck that is finishing its cross.
  mainGreenBlocked(junction) {
    for (let i = 0; i < this.active.length; i++) {
      const v = this.active[i];
      if (v.junctionRuntime !== junction || !v.pathDef) continue;
      if (v.pathDef.kind !== 'straight') continue;
      if (Math.abs(v.pathX) < 12.5) return true;
    }
    return false;
  }

  // A joining car at the end of its path only needs the target lane ahead of
  // the merge point to be free. Highway traffic approaching from behind sees
  // the merging car as lane traffic and yields behind it, so waiting for a gap
  // behind as well would deadlock the pair.
  laneBlockedAtMerge(laneIndex, worldZ, vehicle) {
    const list = this.traffic.active;
    for (let i = 0; i < list.length; i++) {
      const other = list[i];
      if (!other.active || other.lane !== laneIndex) continue;
      const aheadOfMerge = worldZ - other.z;
      const overlapping = -(other.halfLength + vehicle.halfLength + 0.2);
      if (aheadOfMerge > overlapping && aheadOfMerge < 9 + other.halfLength) return true;
    }
    return false;
  }

  // Returns true when the vehicle must hold at its stop line.
  isBlocked(vehicle, junction, def, stopS, playerSpeed) {
    const state = junction.signalState;
    const dist = Math.max(0, stopS - vehicle.s);
    const brakeDist = (vehicle.currentSpeed * vehicle.currentSpeed) / (2 * 4.0);

    if (def.kind === 'exit') {
      // Highway cars leaving onto a side road obey the main signal and still
      // claim the intersection token so joining traffic never crosses them.
      if (junction.signalized) {
        if (state.main === 'red') return true;
        if (state.main === 'amber' && dist > brakeDist + 1.0) return true;
        // Do not start a turn so late in the green that it would still be in
        // the junction when the cross phase begins.
        if (state.main === 'green' && state.remaining < EXIT_MIN_GREEN && dist > brakeDist + 1.0) return true;
      }
    } else {
      if (junction.signalized) {
        if (state.side === 'red') return true;
        if (state.side === 'amber' && dist > brakeDist + 1.0) return true;
      }

      // Even on green or at an unsignalized junction, never enter while the
      // rider is about to pass or while a highway car is still clearing.
      if (this.playerConflict(junction, 4.2, playerSpeed)) return true;
      if (this.mainTrafficConflict(junction, def.kind === 'join' ? 4.8 : 3.4, def)) return true;
    }

    // Single occupancy of the junction core prevents cross-traffic gridlock
    // and side-to-side collisions on crossing trajectories.
    const token = junction.coreToken;
    if (vehicle.hasToken || token === vehicle) return false;
    if (token && token.active && token.junctionRuntime === junction) return true;
    // Exits only take the token at the line itself: an exit that had to wait
    // at a red/amber light must never sit on the token while side traffic has
    // its green phase.
    const claimS = def.kind === 'exit' ? stopS - 0.5 : stopS - 8;
    if (vehicle.s >= claimS) {
      junction.coreToken = vehicle;
      vehicle.hasToken = true;
      return false;
    }
    return false;
  }

  releaseToken(vehicle, junction) {
    if (junction.coreToken === vehicle) junction.coreToken = null;
    vehicle.hasToken = false;
  }

  despawn(vehicle, junction, silent = false) {
    if (junction) this.releaseToken(vehicle, junction);
    vehicle.active = false;
    vehicle.inContact = false;
    vehicle.group.visible = false;
    vehicle.junctionRuntime = null;
    vehicle.pathDef = null;
    vehicle.hasToken = false;
    vehicle.indicatorDir = 0;
    if (!silent) vehicle.source = 'junction';
  }

  update(delta, playerSpeed) {
    if (!(delta > 0)) return;
    this._lastDelta = delta;
    this.signalTime += delta;
    for (const junction of this.junctions) {
      this.updateSignalState(junction);

      // Scenery wrap: cross traffic is anchored to the junction, so anything
      // still attached to a junction that just wrapped is behind the player.
      const wrapVersion = junction.group.userData.wrapVersion || 0;
      if (wrapVersion !== junction.wrapVersionSeen) {
        for (let i = this.active.length - 1; i >= 0; i--) {
          const vehicle = this.active[i];
          if (vehicle.junctionRuntime !== junction) continue;
          this.despawn(vehicle, junction);
          this.active.splice(i, 1);
        }
        junction.coreToken = null;
        junction.wrapVersionSeen = wrapVersion;
        junction.spawnTimer = 0.5 + this.random() * 1.0;
      }

      // Junctions are only in the live world while they are still ahead of
      // the rider (the furthest sits ~576 m out). Side-road traffic may start
      // early so exiting cars can drive into view from beyond the fog.
      const jz = junction.group.position.z;
      const inWindow = jz < -34;
      if (!inWindow) {
        junction.spawnTimer = Math.max(junction.spawnTimer, 0.45);
      } else {
        junction.spawnTimer -= delta;
        if (junction.spawnTimer <= 0) {
          const spawned = this.spawnVehicle(junction);
          junction.spawnTimer = spawned
            ? 1.15 + this.random() * 1.9
            : 0.45 + this.random() * 0.5;
        }
      }
    }

    for (let i = 0; i < this.active.length; i++) {
      const vehicle = this.active[i];
      vehicle.stopS = this.stopDistanceFor(vehicle, vehicle.pathDef);
    }

    for (let i = this.active.length - 1; i >= 0; i--) {
      const vehicle = this.active[i];
      const junction = vehicle.junctionRuntime;
      const def = vehicle.pathDef;
      if (!junction || !def) continue;
      const path = def.path;
      const stopS = vehicle.stopS;
      const approaching = vehicle.s <= stopS + 0.06;

      let targetSpeed = vehicle.cruiseSpeed;
      let blocked = false;
      if (approaching) {
        blocked = this.isBlocked(vehicle, junction, def, stopS, playerSpeed);
        if (blocked) {
          // A vehicle stopped short of its line must not keep holding the
          // single-occupancy token: otherwise it would block the conflicting
          // phase (which may be the one that would let it proceed later).
          if (vehicle.hasToken) this.releaseToken(vehicle, junction);
          const dist = Math.max(0, stopS - vehicle.s);
          targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * 3.8 * dist));
        }
      }

      // Follow the nearest vehicle ahead on the shared approach / same path.
      let minGap = Infinity;
      let leader = null;
      for (let k = 0; k < this.active.length; k++) {
        const other = this.active[k];
        if (other === vehicle || other.junctionRuntime !== junction) continue;
        if (other.s <= vehicle.s) continue;
        let comparable = other.pathDef === def;
        if (!comparable && def.kind !== 'exit' && other.pathDef.kind !== 'exit') {
          // All non-exit paths from one side share the same approach lane up to
          // the stop line, so they must queue behind each other there even if
          // they will later take different turns.
          comparable = other.pathDef.side === def.side
            && vehicle.s <= stopS + 0.5
            && other.s <= other.stopS + 7;
        }
        if (!comparable) continue;
        const gap = (other.s - vehicle.s) - (other.halfLength + vehicle.halfLength);
        if (gap < minGap) {
          minGap = gap;
          leader = other;
        }
      }
      if (leader) {
        // Comfortable proportional gap, capped by the closing speed the
        // remaining gap can absorb at the 5.6 m/s^2 braking rate below.
        const safe = Math.max(0, minGap - 2.2);
        const closing = Math.min(safe * 0.9, Math.sqrt(2 * 5.6 * safe));
        const followSpeed = Math.max(0, leader.currentSpeed + closing);
        if (followSpeed < targetSpeed) targetSpeed = followSpeed;
      }

      targetSpeed = Math.max(0, targetSpeed);
      const diff = targetSpeed - vehicle.currentSpeed;
      const rate = diff > 0 ? 3.2 : 5.6;
      vehicle.currentSpeed = moveToward(vehicle.currentSpeed, targetSpeed, rate * delta);
      if (vehicle.currentSpeed < 0.02 && targetSpeed <= 0.02) vehicle.currentSpeed = 0;

      vehicle.s += vehicle.currentSpeed * delta;

      // Hard hold at the stop line while blocked: prevents creeping through a
      // red light or into an occupied junction.
      if (approaching && blocked && vehicle.s > stopS) {
        vehicle.s = stopS;
        vehicle.currentSpeed = 0;
      }
      if (approaching && !blocked && vehicle.s > stopS - 0.25 && !vehicle.hasToken) {
        const token = junction.coreToken;
        if (!token || token === vehicle || !token.active || token.junctionRuntime !== junction) {
          junction.coreToken = vehicle;
          vehicle.hasToken = true;
        } else {
          vehicle.s = stopS;
          vehicle.currentSpeed = 0;
        }
      }

      // Free the junction once the vehicle is clear of every conflicting path.
      if (vehicle.hasToken && def.kind !== 'join' && vehicle.s >= def.coreReleaseS) {
        this.releaseToken(vehicle, junction);
      }

      if (vehicle.s >= path.length) {
        if (def.kind === 'join') {
          const worldZ = junction.group.position.z + path.endZ;
          if (this.laneBlockedAtMerge(def.laneIndex, worldZ, vehicle)) {
            // Hold at the merge point while a car is still ahead in the lane.
            // Cars approaching from behind yield to the merging car.
            vehicle.s = path.length;
            vehicle.currentSpeed = 0;
            this.placeOnPath(vehicle, junction, def, vehicle.s);
            continue;
          }
          const entrySpeed = vehicle.currentSpeed;
          this.releaseToken(vehicle, junction);
          vehicle.junctionRuntime = null;
          vehicle.pathDef = null;
          vehicle.hasToken = false;
          this.active.splice(i, 1);
          this.traffic.adoptVehicle(vehicle, def.laneIndex, worldZ, entrySpeed);
          continue;
        }
        // Straight-through side traffic and exiting highway traffic leave the
        // active area at the end of their side-road path.
        this.despawn(vehicle, junction);
        this.active.splice(i, 1);
        continue;
      }

      this.placeOnPath(vehicle, junction, def, vehicle.s);
      vehicle.detail.visible = vehicle.x * vehicle.x + vehicle.z * vehicle.z < 85 * 85;
    }
  }
}
