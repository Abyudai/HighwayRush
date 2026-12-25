import { getMotorcycleSpec } from './bikes.js';

// Procedural, bike-specific engine audio. Each engine architecture (inline-4,
// long-stroke thumper, two-stroke single) is synthesised from its own harmonic
// spectrum, firing frequency, resonant exhaust path, intake noise and
// mechanical layers rather than pitching one shared sample. All values come
// from oscillator/filter synthesis, so they are original approximations of the
// character class, not recordings of any specific motorcycle.

const MIN_GAIN = 0.0001;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));

// Per-bike voicing: harmonic roll-off, odd/even balance, resonant peak,
// intake/exhaust noise, sub level, drive and wind contribution.
const BIKE_TUNING = {
  'ninja-h2r': {
    engineType: 'inline4', decay: 0.82, odd: 0.8, even: 1.0, peak: 0.34, formant: 7,
    bodyGain: 0.62, midGain: 0.46, subGain: 0.22, raspGain: 0.46, drive: 0.9,
    intake: 0.10, wind: 0.13, whine: 1.0, base: 0.18, throttleGain: 0.42,
    cutoffBase: 560, cutoffSpan: 3100, popGain: 0.08, engineGain: 0.56,
  },
  'himalayan': {
    engineType: 'thumper', decay: 1.02, odd: 1.0, even: 0.72, peak: 0.55, formant: 9,
    bodyGain: 0.72, midGain: 0.36, subGain: 0.34, raspGain: 0.32, drive: 0.72,
    intake: 0.11, wind: 0.11, whine: 0.0, base: 0.22, throttleGain: 0.36,
    cutoffBase: 320, cutoffSpan: 1650, popGain: 0.07, engineGain: 0.6,
  },
  'classic-350': {
    engineType: 'thumper', decay: 1.08, odd: 1.0, even: 0.62, peak: 0.62, formant: 8,
    bodyGain: 0.78, midGain: 0.30, subGain: 0.36, raspGain: 0.26, drive: 0.62,
    intake: 0.08, wind: 0.085, whine: 0.0, base: 0.24, throttleGain: 0.34,
    cutoffBase: 270, cutoffSpan: 1320, popGain: 0.09, engineGain: 0.64,
  },
  'bullet-350': {
    engineType: 'thumper', decay: 1.16, odd: 1.0, even: 0.55, peak: 0.7, formant: 7,
    bodyGain: 0.84, midGain: 0.24, subGain: 0.42, raspGain: 0.2, drive: 0.55,
    intake: 0.07, wind: 0.08, whine: 0.0, base: 0.25, throttleGain: 0.32,
    cutoffBase: 235, cutoffSpan: 1150, popGain: 0.10, engineGain: 0.68,
  },
  'hunter-350': {
    engineType: 'thumper', decay: 0.92, odd: 0.9, even: 0.85, peak: 0.42, formant: 10,
    bodyGain: 0.66, midGain: 0.4, subGain: 0.3, raspGain: 0.36, drive: 0.7,
    intake: 0.11, wind: 0.1, whine: 0.0, base: 0.21, throttleGain: 0.4,
    cutoffBase: 330, cutoffSpan: 1650, popGain: 0.075, engineGain: 0.58,
  },
  'rx-100': {
    engineType: 'twostroke', decay: 0.66, odd: 1.0, even: 0.95, peak: 0.44, formant: 14,
    bodyGain: 0.6, midGain: 0.5, subGain: 0.14, raspGain: 0.56, drive: 0.82,
    intake: 0.14, wind: 0.095, whine: 0.0, base: 0.16, throttleGain: 0.48,
    cutoffBase: 520, cutoffSpan: 2450, popGain: 0.055, engineGain: 0.52,
  },
};

function fallbackTuning(spec) {
  const type = spec.audio?.engineType || 'inline4';
  return BIKE_TUNING[spec.id] || BIKE_TUNING[type === 'thumper' ? 'classic-350' : type === 'twostroke' ? 'rx-100' : 'ninja-h2r'];
}

// Build harmonic amplitude tables for PeriodicWave. Real (cosine) is zero, so
// every partial is phase-aligned like a comb-like exhaust pulse train.
function buildPartials(tuning) {
  const N = tuning.engineType === 'thumper' ? 52 : 40;
  const amps = new Float32Array(N + 1);
  for (let n = 1; n <= N; n++) {
    let a = Math.pow(n, -tuning.decay);
    a *= n % 2 === 1 ? tuning.odd : tuning.even;
    if (tuning.engineType === 'thumper') {
      // Broad low/mid "thump" formant plus a short upper cut-off.
      const d = (n - tuning.formant) / 4.5;
      a *= 1 + tuning.peak * Math.exp(-d * d) + 0.3 * Math.exp(-Math.pow((n - tuning.formant * 2.2) / 7, 2));
      a *= Math.exp(-n / 34);
    } else if (tuning.engineType === 'inline4') {
      // Smooth screaming top end; slight dip around the fourth harmonic.
      const d = (n - tuning.formant) / 5;
      a *= 1 + tuning.peak * Math.exp(-d * d) + 0.18 * Math.exp(-Math.pow((n - 16) / 7, 2));
    } else {
      // Two-stroke: buzzy, reedy, strong upper harmonics (ring-ding-ding).
      const d = (n - tuning.formant) / 3.5;
      a *= 0.75 + tuning.peak * Math.exp(-d * d);
      a *= 0.8 + 0.3 * Math.abs(Math.sin(n * 1.7));
    }
    amps[n] = a;
  }
  // Normalise so different voicings sit at a comparable level.
  let sum = 0;
  for (let n = 1; n <= N; n++) sum += amps[n] * amps[n];
  const norm = 1 / Math.sqrt(Math.max(sum, 1e-6));
  for (let n = 1; n <= N; n++) amps[n] *= norm;
  return amps;
}

function buildRaspPartials(tuning) {
  const N = 28;
  const amps = new Float32Array(N + 1);
  for (let n = 1; n <= N; n++) {
    let a = Math.pow(n, -0.42) * (n > 5 ? 1 : 0.25);
    if (tuning.engineType === 'thumper') a *= n % 2 === 1 ? 1.0 : 0.45;
    if (tuning.engineType === 'twostroke') a *= 0.7 + 0.5 * Math.abs(Math.sin(n * 2.1));
    amps[n] = a;
  }
  let sum = 0;
  for (let n = 1; n <= N; n++) sum += amps[n] * amps[n];
  const norm = 1 / Math.sqrt(Math.max(sum, 1e-6));
  for (let n = 1; n <= N; n++) amps[n] *= norm;
  return amps;
}

export class GameAudio {
  constructor(volume = 0.35, bikeId = 'ninja-h2r') {
    this.volume = clamp(volume, 0, 1);
    this.spec = getMotorcycleSpec(bikeId);
    this.bikeId = this.spec.id;
    this.engineType = this.spec.audio?.engineType || 'inline4';
    this.tuning = fallbackTuning(this.spec);
    this.partials = buildPartials(this.tuning);
    this.raspPartials = buildRaspPartials(this.tuning);

    this.context = null;
    this.started = false;
    this.paused = false;
    this.rpm = this.spec.physics.idleRpm;
    this.throttle = 0;
    this.gear = 0;
    this.limiter = false;
    this.boost = false;
    this.speedFactor = 0;
    this.speed = 0;
    this.acceleration = 0;
    this.playerX = 0;

    this._lastGear = null;
    this._lastState = null;
    this._lastUpdateSec = 0;
    this._smThrottle = 0;
    this._overrun = 0;
    this._shiftCut = 0;
    this._shiftCutTime = 0.11;
    this._popTimer = 0;
    this._lopePhase = 0;
    this._noiseBuffer = null;
    this._rng = 0x1234567;

    this.shiftEvents = 0;
    this.popEvents = 0;
    this.hornEvents = 0;
    this.lastShift = null;
    this.debug = {
      bikeId: this.bikeId, engineType: this.engineType, rpm: this.rpm, throttle: 0, gear: 0,
      f0: 0, targetF0: 0, cutoff: 0, load: 0, wind: 0, overrun: 0, pan: 0,
      boost: false, limiter: false, shifting: false, shiftEvents: 0, popEvents: 0, started: false,
    };
  }

  _rand() {
    // Small deterministic PRNG for pop spacing/tone (no Math.random churn).
    this._rng = (Math.imul(this._rng, 1664525) + 1013904223) >>> 0;
    return this._rng / 4294967296;
  }

  setBike(bikeId) {
    this.spec = getMotorcycleSpec(bikeId);
    this.bikeId = this.spec.id;
    this.engineType = this.spec.audio?.engineType || 'inline4';
    this.tuning = fallbackTuning(this.spec);
    this.partials = buildPartials(this.tuning);
    this.raspPartials = buildRaspPartials(this.tuning);
    if (this.started && this.context && this.bodyOsc) {
      const waveBody = this.context.createPeriodicWave(new Float32Array(this.partials.length), this.partials);
      const waveRasp = this.context.createPeriodicWave(new Float32Array(this.raspPartials.length), this.raspPartials);
      this.bodyOsc.setPeriodicWave(waveBody);
      this.midOsc.setPeriodicWave(waveRasp);
      this.raspOsc.setPeriodicWave(waveRasp);
      this.preFilter.Q.setTargetAtTime(this.engineType === 'twostroke' ? 2.6 : this.engineType === 'thumper' ? 1.9 : 1.4, this.context.currentTime, 0.05);
    }
    this._lopePhase = 0;
  }

  _makeNoiseBuffer(ctx) {
    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = this._rand() * 2 - 1;
      // Slightly pinked noise sounds more natural than raw white noise.
      last = last * 0.32 + white * 0.68;
      data[i] = last;
    }
    return buffer;
  }

  _makeShaperCurve() {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2) * 0.85;
    }
    return curve;
  }

  unlock() {
    if (this.started) {
      if (this.context?.state === 'suspended' && !this.paused) {
        try { this.context.resume(); } catch { /* optional */ }
      }
      return;
    }
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    try {
      this.context = new AudioContextClass();
      const ctx = this.context;
      this._noiseBuffer = this._makeNoiseBuffer(ctx);

      // Master volume -> gentle bus compressor -> speakers.
      this.master = ctx.createGain();
      this.master.gain.value = this.paused ? 0 : this.volume;
      this.compressor = ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.2;
      this.master.connect(this.compressor).connect(ctx.destination);

      // --- Engine bus and stereo placement -------------------------------
      this.enginePan = ctx.createStereoPanner();
      this.enginePan.pan.value = 0;
      this.enginePan.connect(this.master);
      this.engineBus = ctx.createGain();
      this.engineBus.gain.value = this.tuning.engineGain;
      this.engineBus.connect(this.enginePan);

      // Body path: periodic waveform -> low-pass -> soft saturation -> drive.
      this.bodyOsc = ctx.createOscillator();
      this.bodyOsc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(this.partials.length), this.partials));
      this.bodyOsc.frequency.value = 40;
      this.bodyGain = ctx.createGain();
      this.bodyGain.gain.value = MIN_GAIN;
      this.bodyOsc.connect(this.bodyGain);

      this.midOsc = ctx.createOscillator();
      this.midOsc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(this.raspPartials.length), this.raspPartials));
      this.midOsc.frequency.value = 80;
      this.midGain = ctx.createGain();
      this.midGain.gain.value = MIN_GAIN;
      this.midOsc.connect(this.midGain);

      this.subOsc = ctx.createOscillator();
      this.subOsc.type = 'sine';
      this.subOsc.frequency.value = 20;
      this.subGain = ctx.createGain();
      this.subGain.gain.value = MIN_GAIN;
      this.subOsc.connect(this.subGain);

      this.preFilter = ctx.createBiquadFilter();
      this.preFilter.type = 'lowpass';
      this.preFilter.frequency.value = 600;
      this.preFilter.Q.value = this.engineType === 'twostroke' ? 2.6 : this.engineType === 'thumper' ? 1.9 : 1.4;
      this.shaper = ctx.createWaveShaper();
      this.shaper.curve = this._makeShaperCurve();
      this.shaper.oversample = '2x';
      this.driveGain = ctx.createGain();
      this.driveGain.gain.value = 0.6;

      this.bodyGain.connect(this.preFilter);
      this.midGain.connect(this.preFilter);
      this.subGain.connect(this.preFilter);
      this.preFilter.connect(this.shaper).connect(this.driveGain).connect(this.engineBus);

      // Resonant pipe / expansion-chamber path (bypasses the low-pass).
      this.raspOsc = ctx.createOscillator();
      this.raspOsc.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(this.raspPartials.length), this.raspPartials));
      this.raspOsc.frequency.value = 160;
      this.raspFilter = ctx.createBiquadFilter();
      this.raspFilter.type = 'bandpass';
      this.raspFilter.frequency.value = 700;
      this.raspFilter.Q.value = this.engineType === 'twostroke' ? 3.4 : this.engineType === 'thumper' ? 2.2 : 1.8;
      this.raspGain = ctx.createGain();
      this.raspGain.gain.value = MIN_GAIN;
      this.raspOsc.connect(this.raspFilter).connect(this.raspGain).connect(this.engineBus);

      // Intake / mechanical noise layer.
      this.intakeSource = ctx.createBufferSource();
      this.intakeSource.buffer = this._noiseBuffer;
      this.intakeSource.loop = true;
      this.intakeFilter = ctx.createBiquadFilter();
      this.intakeFilter.type = 'bandpass';
      this.intakeFilter.frequency.value = 900;
      this.intakeFilter.Q.value = 0.8;
      this.intakeGain = ctx.createGain();
      this.intakeGain.gain.value = MIN_GAIN;
      this.intakeSource.connect(this.intakeFilter).connect(this.intakeGain).connect(this.engineBus);

      // Supercharger whine (only audible for the H2R voicing when revving/boosting).
      this.whineOsc = ctx.createOscillator();
      this.whineOsc.type = 'triangle';
      this.whineOsc.frequency.value = 600;
      this.whineGain = ctx.createGain();
      this.whineGain.gain.value = 0;
      this.whineOsc.connect(this.whineGain).connect(this.engineBus);

      // Wind noise layer, independent of engine load.
      this.windSource = ctx.createBufferSource();
      this.windSource.buffer = this._noiseBuffer;
      this.windSource.loop = true;
      this.windSource.playbackRate.value = 1.17;
      this.windFilter = ctx.createBiquadFilter();
      this.windFilter.type = 'bandpass';
      this.windFilter.frequency.value = 520;
      this.windFilter.Q.value = 0.55;
      this.windGain = ctx.createGain();
      this.windGain.gain.value = MIN_GAIN;
      this.windPan = ctx.createStereoPanner();
      this.windPan.pan.value = 0;
      this.windSource.connect(this.windFilter).connect(this.windGain).connect(this.windPan).connect(this.master);

      // Start every continuous source; gains stay at zero until update()
      // (or when paused) so unlock is silent until the bike moves.
      for (const osc of [this.bodyOsc, this.midOsc, this.subOsc, this.raspOsc, this.whineOsc]) osc.start();
      this.intakeSource.start();
      this.windSource.start();

      this.started = true;
      if (this._lastState) this.update(this._lastState);
    } catch {
      this.context = null;
      this.started = false;
    }
  }

  setVolume(value) {
    this.volume = clamp(Number(value) || 0, 0, 1);
    if (this.master && !this.paused) {
      this.master.gain.setTargetAtTime(this.volume, this.context.currentTime, 0.06);
    }
    if (this.volume > 0) this.unlock();
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (!this.master || !this.context) return;
    this.master.gain.setTargetAtTime(
      this.paused ? 0 : this.volume, this.context.currentTime, 0.08
    );
    if (this.paused) {
      try { this.context.suspend(); } catch { /* optional */ }
    } else {
      try { this.context.resume(); } catch { /* optional */ }
    }
  }

  _noiseBurst({ at, duration, gain, freq, q = 1, type = 'bandpass', pan = null, rampUp = 0.008 }) {
    if (!this.started || !this._noiseBuffer) return;
    try {
      const ctx = this.context;
      const src = ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      src.playbackRate.value = 0.8 + this._rand() * 0.5;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(MIN_GAIN, at);
      g.gain.exponentialRampToValueAtTime(Math.max(MIN_GAIN, gain), at + rampUp);
      g.gain.exponentialRampToValueAtTime(MIN_GAIN, at + duration);
      let tail = filter.connect(g);
      if (pan != null) {
        const p = ctx.createStereoPanner();
        p.pan.value = clamp(pan, -1, 1);
        tail = tail.connect(p);
      }
      tail.connect(this.master);
      src.connect(filter);
      src.start(at, this._rand() * 1.4, duration + 0.03);
    } catch { /* audio is non-critical */ }
  }

  // Gear-change sound: brief drive cut, a mechanical clunk and (on downshifts)
  // a small throttle-blip bark so shifts are audible as well as visible.
  _triggerShift(up, targetF0, now) {
    this.shiftEvents++;
    this.lastShift = { up, to: this.gear, time: Math.round(now * 1000) / 1000 };
    this._shiftCut = this._shiftCutTime;
    this._noiseBurst({
      at: now, duration: 0.085, gain: up ? 0.16 : 0.2,
      freq: up ? 1650 : 980, q: 1.5,
    });
    if (!this.started || !this.context) return;
    try {
      const ctx = this.context;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const base = Math.max(28, targetF0);
      if (up) {
        osc.frequency.setValueAtTime(base * 1.25, now);
        osc.frequency.exponentialRampToValueAtTime(base * 0.82, now + 0.09);
      } else {
        osc.frequency.setValueAtTime(base * 0.85, now);
        osc.frequency.exponentialRampToValueAtTime(base * 1.7, now + 0.11);
        osc.frequency.exponentialRampToValueAtTime(base * 1.15, now + 0.22);
      }
      const g = ctx.createGain();
      const peak = up ? 0.07 : 0.11;
      g.gain.setValueAtTime(MIN_GAIN, now);
      g.gain.exponentialRampToValueAtTime(peak, now + 0.012);
      g.gain.exponentialRampToValueAtTime(MIN_GAIN, now + (up ? 0.12 : 0.24));
      osc.connect(g).connect(this.engineBus);
      osc.start(now);
      osc.stop(now + 0.26);
    } catch { /* audio is non-critical */ }
  }

  _schedulePop(now) {
    this.popEvents++;
    const g = this.tuning.popGain * (0.6 + this._rand() * 0.9);
    this._noiseBurst({
      at: now, duration: 0.055 + this._rand() * 0.06, gain: g,
      freq: 150 + this._rand() * 240, q: 0.9, type: 'bandpass', rampUp: 0.004,
    });
  }

  // Accepts either a legacy numeric speed factor or a state object:
  // { rpm, throttle, gear, limiter, boost, speedFactor, speed, acceleration, playerX }.
  update(state) {
    if (typeof state === 'number') {
      state = { speedFactor: state, rpm: 1300 + state * 6000, throttle: state * 0.5 };
    }
    if (!state) return this.debug;
    this._lastState = state;

    const perfNow = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    let dt = perfNow - this._lastUpdateSec;
    if (!(dt > 0) || dt > 0.25) dt = 1 / 60;
    this._lastUpdateSec = perfNow;

    const p = this.spec.physics;
    this.rpm = clamp(Number(state.rpm ?? this.rpm) || p.idleRpm, 600, p.maxRpm * 1.03);
    this.throttle = clamp(Number(state.throttle ?? 0) || 0, 0, 1);
    this.gear = state.gear ?? 0;
    this.limiter = !!state.limiter;
    this.boost = !!state.boost;
    this.speedFactor = clamp(Number(state.speedFactor ?? 0) || 0, 0, 1.3);
    this.speed = Number.isFinite(state.speed) ? state.speed : this.speedFactor * 50;
    this.acceleration = Number(state.acceleration ?? 0) || 0;
    this.playerX = Number.isFinite(state.playerX) ? state.playerX : this.playerX;

    const t = this.tuning;
    const redline = p.redlineRpm || 12000;
    const firingOrder = this.spec.audio?.firingOrder || (this.engineType === 'inline4' ? 2 : this.engineType === 'twostroke' ? 1 : 0.5);
    const targetF0 = Math.max(3, (this.rpm / 60) * firingOrder);
    const rpmNorm = clamp(this.rpm / redline, 0, 1.25);

    this._smThrottle = damp(this._smThrottle, this.throttle, 18, dt);
    const idleAmount = 1 - clamp(this._smThrottle * 1.5, 0, 1);
    const overrunTarget = (this._smThrottle < 0.09 && rpmNorm > 0.3 && this.gear > 0 && this.acceleration <= 0.3) ? 1 : 0;
    this._overrun = damp(this._overrun, overrunTarget, overrunTarget ? 5 : 8, dt);

    // Gear changes produce a short cut/clunk instead of an instant pitch jump.
    if (this._lastGear === null) this._lastGear = this.gear;
    else if (this.gear !== this._lastGear) {
      const up = this.gear > this._lastGear;
      this._lastGear = this.gear;
      const nowCtx = this.started && this.context ? this.context.currentTime : 0;
      this._triggerShift(up, targetF0, nowCtx);
    }
    if (this._shiftCut > 0) this._shiftCut = Math.max(0, this._shiftCut - dt);

    // Idle lope: mainly the long-stroke thumpers, a subtle burble elsewhere.
    const lopeDepth = (this.engineType === 'thumper' ? 0.16 : this.engineType === 'twostroke' ? 0.06 : 0.035) * idleAmount;
    this._lopePhase += dt * Math.PI * targetF0;
    const lope = 1 - lopeDepth + lopeDepth * (0.5 + 0.5 * Math.sin(this._lopePhase));

    const cutoff = clamp(
      t.cutoffBase + t.cutoffSpan * rpmNorm + this._smThrottle * 1400 + (this.boost ? 900 : 0) + (this.limiter ? 500 : 0),
      160, 9000
    );
    const raspFreq = clamp(targetF0 * (this.engineType === 'twostroke' ? 8 : 5) + 180, 180, 5600);
    const wind = Math.pow(clamp(this.speedFactor, 0, 1.25), 1.35) * t.wind;
    let load = t.base + rpmNorm * 0.22 + this._smThrottle * t.throttleGain + (this.boost ? 0.06 : 0) + this._overrun * 0.04;
    if (this.gear === 0) load *= 0.82;
    if (this._shiftCut > 0) load *= 0.34 + 0.66 * (1 - this._shiftCut / this._shiftCutTime);
    if (this.limiter) load *= 0.8 + 0.2 * Math.sin(perfNow * 110);
    load *= lope;
    const sustainedYaw = 0;
    void sustainedYaw;

    const pan = clamp(this.playerX / 9, -0.5, 0.5);
    this.debug = {
      bikeId: this.bikeId,
      engineType: this.engineType,
      rpm: Math.round(this.rpm),
      throttle: +this.throttle.toFixed(3),
      smoothedThrottle: +this._smThrottle.toFixed(3),
      gear: this.gear,
      f0: +targetF0.toFixed(2),
      targetF0: +targetF0.toFixed(2),
      cutoff: Math.round(cutoff),
      raspFreq: Math.round(raspFreq),
      load: +load.toFixed(4),
      wind: +wind.toFixed(4),
      overrun: +this._overrun.toFixed(3),
      pan: +pan.toFixed(3),
      boost: this.boost,
      limiter: this.limiter,
      shifting: this._shiftCut > 0,
      shiftEvents: this.shiftEvents,
      popEvents: this.popEvents,
      started: this.started,
    };

    if (!this.started || this.paused || !this.context) return this.debug;
    const now = this.context.currentTime;
    const set = (param, value, tc = 0.03) => param.setTargetAtTime(value, now, tc);

    set(this.bodyOsc.frequency, targetF0, 0.022);
    set(this.midOsc.frequency, targetF0 * 2.004, 0.022);
    set(this.subOsc.frequency, this.engineType === 'thumper' ? targetF0 : targetF0 * 0.5, 0.035);
    set(this.raspOsc.frequency, targetF0 * (this.engineType === 'inline4' ? 1.0 : 2.0), 0.024);

    set(this.preFilter.frequency, cutoff, 0.045);
    set(this.preFilter.Q, this.preFilter.Q.value, 0.1);
    set(this.raspFilter.frequency, raspFreq, 0.04);

    set(this.bodyGain.gain, Math.max(MIN_GAIN, load * t.bodyGain), 0.035);
    set(this.midGain.gain, Math.max(MIN_GAIN, load * t.midGain * (0.6 + 0.4 * this._smThrottle)), 0.035);
    set(this.subGain.gain, Math.max(MIN_GAIN, load * t.subGain), 0.045);
    set(this.driveGain.gain, Math.max(MIN_GAIN, 0.42 + t.drive * 0.45 * (0.55 + 0.45 * this._smThrottle) + this._overrun * 0.08), 0.04);
    set(this.raspGain.gain, Math.max(MIN_GAIN,
      (0.025 + rpmNorm * 0.08 + this._smThrottle * t.raspGain * 0.42 + (this.boost ? 0.05 : 0) + this._overrun * 0.04) * lope
    ), 0.04);
    set(this.intakeGain.gain, Math.max(MIN_GAIN, t.intake * (0.35 + rpmNorm * 0.65 + this._smThrottle * 0.55)), 0.05);
    set(this.engineBus.gain, t.engineGain * (0.92 + rpmNorm * 0.12), 0.05);
    set(this.enginePan.pan, pan, 0.08);

    set(this.windGain.gain, Math.max(MIN_GAIN, wind), 0.08);
    set(this.windFilter.frequency, 420 + clamp(this.speedFactor, 0, 1.25) * 820, 0.08);
    set(this.windPan.pan, pan * 0.7, 0.08);

    // Supercharger whine is tied to revs and boost, only for the H2R voicing.
    const whineOn = t.whine > 0 ? t.whine : 0;
    const whineFrequency = 520 + rpmNorm * 2400 + (this.boost ? 420 : 0);
    const whineLevel = whineOn * (0.003 + rpmNorm * rpmNorm * 0.018 + (this.boost ? 0.055 : 0));
    set(this.whineOsc.frequency, whineFrequency, 0.04);
    set(this.whineGain.gain, Math.max(MIN_GAIN, whineLevel), 0.06);

    // Overrun burble/pops on a closed throttle above idle.
    if (this._overrun > 0.55) {
      this._popTimer -= dt;
      if (this._popTimer <= 0) {
        this._popTimer = 0.07 + this._rand() * (this.engineType === 'inline4' ? 0.2 : 0.28);
        this._schedulePop(now);
      }
    } else {
      this._popTimer = 0.04;
    }
    return this.debug;
  }

  // Short synthesized impact thud for collisions.
  thud(strength = 1) {
    if (!this.started || this.paused || !this.master) return;
    try {
      const ctx = this.context;
      const now = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = this._noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.55 * strength, now);
      gain.gain.exponentialRampToValueAtTime(MIN_GAIN, now + 0.32);
      source.connect(filter).connect(gain).connect(this.master);
      source.start(now, 0, 0.36);

      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(95, now);
      thump.frequency.exponentialRampToValueAtTime(38, now + 0.25);
      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.5 * strength, now);
      thumpGain.gain.exponentialRampToValueAtTime(MIN_GAIN, now + 0.26);
      thump.connect(thumpGain).connect(this.master);
      thump.start(now);
      thump.stop(now + 0.28);
    } catch { /* audio is non-critical */ }
  }

  // Soft airy whoosh for near misses and overtakes, panned toward the passed car.
  whoosh(intensity = 1, pan = 0) {
    if (!this.started || this.paused || !this.master) return;
    try {
      const ctx = this.context;
      const now = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = this._noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(650, now);
      filter.frequency.exponentialRampToValueAtTime(1700, now + 0.26);
      filter.Q.value = 0.9;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(MIN_GAIN, now);
      gain.gain.exponentialRampToValueAtTime(0.16 * Math.max(0.1, intensity), now + 0.08);
      gain.gain.exponentialRampToValueAtTime(MIN_GAIN, now + 0.32);
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(pan, -1, 1) * 0.7, now);
      panner.pan.linearRampToValueAtTime(clamp(pan, -1, 1) * -0.2, now + 0.3);
      source.connect(filter).connect(gain).connect(panner).connect(this.master);
      source.start(now, 0.2, 0.36);
    } catch { /* audio is non-critical */ }
  }

  // Dual-tone car horn, panned relative to the player when a vehicle is given.
  horn(vehicle = null) {
    if (!this.started || this.paused || !this.master) return;
    this.hornEvents++;
    try {
      const ctx = this.context;
      const now = ctx.currentTime;
      const pan = vehicle && Number.isFinite(vehicle.x)
        ? clamp((vehicle.x - this.playerX) / 9, -0.9, 0.9)
        : 0;
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.master);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(MIN_GAIN, now);
      gain.gain.linearRampToValueAtTime(0.14, now + 0.02);
      gain.gain.setValueAtTime(0.14, now + 0.18);
      gain.gain.exponentialRampToValueAtTime(MIN_GAIN, now + 0.28);
      gain.connect(panner);

      const heavy = vehicle?.type === 'truck' || vehicle?.type === 'bus';
      const freqs = heavy ? [277, 349.23] : [392, 493.88];
      for (const freq of freqs) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = heavy ? 1050 : 1400;
        osc.connect(filter).connect(gain);
        osc.start(now);
        osc.stop(now + 0.3);
      }
    } catch { /* audio is non-critical */ }
  }

  getDebugState() {
    return { ...this.debug };
  }

  dispose() {
    if (this.context) {
      try { this.context.close(); } catch { /* already closed */ }
    }
    this.context = null;
    this.started = false;
  }
}
