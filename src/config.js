// Shared numbers and quality presets. Changing a value here affects every
// module, which keeps the game consistent.

// Lane centre reference positions on a four-lane highway (metres). Traffic
// spawns on lanes; the player steers continuously and is not bound to them.
export const LANES = [-5.25, -1.75, 1.75, 5.25];

export const ROAD = {
  width: 18,
  laneWidth: 3.5,
  shoulder: 2.2,
  segment: 600, // world repeat length for scenery and junctions
  visualLength: 720,
  speed: 22, // reference speed used by legacy helpers
};

// Sport-bike engine, transmission and handling. All values are SI unless the
// name says otherwise. Six speeds plus neutral, wet clutch, chain final drive.
export const BIKE = {
  wheelRadius: 0.32,
  idleRpm: 1300,
  redlineRpm: 12000,
  maxRpm: 13400,
  gearRatios: [9.4, 5.65, 4.04, 3.14, 2.57, 2.11],
  finalDrive: 4.0,
  upshiftRpm: 10800,
  downshiftRpm: [0, 0, 4300, 3900, 3600, 3350, 3100],
  shiftDuration: 0.17,
  // Peak longitudinal acceleration (m/s^2) available in each gear before drag.
  gearAccel: [0, 11.6, 10.4, 8.7, 7.2, 6.1, 5.2],
  engineBrake: [0, 2.6, 2.2, 1.8, 1.5, 1.25, 1.05],
  drag: 0.00065,
  rolling: 0.24,
  brakeDecel: 11.5,
  // Continuous lateral steering model.
  maxLateralSpeed: 10.6,
  lowSpeedLateral: 6.2,
  lateralAccel: 44,
  lateralDecel: 36,
  steerResponse: 17,
  leanAngle: 0.56,
  bikeHalfWidth: 0.40,
  bikeHalfLength: 1.06,
  boundary: ROAD.width / 2 - 0.55,
  // Gauge range for the tachometer and the default speedometer range.
  gaugeMaxRpm: 14000,
  gaugeMaxSpeedKmh: 280,
  // Gentle auto-cruise target (m/s) when no throttle key is held (~122 km/h).
  cruiseSpeed: 34,
};

// Collision behaviour is data-driven so the settings UI can switch profiles.
export const COLLISION_PROFILES = {
  standard: {
    label: 'Standard',
    penalty: 150,
    speedRetention: 0.52,
    lateralKick: 3.4,
    controlLoss: 0.65,
    invulnerability: 1.35,
    scoreStreakReset: true,
  },
  strict: {
    label: 'Strict',
    penalty: 300,
    speedRetention: 0.36,
    lateralKick: 4.2,
    controlLoss: 1.0,
    invulnerability: 1.8,
    scoreStreakReset: true,
  },
  forgiving: {
    label: 'Forgiving',
    penalty: 80,
    speedRetention: 0.7,
    lateralKick: 2.4,
    controlLoss: 0.3,
    invulnerability: 0.95,
    scoreStreakReset: false,
  },
};

// Every continuous score term is expressed per metre travelled, never per
// second. A stationary bike (speed 0) therefore earns exactly zero points and
// the same distance always earns the same score at any frame rate.
export const SCORE_RULES = {
  basePerMeter: 0.3,
  distancePointPerMeter: 1,
  overtake: 100,
  nearMiss: 220,
  nearMissClearance: 0.85, // strict free lateral air gap (metres) for a near miss
  nearMissMinSpeed: 20, // m/s (~72 km/h)
  nearMissMinRelSpeed: 7, // m/s (~25 km/h faster than target vehicle)
  nearMissCooldown: 1.8, // seconds between near-miss awards
  highSpeedThreshold: 30, // m/s (~108 km/h)
  highSpeedBonusPerMeter: 0.1,
  streakStepSeconds: 10,
  streakBonusPerMeter: 0.06, // added per active streak step, per metre
  streakMaxSteps: 6,
  comboStepSeconds: 15,
  comboStep: 0.1,
  comboMax: 2,
};

// Every preset changes real rendering work, not just labels:
//  - shadows:  single vs cascaded directional shadow maps (size + coverage)
//  - ao:       N8AO screen-space ambient occlusion (samples, half-res)
//  - bloom:    HDR bloom threshold/strength
//  - aa:       none / FXAA / SMAA applied after tone mapping
//  - grade:    display grade (split-tone, contrast, vignette, grain)
//  - liquid:   refraction taps + chromatic dispersion in the glass shader
//  - reflections: environment-map intensity on metallic/glass materials
export const QUALITY_PRESETS = {
  low: {
    label: 'Low',
    pixelRatio: 1,
    antialias: false,
    shadows: true,
    shadowMapSize: 512,
    shadowCascades: 1,
    contactShadows: true,
    fogDensity: 0.0075,
    drawDistance: 150,
    vegetationScale: 0.35,
    trafficCount: 10,
    birdCount: 5,
    pointLights: 0,
    particles: false,
    ao: { enabled: false },
    bloom: { enabled: false },
    aa: 'none',
    grade: { enabled: true, strength: 0.7, vignette: 0.2, grain: 0.012 },
    liquid: { enabled: true, taps: 6, chromatic: 0, blurScale: 0.7 },
    reflections: { intensity: 0.55 },
    // Advanced material / atmosphere features (see advancedMaterials.js and
    // liquidGlass.js). Low keeps shaders minimal.
    advanced: { flakes: 0, leaf: 0, pom: 0, pomSteps: 0, godRays: 0, godRaySamples: 0, heatHaze: 0 },
  },
  medium: {
    label: 'Medium',
    pixelRatio: 1.5,
    antialias: true,
    shadows: true,
    shadowMapSize: 1024,
    shadowCascades: 1,
    contactShadows: true,
    fogDensity: 0.0055,
    drawDistance: 210,
    vegetationScale: 0.65,
    trafficCount: 17,
    birdCount: 9,
    pointLights: 1,
    particles: false,
    ao: {
      enabled: true, halfRes: true, aoSamples: 8, denoiseSamples: 6,
      denoiseRadius: 10, distanceFalloff: 1.0, intensity: 1.8, aoRadius: 4.5,
    },
    bloom: { enabled: true, strength: 0.16, radius: 0.45, threshold: 0.92 },
    aa: 'fxaa',
    grade: { enabled: true, strength: 0.9, vignette: 0.24, grain: 0.016 },
    liquid: { enabled: true, taps: 10, chromatic: 0.35, blurScale: 0.85 },
    reflections: { intensity: 0.8 },
    advanced: { flakes: 0.4, leaf: 0.45, pom: 0, pomSteps: 0, godRays: 0.2, godRaySamples: 8, heatHaze: 0 },
  },
  high: {
    label: 'High',
    pixelRatio: 2,
    antialias: true,
    shadows: true,
    shadowMapSize: 2048,
    shadowCascades: 2,
    contactShadows: true,
    fogDensity: 0.0042,
    drawDistance: 285,
    vegetationScale: 1,
    trafficCount: 25,
    birdCount: 13,
    pointLights: 2,
    particles: true,
    ao: {
      enabled: true, halfRes: false, aoSamples: 16, denoiseSamples: 8,
      denoiseRadius: 12, distanceFalloff: 1.0, intensity: 2.1, aoRadius: 4.5,
    },
    bloom: { enabled: true, strength: 0.22, radius: 0.5, threshold: 0.9 },
    aa: 'smaa',
    grade: { enabled: true, strength: 1, vignette: 0.26, grain: 0.018 },
    liquid: { enabled: true, taps: 14, chromatic: 0.8, blurScale: 1 },
    reflections: { intensity: 1.0 },
    advanced: { flakes: 0.85, leaf: 0.85, pom: 0.6, pomSteps: 8, godRays: 0.55, godRaySamples: 12, heatHaze: 0.45 },
  },
  ultra: {
    label: 'Ultra',
    pixelRatio: 2,
    antialias: true,
    shadows: true,
    shadowMapSize: 4096,
    shadowCascades: 2,
    contactShadows: true,
    fogDensity: 0.0034,
    drawDistance: 360,
    vegetationScale: 1.35,
    trafficCount: 34,
    birdCount: 18,
    pointLights: 3,
    particles: true,
    ao: {
      enabled: true, halfRes: false, aoSamples: 24, denoiseSamples: 8,
      denoiseRadius: 14, distanceFalloff: 1.0, intensity: 2.4, aoRadius: 5.0,
    },
    bloom: { enabled: true, strength: 0.27, radius: 0.55, threshold: 0.88 },
    aa: 'smaa',
    grade: { enabled: true, strength: 1, vignette: 0.28, grain: 0.02 },
    liquid: { enabled: true, taps: 20, chromatic: 1, blurScale: 1.15 },
    reflections: { intensity: 1.2 },
    advanced: { flakes: 1.15, leaf: 1.15, pom: 1, pomSteps: 14, godRays: 1, godRaySamples: 16, heatHaze: 1 },
  },
};

export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

// A sensible first guess. Adaptive FPS monitoring can change it later.
export function detectQuality() {
  const ua = navigator.userAgent || '';
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4;

  if (mobile && cores <= 4) return 'low';
  if (mobile) return 'medium';

  // Ask the browser which GPU it is using. Integrated graphics can run the
  // game well at Medium but struggle with High's full-res AO and 2K cascades.
  let gpu = '';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    /* GPU info is optional */
  }
  const discrete = /NVIDIA|GeForce|RTX|GTX|Quadro|Radeon RX|Radeon Pro|Radeon\(TM\) Pro|Apple M[1-9]|Arc\(TM\)/i.test(gpu);
  const integrated = /Intel|UHD Graphics|HD Graphics|Iris|Radeon\(TM\) Vega|Mali|Adreno|PowerVR/i.test(gpu);
  if (discrete) return 'high';
  if (integrated) return 'medium';
  if (cores >= 8 && memory >= 8) return 'high';
  return 'medium';
}
