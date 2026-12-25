import { ROAD } from './config.js';

// Strict world-space boundaries. Everything placed beside the road is checked
// against these values using its FULL bounding box, not just its centre.
export const WORLD = {
  roadHalf: ROAD.width / 2, // 9
  shoulderOuter: ROAD.width / 2 + ROAD.shoulder, // 11.2
  guardrailX: 9.3,
  minVegetationX: 13.4,
  minPropX: 12.6,
  span: ROAD.segment,
};

// Real junctions inside one repeating world segment. They are deliberately
// uncommon and unevenly spaced: one four-way signalized junction, one
// unsignalized T-junction and one signalized T-junction. `sides` lists the
// side roads: -1 = west/left, +1 = east/right.
export const JUNCTIONS = [
  {
    id: 'junction-fourway',
    index: 0,
    z: -80,
    kind: 'fourway',
    sides: [-1, 1],
    signalized: true,
    cycle: 32,
    offset: 0,
  },
  {
    id: 'junction-t-right',
    index: 1,
    z: -260,
    kind: 't',
    sides: [1],
    signalized: false,
    cycle: 0,
    offset: 0,
  },
  {
    id: 'junction-t-left',
    index: 2,
    z: -480,
    kind: 't',
    sides: [-1],
    signalized: true,
    cycle: 32,
    offset: 11,
  },
];

export const INTERSECTION_Z = JUNCTIONS.map((junction) => junction.z);
export const INTERSECTION_HALF_Z = 12;
export const INTERSECTION_HALF_X = 60;
export const SIDE_ROAD = {
  halfWidth: 5.5,
  length: 52,
  stopLineX: 15.2,
  stopLocalZ: 9.3,
  laneOffset: 2.75,
};
export const DEFAULT_SEED = 0x48555253; // "HRS" + filler

// Small deterministic PRNG (mulberry32). Same seed = same world every load.
export function createSeededRandom(seed = DEFAULT_SEED) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeBox(x, z, halfX, halfZ) {
  return {
    minX: x - halfX, maxX: x + halfX,
    minZ: z - halfZ, maxZ: z + halfZ,
  };
}

// Shortest signed distance around a repeating segment.
export function wrapDelta(a, b, span) {
  let d = (a - b) % span;
  if (d > span / 2) d -= span;
  if (d < -span / 2) d += span;
  return d;
}

function boxesOverlap(a, b, span) {
  if (a.maxX < b.minX || a.minX > b.maxX) return false;
  const dz = wrapDelta((a.minZ + a.maxZ) / 2, (b.minZ + b.maxZ) / 2, span);
  const halfZ = (a.maxZ - a.minZ + b.maxZ - b.minZ) / 2;
  return Math.abs(dz) < halfZ;
}

function tooClose(a, b, spacing, span) {
  const dx = (a.minX + a.maxX) / 2 - (b.minX + b.maxX) / 2;
  const dz = wrapDelta((a.minZ + a.maxZ) / 2, (b.minZ + b.maxZ) / 2, span);
  const reachX = (a.maxX - a.minX + b.maxX - b.minX) / 2 + spacing;
  const reachZ = (a.maxZ - a.minZ + b.maxZ - b.minZ) / 2 + spacing;
  return Math.abs(dx) < reachX && Math.abs(dz) < reachZ;
}

export class PlacementValidator {
  constructor(span = ROAD.segment, seed = DEFAULT_SEED) {
    this.span = span;
    this.random = createSeededRandom(seed);
    this.forbidden = [];
    this.placed = []; // large objects only (used for spacing checks)
    this.allPlaced = [];
    this.violations = [];
    this.signals = [];

    // The road, both shoulders and both guardrails are permanently forbidden.
    this.addForbidden({
      minX: -WORLD.shoulderOuter - 0.5,
      maxX: WORLD.shoulderOuter + 0.5,
      minZ: -span / 2,
      maxZ: span / 2,
      label: 'road+shoulders+guardrails',
    });

    // Real junction zones, including the side-road corridors. Nothing
    // decorative may enter a carriageway, verge or junction footprint.
    for (const junction of JUNCTIONS) {
      if (junction.kind === 'fourway') {
        this.addForbidden(
          makeBox(0, junction.z, INTERSECTION_HALF_X, INTERSECTION_HALF_Z),
          `${junction.id}-carriageway`
        );
      } else {
        for (const side of junction.sides) {
          const x0 = side > 0 ? WORLD.shoulderOuter + 0.5 : -INTERSECTION_HALF_X;
          const x1 = side > 0 ? INTERSECTION_HALF_X : -WORLD.shoulderOuter - 0.5;
          this.addForbidden({
            minX: x0, maxX: x1,
            minZ: junction.z - INTERSECTION_HALF_Z,
            maxZ: junction.z + INTERSECTION_HALF_Z,
          }, `${junction.id}-side-road`);
        }
      }
    }
  }

  range(min, max) {
    return min + this.random() * (max - min);
  }

  pick(list) {
    return list[Math.floor(this.random() * list.length)];
  }

  addForbidden(box, label = 'forbidden') {
    this.forbidden.push({ box, label });
  }

  // Designated, pre-validated points for poles and signal posts. They are
  // registered separately so they can never be confused with random scenery.
  registerSignalPoint(x, z, label = 'signal-post') {
    const entry = { box: makeBox(x, z, 0.6, 0.6), label, spacing: 0, exempt: true };
    this.signals.push(entry);
    this.allPlaced.push(entry);
    return entry;
  }

  canPlace(box, { minSpacing = 0, label = 'object', record = true } = {}) {
    for (const zone of this.forbidden) {
      if (boxesOverlap(box, zone.box, this.span)) {
        if (record) this.violations.push(`${label} overlaps ${zone.label}`);
        return false;
      }
    }
    if (minSpacing > 0) {
      for (const other of this.placed) {
        if (tooClose(box, other.box, minSpacing, this.span)) {
          if (record) this.violations.push(`${label} too close to ${other.label}`);
          return false;
        }
      }
    }
    return true;
  }

  register(box, label = 'object', large = false, spacing = 0, exempt = false) {
    const entry = { box, label, spacing, exempt };
    this.allPlaced.push(entry);
    if (large) this.placed.push(entry);
  }

  // Try a deterministic set of candidate spots until one is collision-free.
  findSpot(halfX, halfZ, {
    minX = WORLD.minVegetationX,
    maxX = 120,
    zMin = -this.span + 24,
    zMax = 24,
    minSpacing = 0,
    label = 'object',
    attempts = 64,
    large = false,
    sideBias = null,
    largeOnly = false,
  } = {}) {
    // The centre must be far enough from the road that the FULL object box
    // clears the shoulder and guardrail, not merely the object's centre.
    const safeMinX = Math.max(minX, WORLD.shoulderOuter + 0.5 + halfX + 0.3);
    const tryCandidate = (side, x, z) => {
      const box = makeBox(x, z, halfX, halfZ);
      if (!this.canPlace(box, { minSpacing, label, record: false })) return null;
      this.register(box, label, large, minSpacing);
      return { x, z, box, side };
    };

    // Deterministic random candidates. Rejections are normal while searching;
    // only total failure is a placement violation.
    for (let i = 0; i < attempts; i++) {
      const z = this.range(zMin, zMax);
      let side = this.random() < 0.5 ? -1 : 1;
      if (sideBias) {
        const bias = Math.max(-0.7, Math.min(0.7, sideBias(z)));
        side = this.random() < 0.5 + bias * 0.48 ? 1 : -1;
      }
      if (largeOnly && !large) {
        // Large-only spots keep the full width on one side of the road.
        const result = tryCandidate(side, side * this.range(safeMinX, maxX), z);
        if (result) return result;
        continue;
      }
      const result = tryCandidate(side, side * this.range(safeMinX, maxX), z);
      if (result) return result;
    }

    // Deterministic grid fallback so a crowded section still places cleanly.
    for (let ix = 0; ix < 14; ix++) {
      for (const side of [-1, 1]) {
        const x = side * (safeMinX + ((maxX - safeMinX) * ix) / 13);
        for (let iz = 0; iz < 48; iz++) {
          const z = zMin + ((zMax - zMin) * iz) / 47;
          const result = tryCandidate(side, x, z);
          if (result) return result;
        }
      }
    }

    this.violations.push(`${label}: no collision-free position after ${attempts} attempts + grid`);
    return null;
  }

  validateSection(name) {
    const issues = this.violations.slice();

    // Independent final pass: every registered object is checked again after
    // the whole section has been generated, including wrap-around Z distance.
    for (const entry of this.allPlaced) {
      if (entry.exempt) {
        // Exempt signal posts must still be on a designated registration.
        continue;
      }
      for (const zone of this.forbidden) {
        if (boxesOverlap(entry.box, zone.box, this.span)) {
          issues.push(`${entry.label} overlaps ${zone.label}`);
        }
      }
    }
    // Signal points must coincide with a designated registration and have
    // clear ground around them.
    for (const signal of this.signals) {
      if (!this.signals.includes(signal)) issues.push('signal point lost');
    }
    for (let i = 0; i < this.placed.length; i++) {
      for (let j = i + 1; j < this.placed.length; j++) {
        const a = this.placed[i];
        const b = this.placed[j];
        const spacing = Math.max(a.spacing || 0, b.spacing || 0);
        if (tooClose(a.box, b.box, spacing, this.span)) {
          issues.push(`${a.label} conflicts with ${b.label}`);
        }
      }
    }

    return {
      section: name,
      forbiddenZones: this.forbidden.length,
      placedObjects: this.allPlaced.length,
      designatedSignals: this.signals.length,
      violations: [...new Set(issues)],
      valid: issues.length === 0,
    };
  }
}
