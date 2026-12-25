import { BIKE, LANES } from './config.js';
import { getMotorcycleSpec } from './bikes.js';
import { clamp, damp, lerp } from './utils.js';

const RPM_PER_RAD = 60 / (Math.PI * 2);

function moveToward(value, target, maxDelta) {
  if (Math.abs(target - value) <= maxDelta) return target;
  return value + Math.sign(target - value) * maxDelta;
}

function torqueFactor(rpm, redlineRpm) {
  const x = clamp(rpm / redlineRpm, 0, 1.25);
  // Broad torque curve: strong midrange, tapering softly at the top.
  return clamp(0.55 + 1.6 * x - 0.95 * x * x, 0.4, 1);
}

// Continuous motorcycle model: bike-specific longitudinal engine/transmission
// simulation, speed boost with duration/cooldown, free lateral steering,
// and lean/fork animation state.
export class BikePhysics {
  constructor(transmission = 'auto', bikeId = 'ninja-h2r') {
    this.transmission = transmission === 'manual' ? 'manual' : 'auto';
    this.spec = getMotorcycleSpec(bikeId);
    this.bike = this.spec.physics;
    this.reset();
  }

  setBike(bikeId) {
    this.spec = getMotorcycleSpec(bikeId);
    this.bike = this.spec.physics;
    this.gear = clamp(this.gear, 0, this.maxGear);
    this.rpm = clamp(this.rpm, this.bike.idleRpm, this.bike.maxRpm);
    this.boostTimer = 0;
    this.boostCooldownTimer = 0;
    this.boostActive = false;
  }

  get maxGear() {
    return this.bike.gearRatios.length;
  }

  reset() {
    const b = this.bike;
    this.x = LANES[2];
    this.lateralVelocity = 0;
    this.steerInput = 0;
    this.steering = 0;
    this.frontAngle = 0;
    this.lean = 0;
    this.speed = 0;
    this.throttle = 0;
    this.brake = 0;
    this.gear = this.transmission === 'manual' ? 1 : 0;
    this.shiftTimer = 0;
    this.shiftCount = 0;
    this.lastShift = 0;
    this.rpm = b.idleRpm;
    this.wheelRpm = 0;
    this.limiter = false;
    this.distanceMeters = 0;
    this.acceleration = 0;
    this.boundaryHit = false;
    this.boundaryContact = 0;
    this.atBoundary = false;
    this.boostActive = false;
    this.boostTimer = 0;
    this.boostCooldownTimer = 0;
  }

  setTransmission(mode) {
    const next = mode === 'manual' ? 'manual' : 'auto';
    if (next === this.transmission) return this.transmission;
    this.transmission = next;
    if (next === 'manual' && this.gear === 0) {
      this.gear = 1;
      this.shiftTimer = 0;
    }
    return this.transmission;
  }

  get speedKmh() {
    return this.speed * 3.6;
  }

  get speedFactor() {
    return clamp(this.speed / 50, 0, 1.2);
  }

  get rpmFraction() {
    return clamp(this.rpm / this.bike.gaugeMaxRpm, 0, 1);
  }

  get redlineFraction() {
    return this.bike.redlineRpm / this.bike.gaugeMaxRpm;
  }

  get maxGearSpeedKmh() {
    return this.gearSpeedKmh(this.maxGear, this.bike.redlineRpm);
  }

  get boostReady() {
    return !this.boostActive && this.boostCooldownTimer <= 0;
  }

  get boostCharge() {
    if (this.boostActive) return clamp(this.boostTimer / this.bike.boostDuration, 0, 1);
    if (this.boostCooldownTimer > 0) return clamp(1 - this.boostCooldownTimer / this.bike.boostCooldown, 0, 1);
    return 1;
  }

  activateBoost() {
    if (this.boostActive || this.boostCooldownTimer > 0 || this.speed < 2) return false;
    this.boostActive = true;
    this.boostTimer = this.bike.boostDuration;
    return true;
  }

  gearSpeedKmh(gear, rpm = this.bike.redlineRpm) {
    if (gear <= 0 || gear > this.maxGear) return 0;
    const ratio = this.bike.gearRatios[gear - 1] * this.bike.finalDrive;
    const wheelRadPerSec = (rpm / RPM_PER_RAD) / ratio;
    return wheelRadPerSec * BIKE.wheelRadius * 3.6;
  }

  wheelRpmFor(gear, speed = this.speed) {
    if (gear <= 0 || gear > this.maxGear) return 0;
    const ratio = this.bike.gearRatios[gear - 1] * this.bike.finalDrive;
    return (speed / BIKE.wheelRadius) * ratio * RPM_PER_RAD;
  }

  beginShift(nextGear, automatic = false) {
    this.lastShift = nextGear > this.gear ? 1 : -1;
    this.gear = nextGear;
    this.shiftTimer = BIKE.shiftDuration;
    this.shiftCount++;
    this.shiftAutomatic = automatic;
  }

  // Manual shift controls. Returns a small result so the HUD can explain why
  // a shift was rejected (over-rev, already shifting, etc.).
  shiftUp() {
    if (this.shiftTimer > 0) return { ok: false, reason: 'shifting' };
    if (this.gear >= this.maxGear) return { ok: false, reason: 'max' };
    this.beginShift(this.gear + 1, false);
    return { ok: true, gear: this.gear };
  }

  shiftDown() {
    if (this.shiftTimer > 0) return { ok: false, reason: 'shifting' };
    if (this.gear <= 0) return { ok: false, reason: 'min' };
    if (this.gear === 1 && this.speed > 2.8) return { ok: false, reason: 'stop-for-neutral' };
    const next = this.gear - 1;
    if (next > 0) {
      const nextRpm = this.wheelRpmFor(next, this.speed);
      if (nextRpm > this.bike.maxRpm * 1.04) return { ok: false, reason: 'overrev' };
    }
    this.beginShift(next, false);
    return { ok: true, gear: this.gear };
  }

  refreshRpm() {
    this.rpm = clamp(this.wheelRpmFor(this.gear, this.speed), this.bike.idleRpm, this.bike.maxRpm);
  }

  cutSpeed(retention) {
    this.speed = Math.max(0, this.speed * clamp(retention, 0.05, 1));
    this.shiftTimer = Math.min(this.shiftTimer, 0.05);
    if (this.boostActive) {
      this.boostActive = false;
      this.boostTimer = 0;
      this.boostCooldownTimer = this.bike.boostCooldown;
    }
    this.refreshRpm();
  }

  addLateralKick(amount) {
    this.lateralVelocity += amount;
  }

  update(dt, input = {}) {
    if (!(dt > 0)) {
      this.boundaryHit = false;
      return;
    }

    const b = this.bike;
    const steerIn = clamp(input.steer || 0, -1, 1);
    let throttleIn = clamp(input.throttle || 0, 0, 1);
    const brakeIn = clamp(input.brake || 0, 0, 1);

    // Speed boost timer & cooldown
    if (input.boost && this.boostReady && brakeIn < 0.1) {
      this.activateBoost();
    }
    if (this.boostActive) {
      this.boostTimer -= dt;
      if (this.boostTimer <= 0 || brakeIn > 0.25) {
        this.boostActive = false;
        this.boostTimer = 0;
        this.boostCooldownTimer = b.boostCooldown;
      } else {
        throttleIn = Math.max(throttleIn, 1);
      }
    } else if (this.boostCooldownTimer > 0) {
      this.boostCooldownTimer = Math.max(0, this.boostCooldownTimer - dt);
    }

    this.steerInput = steerIn;
    this.throttle = throttleIn;
    this.brake = brakeIn;

    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    // --- Automatic gearbox decisions happen before engine force is applied.
    if (this.transmission === 'auto' && this.shiftTimer <= 0) {
      if (this.gear === 0) {
        if (throttleIn > 0.05) this.beginShift(1, true);
      } else {
        const currentRpm = this.wheelRpmFor(this.gear, this.speed);
        if (throttleIn > 0.05 && currentRpm >= b.upshiftRpm && this.gear < this.maxGear) {
          this.beginShift(this.gear + 1, true);
        } else if (currentRpm < b.downshiftRpm[this.gear] && this.gear > 1) {
          this.beginShift(this.gear - 1, true);
        } else if (
          this.gear === 1 && this.speed < 0.55 && brakeIn > 0.2
        ) {
          this.gear = 0;
          this.shiftTimer = 0;
        }
      }
    }

    // --- Longitudinal engine simulation.
    const ratio = this.gear > 0 ? b.gearRatios[this.gear - 1] * b.finalDrive : 0;
    const wheelRpm = this.gear > 0
      ? (this.speed / BIKE.wheelRadius) * ratio * RPM_PER_RAD
      : 0;
    this.wheelRpm = wheelRpm;

    const effectiveRedline = this.boostActive ? b.maxRpm * 0.98 : b.redlineRpm;
    let effectiveThrottle = throttleIn;
    let limiter = false;
    if (this.shiftTimer > 0) effectiveThrottle = 0;
    if (this.gear > 0 && wheelRpm >= effectiveRedline) {
      effectiveThrottle = 0;
      limiter = true;
    }
    this.limiter = limiter;

    const boostFactor = this.boostActive ? b.boostMultiplier : 1;
    let acceleration = 0;
    if (this.gear > 0 && this.shiftTimer <= 0) {
      acceleration += effectiveThrottle * b.gearAccel[this.gear] * torqueFactor(this.rpm, b.redlineRpm) * boostFactor;
      if (effectiveThrottle < 0.05) acceleration -= b.engineBrake[this.gear];
    }
    // Aerodynamic drag and rolling resistance always oppose motion.
    acceleration -= b.drag * this.speed * Math.abs(this.speed);
    if (this.speed > 0.05) acceleration -= BIKE.rolling;
    if (brakeIn > 0) {
      acceleration -= brakeIn * b.brakeDecel;
    }
    if (this.speed <= 0 && acceleration < 0) acceleration = 0;
    const previousSpeed = this.speed;
    this.speed = Math.max(0, this.speed + acceleration * dt);
    if (this.speed < 0.03 && brakeIn > 0.1) this.speed = 0;
    this.acceleration = dt > 0 ? (this.speed - previousSpeed) / dt : 0;
    this.distanceMeters += this.speed * dt;

    // --- Engine speed from the gear ratio (or free revs in neutral).
    let rpmTarget;
    if (this.gear === 0) {
      rpmTarget = b.idleRpm + throttleIn * (b.redlineRpm - b.idleRpm);
    } else {
      const afterRpm = this.wheelRpmFor(this.gear, this.speed);
      if (this.shiftTimer > 0) {
        rpmTarget = Math.max(b.idleRpm, afterRpm) + throttleIn * 700;
      } else if (this.speed < 3.2) {
        rpmTarget = Math.max(afterRpm, b.idleRpm + throttleIn * 2000);
      } else {
        rpmTarget = afterRpm;
      }
    }
    rpmTarget = clamp(rpmTarget, 650, b.maxRpm);
    this.rpm = damp(this.rpm, rpmTarget, this.shiftTimer > 0 ? 17 : 10, dt);

    // --- Free lateral steering.
    const controlScale = clamp(input.control ?? 1, 0.25, 1);
    const steeringTarget = steerIn * controlScale;
    this.steering = damp(this.steering, steeringTarget, b.steerResponse, dt);

    const speedGrip = clamp(this.speed / 4.5, 0, 1);
    const highSpeed = clamp((this.speed - 6) / 28, 0, 1);
    const maxLateral = lerp(b.lowSpeedLateral, b.maxLateralSpeed, highSpeed) * speedGrip;
    const targetLateral = this.steering * maxLateral;
    const speedingUp = Math.abs(targetLateral) >= Math.abs(this.lateralVelocity)
      && Math.sign(targetLateral || 1) === Math.sign(this.lateralVelocity || targetLateral || 1);
    const rate = speedingUp ? BIKE.lateralAccel : BIKE.lateralDecel;
    this.lateralVelocity = moveToward(
      this.lateralVelocity, targetLateral, rate * Math.max(0.32, speedGrip) * dt
    );
    this.x += this.lateralVelocity * dt;

    this.boundaryHit = false;
    if (this.x < -BIKE.boundary) {
      this.x = -BIKE.boundary;
      if (this.lateralVelocity < 0) this.lateralVelocity = 0;
      this.boundaryHit = true;
    } else if (this.x > BIKE.boundary) {
      this.x = BIKE.boundary;
      if (this.lateralVelocity > 0) this.lateralVelocity = 0;
      this.boundaryHit = true;
    }
    if (this.boundaryHit) {
      this.boundaryContact += dt;
      this.steering *= 0.35;
    } else {
      this.boundaryContact = 0;
    }

    const leanTarget = clamp(
      (this.lateralVelocity / b.maxLateralSpeed) * 0.72 + this.steering * 0.28, -1, 1
    ) * b.leanAngle * speedGrip;
    this.lean = damp(this.lean, leanTarget, 6.5, dt);

    const forkLock = lerp(0.36, 0.12, clamp(this.speed / 48, 0, 1));
    this.frontAngle = damp(this.frontAngle, -this.steering * forkLock, 18, dt);
  }
}
