import { BIKE, SCORE_RULES } from './config.js';
import { clamp } from './utils.js';

const BEST_KEY = 'highwayRush.bestScore.v1';
const LIFETIME_KEY = 'highwayRush.lifetimeKm.v1';

function readNumber(key, fallback = 0) {
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeNumber(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* storage can be blocked in private mode */
  }
}

// Trip and lifetime distance. Distance only ever comes from speed * delta, so
// pausing (delta = 0) or idling cannot increase it.
export class Odometer {
  constructor() {
    this.lifetimeMeters = readNumber(LIFETIME_KEY, 0) * 1000;
    this.sessionMeters = 0;
    this._dirty = false;
    this._saveTimer = 0;
    this._lastSavedMeters = 0;
  }

  addDistance(meters) {
    if (!(meters > 0)) return;
    this.sessionMeters += meters;
    this.lifetimeMeters += meters;
    this._dirty = true;
  }

  update(dt) {
    if (!this._dirty) return;
    this._saveTimer += dt;
    // Save at most once per second and whenever another 100 m has accumulated.
    if (this._saveTimer >= 1 || this.lifetimeMeters - this._lastSavedMeters >= 100) {
      this.flush();
    }
  }

  startRide() {
    this.sessionMeters = 0;
  }

  resetSession() {
    this.sessionMeters = 0;
    return 0;
  }

  flush() {
    const km = this.lifetimeMeters / 1000;
    writeNumber(LIFETIME_KEY, Math.round(km * 10000) / 10000);
    this._lastSavedMeters = this.lifetimeMeters;
    this._saveTimer = 0;
    this._dirty = false;
  }

  get sessionKm() {
    return this.sessionMeters / 1000;
  }

  get lifetimeKm() {
    return this.lifetimeMeters / 1000;
  }
}

// Distance-driven score model. Every continuous component is multiplied by
// the forward distance travelled during the step, so score cannot increase
// while stationary, while paused, or with elapsed time alone. Event awards
// (overtakes, near misses) and collision penalties are added separately.
export class ScoreSystem {
  constructor(rules = SCORE_RULES) {
    this.rules = rules;
    this.best = readNumber(BEST_KEY, 0);
    this.events = [];
    this.reset();
  }

  reset() {
    this.score = 0;
    this.baseScore = 0;
    this.distanceScore = 0;
    this.overtakeScore = 0;
    this.nearMissScore = 0;
    this.highSpeedScore = 0;
    this.continuousScore = 0;
    this.penalties = 0;
    this.overtakes = 0;
    this.nearMisses = 0;
    this.collisions = 0;
    this.streakSeconds = 0;
    this.combo = 1;
    this.distanceMeters = 0;
    this.highSpeedActive = false;
    this.isNewBest = false;
    this.lastNearMiss = 0;
    this.nearMissCooldown = 0;
    this.bestAtRideStart = this.best;
    this._saveTimer = 0;
    this._bestDirty = false;
  }

  update(dt, speedMps) {
    if (!(dt > 0)) return;
    if (this.nearMissCooldown > 0) this.nearMissCooldown = Math.max(0, this.nearMissCooldown - dt);
    const rules = this.rules;
    // Only positive forward speed counts: reverse motion and standing still
    // produce zero metres and therefore zero points.
    const speed = Math.max(0, Number(speedMps) || 0);
    const meters = speed * dt;
    if (meters <= 0) {
      this.highSpeedActive = false;
      return;
    }
    this.distanceMeters += meters;

    // Streak time only accumulates while actually moving, and every bonus it
    // unlocks is still paid per metre rather than per second.
    if (speed > 1) this.streakSeconds += dt;
    const steps = Math.min(rules.streakMaxSteps, Math.floor(this.streakSeconds / rules.streakStepSeconds));
    const comboSteps = Math.floor(this.streakSeconds / (rules.comboStepSeconds || rules.streakStepSeconds));
    this.combo = clamp(1 + comboSteps * rules.comboStep, 1, rules.comboMax);
    const streakBonusPerMeter = steps * rules.streakBonusPerMeter;

    this.highSpeedActive = speed >= rules.highSpeedThreshold;
    const base = meters * rules.basePerMeter;
    const distance = meters * rules.distancePointPerMeter;
    const highSpeed = this.highSpeedActive ? meters * rules.highSpeedBonusPerMeter : 0;
    const continuous = meters * streakBonusPerMeter;

    this.baseScore += base;
    this.distanceScore += distance;
    this.highSpeedScore += highSpeed;
    this.continuousScore += continuous;
    this.score += base + distance + highSpeed + continuous;
    this._trackBest(dt);
  }

  _trackBest(dt) {
    if (this.score > this.best) {
      this.best = this.score;
      if (!this.isNewBest) this.isNewBest = true;
      this._bestDirty = true;
    }
    if (this._bestDirty) {
      this._saveTimer += dt;
      if (this._saveTimer >= 1) {
        writeNumber(BEST_KEY, Math.round(this.best));
        this._saveTimer = 0;
        this._bestDirty = false;
      }
    }
  }

  registerOvertake(speedMps = 0) {
    const highSpeedBonus = speedMps >= this.rules.highSpeedThreshold ? 0.25 : 0;
    const points = Math.round(this.rules.overtake * this.combo * (1 + highSpeedBonus));
    this.overtakes++;
    this.overtakeScore += points;
    this.score += points;
    this.events.push({ type: 'overtake', points });
    this._trackBest(0);
    return points;
  }

  registerNearMiss(clearance, speedMps, vehicleSpeed = 0) {
    const relSpeed = speedMps - vehicleSpeed;
    if (
      clearance < 0.02 ||
      clearance > this.rules.nearMissClearance ||
      speedMps < this.rules.nearMissMinSpeed ||
      relSpeed < (this.rules.nearMissMinRelSpeed || 0) ||
      this.nearMissCooldown > 0
    ) {
      return 0;
    }
    const tightness = 1 - clamp(clearance / this.rules.nearMissClearance, 0, 1);
    const points = Math.round(this.rules.nearMiss * (0.9 + tightness * 0.4) * this.combo);
    this.nearMisses++;
    this.nearMissScore += points;
    this.score += points;
    this.lastNearMiss = points;
    this.nearMissCooldown = this.rules.nearMissCooldown || 1.8;
    this.events.push({ type: 'near-miss', points, clearance });
    this._trackBest(0);
    return points;
  }

  registerCollision(penalty, { resetStreak = true } = {}) {
    const amount = Math.max(0, Math.round(penalty));
    const before = this.score;
    this.penalties += amount;
    this.score = Math.max(0, this.score - amount);
    this.collisions++;
    if (resetStreak) this.streakSeconds = 0;
    else this.streakSeconds *= 0.5;
    const comboSteps = Math.floor(this.streakSeconds / (this.rules.comboStepSeconds || this.rules.streakStepSeconds));
    this.combo = clamp(1 + comboSteps * this.rules.comboStep, 1, this.rules.comboMax);
    this.events.push({ type: 'collision', points: amount, deducted: before - this.score });
    this._trackBest(0);
    return before - this.score;
  }

  drainEvents() {
    if (this.events.length === 0) return null;
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  flush() {
    if (this._bestDirty) {
      writeNumber(BEST_KEY, Math.round(this.best));
    }
    this._bestDirty = false;
    this._saveTimer = 0;
  }

  // Strict pass detection: requires high speed, positive closing speed
  // (vehicle cannot be moving away from the player), genuinely close
  // clearance without collision, and respects the near-miss cooldown.
  trackPasses(vehicles, bikeX, speedMps, onOvertake, onNearMiss, collisionCooldown = 0) {
    const rules = this.rules;
    for (let i = 0; i < vehicles.length; i++) {
      const vehicle = vehicles[i];
      if (!vehicle.active || vehicle.source !== 'highway') continue;
      if (vehicle.passAwarded) continue;

      const clearance = Math.abs(vehicle.x - bikeX) - vehicle.halfWidth - BIKE.bikeHalfWidth;
      const reachZ = vehicle.halfLength + BIKE.bikeHalfLength + 2.0;
      if (Math.abs(vehicle.z) <= reachZ && !vehicle.hadCollision) {
        if (clearance < vehicle.minClearance) vehicle.minClearance = clearance;
      }

      const passed = vehicle.z > vehicle.halfLength + BIKE.bikeHalfLength + 0.85;
      if (!passed) continue;

      vehicle.passAwarded = true;
      const relSpeed = speedMps - (vehicle.currentSpeed || 0);
      if (speedMps > 2 && relSpeed > 0.5) {
        const points = this.registerOvertake(speedMps);
        onOvertake?.(vehicle, points);
      }
      if (
        !vehicle.hadCollision &&
        collisionCooldown <= 0 &&
        this.nearMissCooldown <= 0 &&
        speedMps >= rules.nearMissMinSpeed &&
        relSpeed >= (rules.nearMissMinRelSpeed || 0) &&
        vehicle.minClearance >= 0.02 &&
        vehicle.minClearance <= rules.nearMissClearance
      ) {
        const points = this.registerNearMiss(vehicle.minClearance, speedMps, vehicle.currentSpeed || 0);
        if (points > 0) onNearMiss?.(vehicle, points, vehicle.minClearance);
      }
    }
  }

  dispose() {
    this.flush();
  }
}
