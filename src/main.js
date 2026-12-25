import * as THREE from 'three';

import {
  QUALITY_PRESETS,
  QUALITY_ORDER,
  BIKE,
  COLLISION_PROFILES,
  detectQuality,
} from './config.js';
import { clamp, damp, createEnvironmentMap } from './utils.js';
import { DayNightCycle } from './dayNight.js';
import { Environment } from './environment.js';
import { TrafficSystem } from './traffic.js';
import { JunctionTraffic } from './junctions.js';
import { Birds } from './birds.js';
import { Motorcycle } from './motorcycle.js';
import { SettingsUI } from './settings.js';
import { GameAudio } from './audio.js';
import { BikePhysics } from './physics.js';
import { Odometer, ScoreSystem } from './score.js';
import { ObstacleSystem } from './obstacles.js';
import { TireMarkSystem } from './tireMarks.js';
import { loadSettings, saveSettings } from './storage.js';
import { getMotorcycleSpec, MOTORCYCLE_LIST } from './bikes.js';
import { PostPipeline } from './postfx.js';
import { collectLiquidRects } from './liquidGlass.js';
import { advancedUniforms } from './advancedMaterials.js';
import { createContactShadowMaterial, disposeContactShadowTexture } from './contactShadows.js';

// ---------------------------------------------------------------------------
// Core setup: scene, camera, renderer. The orchestrator stays in main.js;
// physics, scoring, traffic, junctions and UI live in focused modules.
// ---------------------------------------------------------------------------

const savedSettings = loadSettings();
let qualityKey = QUALITY_PRESETS[savedSettings.quality] ? savedSettings.quality : detectQuality();
let preset = QUALITY_PRESETS[qualityKey];
let adaptiveEnabled = !savedSettings.quality;
let adaptiveCooldown = 8;
let adaptiveSeconds = 0;
let shadowMode = savedSettings.shadowMode || 'auto';
let trafficDensity = savedSettings.trafficDensity ?? 1;
let vegetationDensity = savedSettings.vegetationDensity ?? 1;
let steeringMode = savedSettings.steeringMode || 'both';
let transmissionMode = savedSettings.transmissionMode || 'auto';
let throttleMode = savedSettings.throttleMode || 'auto';
let gaugeMaxSpeed = savedSettings.gaugeMaxSpeed || 280;
let collisionMode = savedSettings.collisionMode || 'standard';
let uiGlass = savedSettings.uiGlass || 'frosted';
let selectedBike = savedSettings.selectedBike || 'ninja-h2r';
let paused = false;
let inMenu = false;
let crashed = false;
let hasActiveRide = false;
let displayMode = savedSettings.displayMode || 'windowed';
let resolution = savedSettings.resolution || '1600x900';
const MAX_HEARTS = 3;
let hearts = MAX_HEARTS;
const desktopBridge = window.highwayRushDesktop || null;
if (desktopBridge) document.body.classList.add('is-desktop');

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x87ceeb, preset.fogDensity);
// The equirectangular sky gradient is converted to a prefiltered PMREM
// environment map once a renderer exists (see buildEnvironment).
const rawEnvironmentMap = createEnvironmentMap();
scene.environment = rawEnvironmentMap;
scene.environmentIntensity = 0.75;

const camera = new THREE.PerspectiveCamera(
  58,
  window.innerWidth / window.innerHeight,
  0.1,
  Math.max(720, preset.drawDistance + 240)
);
camera.position.set(0, 2.12, 5.75);

function makeRenderer(antialias) {
  const instance = new THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' });
  instance.setSize(window.innerWidth, window.innerHeight);
  instance.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
  instance.shadowMap.enabled = preset.shadows;
  // three r188 removed PCFSoftShadowMap; the PCF path now performs a soft
  // Vogel-disk filter whose spread is controlled by each light's shadow.radius.
  instance.shadowMap.type = THREE.PCFShadowMap;
  instance.toneMapping = THREE.ACESFilmicToneMapping;
  instance.toneMappingExposure = 0.98;
  instance.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    ui?.showNotice?.('Graphics context lost — restoring…', 3.0);
  });
  instance.domElement.addEventListener('webglcontextrestored', () => {
    try {
      buildEnvironment();
      postfx?.setRenderer?.(renderer);
      ui?.showNotice?.('Graphics context restored', 2.0);
    } catch { /* ignore */ }
  });
  return instance;
}

let renderer = makeRenderer(preset.antialias);
const appElement = document.getElementById('app');
appElement.appendChild(renderer.domElement);

// Prefiltered environment map for physically based reflections. Rebuilt if
// the renderer is recreated (antialiasing preset change).
let environmentTarget = null;
function buildEnvironment() {
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const target = pmrem.fromEquirectangular(rawEnvironmentMap);
    pmrem.dispose();
    environmentTarget?.dispose();
    environmentTarget = target;
    scene.environment = target.texture;
  } catch (error) {
    console.warn('[HighwayRush] PMREM environment unavailable, using equirect map:', error);
    scene.environment = rawEnvironmentMap;
  }
}
buildEnvironment();

// ---------------------------------------------------------------------------
// Game systems
// ---------------------------------------------------------------------------

const dayNight = new DayNightCycle(scene, preset);
const environment = new Environment(scene, preset);
const traffic = new TrafficSystem(scene, preset);
const junctionTraffic = new JunctionTraffic(scene, traffic, environment);
traffic.crossTraffic = junctionTraffic;
const birds = new Birds(scene, preset.birdCount);
const obstacles = new ObstacleSystem(scene);
const tireMarks = new TireMarkSystem(scene);
const motorcycle = new Motorcycle(scene, camera, selectedBike);
motorcycle.setCameraMode(savedSettings.cameraMode || 'chase');
motorcycle.setRiderCustomization({
  helmetType: savedSettings.helmetType,
  helmetColor: savedSettings.helmetColor,
  outfitType: savedSettings.outfitType,
  outfitColor: savedSettings.outfitColor,
});
const audio = new GameAudio(savedSettings.volume ?? 0.35, selectedBike);
traffic.onHorn = (vehicle) => audio.horn(vehicle);
const physics = new BikePhysics(transmissionMode, selectedBike);

// Collision boxes follow the selected motorcycle's real model dimensions
// (length/width are independent of the graphics quality preset).
function syncPlayerCollider() {
  const dims = motorcycle.dimensions;
  const halfWidth = clamp(dims.width / 2, 0.34, 0.47);
  const halfLength = clamp(dims.length / 2, 0.96, 1.2);
  traffic.playerHalfWidth = halfWidth;
  traffic.playerHalfLength = halfLength;
  obstacles.playerHalfWidth = halfWidth;
  obstacles.playerHalfLength = halfLength;
}
syncPlayerCollider();
const odometer = new Odometer();
const score = new ScoreSystem();

// Post-processing pipeline (AO, bloom, AA, display grade, Liquid Glass shader).
const postfx = new PostPipeline(renderer, scene, camera, preset);

// Tight contact-shadow decal under the player motorcycle.
const bikeContactGeometry = new THREE.PlaneGeometry(1, 1);
const bikeContactMat = createContactShadowMaterial(0.52);
const bikeContact = new THREE.Mesh(bikeContactGeometry, bikeContactMat);
bikeContact.rotation.x = -Math.PI / 2;
bikeContact.scale.set(1.15, 2.75, 1);
bikeContact.position.y = 0.032;
bikeContact.renderOrder = 1;
scene.add(bikeContact);
function updateBikeContact(x, lean = 0) {
  bikeContact.position.x = x;
  bikeContact.rotation.z = lean * 0.12;
  const night = dayNight.night;
  bikeContactMat.opacity = preset.contactShadows === false ? 0 : 0.46 + night * 0.12;
}

function updateEnvironmentIntensity() {
  const refl = preset.reflections?.intensity ?? 1;
  scene.environmentIntensity = (0.3 + (1 - dayNight.night) * 0.5) * refl;
}

// Scales the advanced material shaders (clearcoat flakes, leaf translucency,
// asphalt POM) with the active preset. Low turns all of them off so the
// fragment shaders take their fast path.
function applyAdvancedPreset(activePreset) {
  const adv = activePreset.advanced || {};
  advancedUniforms.uFlakeStrength.value = adv.flakes ?? 0;
  advancedUniforms.uLeafTranslucency.value = adv.leaf ?? 0;
  advancedUniforms.uPomStrength.value = adv.pom ?? 0;
  advancedUniforms.uPomSteps.value = adv.pomSteps ?? 0;
}

// Scratch objects for projecting the sun direction into screen space.
const sunProbe = new THREE.Vector3();
const sunNdc = new THREE.Vector3();
function updateAdvancedAtmosphere(speedFactor) {
  const dn = dayNight;
  advancedUniforms.uSunDir.value.copy(dn.sunDir);
  advancedUniforms.uSunColor.value.copy(dn.sunColor);
  // Direct sun energy: zero below the horizon, dimmed at night.
  const elevation = clamp(dn.sunDir.y * 2.2, 0, 1);
  const energy = elevation * (1 - dn.night * 0.9);
  advancedUniforms.uSunEnergy.value = energy;
  // The sun is a directional light at infinity: project a far point along the
  // sun direction from the camera to find its screen position.
  sunProbe.copy(camera.position).addScaledVector(dn.sunDir, 500);
  sunNdc.copy(sunProbe).project(camera);
  const inFront = sunNdc.z > -1 && sunNdc.z < 1;
  const onScreen = Math.abs(sunNdc.x) < 1.25 && Math.abs(sunNdc.y) < 1.25;
  postfx.setAtmosphere({
    sunScreenX: clamp(sunNdc.x * 0.5 + 0.5, -0.25, 1.25),
    sunScreenY: clamp(sunNdc.y * 0.5 + 0.5, -0.25, 1.25),
    sunVisible: energy * (inFront && onScreen ? 1 : 0),
    sunTint: dn.sunColor,
    fogScatter: clamp((scene.fog?.density ?? 0.005) / 0.006, 0.25, 1.3),
    hazeSpeed: clamp(speedFactor, 0, 1),
  });
}

// Reusable per-frame scratch objects (no hot-loop allocations).
const physicsInput = { steer: 0, throttle: 0, brake: 0, boost: false, control: 1 };
const visualState = { lean: 0, steer: 0, frontAngle: 0, acceleration: 0, impact: null };
const cameraState = { lean: 0, steer: 0, shake: 0, shakePhase: 0, impactRoll: 0 };

// --- Crash physics (2D impulse model) --------------------------------------
// Jolt is not integrated: it would add a multi-megabyte WASM dependency and a
// parallel rigid-body world for a single dynamic body (the bike) colliding
// with kinematic traffic. Instead collisions are resolved with a proper
// impulse along the contact normal using relative velocity, direction and
// kerb mass, with restitution, a friction/tangential term, swept-OBB
// continuous detection (no tunnelling) and closing-velocity-only impulses
// (no energy gain). The NPC side receives the equal-and-opposite impulse.
const BIKE_MASS = 285;          // rider + motorcycle (kg)
const IMPACT_RESTITUTION = 0.16;
const IMPACT_TANGENT_FRICTION = 0.22;
// Reusable pre-allocated impact state for the bike + rider (no per-hit GC).
const playerImpact = {
  active: false, t: 0, duration: 1.05,
  roll: 0, pitch: 0, bounce: 0, riderRoll: 0, cameraRoll: 0,
  visual: { roll: 0, pitch: 0, bounce: 0, riderRoll: 0 },
};
function clearPlayerImpact() {
  playerImpact.active = false;
  playerImpact.t = 0;
  playerImpact.roll = playerImpact.pitch = playerImpact.bounce = 0;
  playerImpact.riderRoll = playerImpact.cameraRoll = 0;
  playerImpact.visual.roll = playerImpact.visual.pitch = 0;
  playerImpact.visual.bounce = playerImpact.visual.riderRoll = 0;
  visualState.impact = null;
  cameraState.impactRoll = 0;
}
function updatePlayerImpact(delta) {
  if (!playerImpact.active) {
    visualState.impact = null;
    cameraState.impactRoll = 0;
    return;
  }
  playerImpact.t += delta;
  const q = clamp(1 - playerImpact.t / playerImpact.duration, 0, 1);
  const decay = q * q;
  const wob = Math.sin(playerImpact.t * 26) * Math.exp(-playerImpact.t * 5.5);
  const v = playerImpact.visual;
  v.roll = playerImpact.roll * decay + playerImpact.roll * wob * 0.35;
  v.pitch = playerImpact.pitch * decay + playerImpact.pitch * wob * 0.3;
  v.bounce = Math.max(0, playerImpact.bounce * (decay * 0.6 + wob * 0.4));
  v.riderRoll = playerImpact.riderRoll * decay;
  visualState.impact = v;
  cameraState.impactRoll = playerImpact.cameraRoll * decay;
  if (playerImpact.t >= playerImpact.duration) clearPlayerImpact();
}
const audioState = {
  rpm: 0, throttle: 0, gear: 0, limiter: false, boost: false, speedFactor: 0,
  speed: 0, speedKmh: 0, acceleration: 0, playerX: 0,
};
const indicatorState = { active: false, state: 'green', label: '' };
const dashState = {
  speedKmh: 0, rpm: 0, gear: 0, transmission: 'auto', throttle: 0, brake: 0, limiter: false,
  boostCharge: 1, boostActive: false, indicatorDir: 0, indicatorBlink: false,
  bikeName: 'H2R', dashStyle: 'superbike',
  redlineRpm: BIKE.redlineRpm, upshiftRpm: BIKE.upshiftRpm, gaugeMaxRpm: BIKE.gaugeMaxRpm,
  score: 0, best: 0, tripKm: 0, lifetimeKm: 0, overtakes: 0, nearMisses: 0, junction: null,
};

// ---------------------------------------------------------------------------
// Input state. Steering is fully continuous: held keys, analog drag, touch
// pad and optional gyroscope all yield a value in [-1, 1].
// ---------------------------------------------------------------------------

const keys = new Set();
const DRIVE_KEYS = new Set([
  'a', 'd', 'arrowleft', 'arrowright', 'w', 'arrowup', 's', 'arrowdown', ' ', 'shift',
]);
let dragPointer = null;
let dragSteer = 0;
let orbitPointer = null;
let padSteer = 0;
let touchGas = false;
let touchBrake = false;
let touchBoost = false;
let manualIndicator = 0;
let gyroEnabled = false;
let gyroNeutral = null;
let gyroSteer = 0;
let gyroEvents = 0;

let collisionCooldown = 0;
let controlTimer = 0;
let controlTotal = 0;
let lastCollision = null;
let disposed = false;
let animationFrame = 0;
let elapsed = 0;
let fpsFrames = 0;
let fpsSeconds = 0;
let averageFps = 60;

function inputBlocked() {
  return paused || inMenu || crashed || ui.settingsOpen || ui.garageOpen;
}

function enableTouchMode() {
  document.body.classList.add('touch-mode');
}

function clearInputs() {
  keys.clear();
  dragPointer = null;
  dragSteer = 0;
  orbitPointer = null;
  showcaseDrag = null;
  padSteer = 0;
  ui.resetPad?.();
  touchGas = false;
  touchBrake = false;
  touchBoost = false;
  for (const button of document.querySelectorAll('.touch-btn.pressed')) {
    button.classList.remove('pressed');
  }
}

function readSteerInput() {
  const keyLeft = keys.has('a') || keys.has('arrowleft');
  const keyRight = keys.has('d') || keys.has('arrowright');
  const keyboard = (keyRight ? 1 : 0) - (keyLeft ? 1 : 0);
  if (steeringMode === 'keyboard') return keyboard;
  const touch = Math.abs(padSteer) > 0.01 ? padSteer : dragSteer;
  if (steeringMode === 'swipe') {
    return Math.abs(touch) > 0.01 ? touch : gyroSteer;
  }
  if (keyboard !== 0) return keyboard;
  if (Math.abs(touch) > 0.01) return touch;
  return gyroSteer;
}

function tryShift(direction) {
  if (inputBlocked()) return;
  if (physics.transmission !== 'manual') {
    ui.showNotice('Switch Transmission to Manual (in Settings) to shift gears', 1.6);
    return;
  }
  const result = direction === 'up' ? physics.shiftUp() : physics.shiftDown();
  if (result.ok) return;
  const messages = {
    shifting: 'Gearbox busy',
    max: 'Top gear reached',
    min: 'Already in neutral',
    overrev: 'Too fast to downshift',
    'stop-for-neutral': 'Slow down to select neutral',
  };
  ui.showNotice(messages[result.reason] || 'Shift rejected', 1.1);
}

async function enableGyro(enabled) {
  if (!enabled) {
    gyroEnabled = false;
    gyroSteer = 0;
    gyroNeutral = null;
    window.removeEventListener('deviceorientation', onDeviceOrientation);
    ui.setGyro(false);
    return;
  }
  try {
    if (
      typeof window.DeviceOrientationEvent !== 'undefined'
      && typeof window.DeviceOrientationEvent.requestPermission === 'function'
    ) {
      const permission = await window.DeviceOrientationEvent.requestPermission();
      if (permission !== 'granted') {
        ui.setGyro(false);
        ui.showNotice('Tilt steering permission was denied', 1.8);
        return;
      }
    }
    if (typeof window.DeviceOrientationEvent === 'undefined') {
      ui.setGyro(false);
      ui.showNotice('Gyroscope is not available on this device', 1.8);
      return;
    }
  } catch {
    ui.setGyro(false);
    ui.showNotice('Gyroscope is not available on this device', 1.8);
    return;
  }
  gyroEnabled = true;
  gyroNeutral = null;
  gyroSteer = 0;
  gyroEvents = 0;
  window.addEventListener('deviceorientation', onDeviceOrientation);
  ui.setGyro(true);
  ui.showNotice('Tilt steering on — hold the device as you like to ride', 2.2);
}

function onDeviceOrientation(event) {
  if (!gyroEnabled || typeof event.gamma !== 'number' || !Number.isFinite(event.gamma)) return;
  gyroEvents++;
  if (gyroNeutral === null) gyroNeutral = event.gamma;
  const raw = (event.gamma - gyroNeutral) / 20;
  const magnitude = Math.max(0, Math.abs(raw) - 0.06) / 0.94;
  gyroSteer = Math.sign(raw) * Math.min(1, magnitude);
  if (Math.abs(gyroSteer) < 0.001) gyroSteer = 0;
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------

let ui;
ui = new SettingsUI({
  onQuality: (key) => {
    saveSettings({ quality: key });
    applyGraphics(key, { fromUser: true });
  },
  onShadow: (key) => {
    shadowMode = key;
    saveSettings({ shadowMode: key });
    ui.setShadow(key);
    applyShadowSettings();
    ui.showNotice(`Shadows: ${key === 'auto' ? 'preset' : key}`);
  },
  onSimTime: (enabled) => {
    dayNight.setSimulated(enabled);
    saveSettings({ simTime: enabled });
    ui.setTime(dayNight.hour);
    ui.showNotice(enabled ? 'Simulated day enabled' : 'Using your device time');
  },
  onTime: (hour) => {
    dayNight.setSimulated(true);
    ui.setSimTime(true);
    dayNight.simHours = hour;
    dayNight.update(0);
    saveSettings({ simTime: true, simHour: hour });
  },
  onCamera: (mode) => {
    const next = motorcycle.setCameraMode(mode);
    saveSettings({ cameraMode: next });
    ui.setCamera(next);
  },
  onResetCamera: () => {
    motorcycle.resetOrbit();
    ui.showNotice('Camera reset', 1.1);
  },
  onGlassMode: (mode) => {
    uiGlass = mode;
    saveSettings({ uiGlass: mode });
    ui.setGlassMode(mode);
    liquidRefresh = 0;
    refreshLiquid(true);
  },
  onVolume: (value) => {
    saveSettings({ volume: value });
    audio.setVolume(value);
  },
  onTrafficDensity: (value) => {
    trafficDensity = value;
    saveSettings({ trafficDensity: value });
    traffic.setTrafficDensity(value);
  },
  onVegetationDensity: (value) => {
    vegetationDensity = value;
    saveSettings({ vegetationDensity: value });
    environment.setVegetationDensity(value);
  },
  onSteering: (mode) => {
    steeringMode = ['both', 'keyboard', 'swipe'].includes(mode) ? mode : 'both';
    saveSettings({ steeringMode });
    if (steeringMode === 'keyboard') { dragPointer = null; dragSteer = 0; padSteer = 0; ui.resetPad?.(); }
    ui.showNotice(
      steeringMode === 'keyboard' ? 'Steering: keyboard only'
        : steeringMode === 'swipe' ? 'Steering: touch / tilt only'
          : 'Steering: keyboard + touch', 1.4
    );
  },
  onTransmission: (mode) => {
    transmissionMode = physics.setTransmission(mode);
    saveSettings({ transmissionMode });
    ui.setTransmission(transmissionMode);
    document.body.classList.toggle('manual-transmission', transmissionMode === 'manual');
    syncDashboard();
    ui.showNotice(
      transmissionMode === 'manual'
        ? 'Manual gearbox: E shift up · Q shift down'
        : 'Automatic gearbox', 1.8
    );
  },
  onThrottleMode: (mode) => {
    throttleMode = mode === 'manual' ? 'manual' : 'auto';
    saveSettings({ throttleMode });
    ui.setThrottleMode(throttleMode);
    syncDashboard();
    ui.showNotice(
      throttleMode === 'manual'
        ? 'Manual throttle: hold W / GAS to accelerate'
        : 'Auto-cruise on: hold W / GAS for full throttle', 1.8
    );
  },
  onGaugeSpeed: (value) => {
    gaugeMaxSpeed = [240, 280, 320, 360].includes(Number(value)) ? Number(value) : 280;
    saveSettings({ gaugeMaxSpeed });
    ui.setGaugeSpeed(gaugeMaxSpeed);
    syncDashboard();
    ui.showNotice(`Speedometer range: 0–${gaugeMaxSpeed} km/h`, 1.4);
  },
  onCollisionMode: (mode) => {
    collisionMode = COLLISION_PROFILES[mode] ? mode : 'standard';
    saveSettings({ collisionMode });
    ui.setCollisionMode(collisionMode);
    ui.showNotice(`Collision strictness: ${COLLISION_PROFILES[collisionMode].label}`, 1.4);
  },
  onSelectBike: (bikeId) => {
    selectedBike = bikeId;
    saveSettings({ selectedBike: bikeId });
    physics.setBike(bikeId);
    motorcycle.setBike(bikeId);
    syncPlayerCollider();
    audio.setBike(bikeId);
    ui.setSelectedBike(bikeId);
    syncDashboard();
    refreshMenuStats();
    ui.showNotice(`Selected: ${getMotorcycleSpec(bikeId).name}`, 1.5);
  },
  onRiderChange: (cfg) => {
    motorcycle.setRiderCustomization(cfg);
    saveSettings(cfg);
  },
  onRepairMirrors: () => {
    motorcycle.repairMirrors();
    ui.setMirrorStatus(motorcycle.mirrorsBroken);
    ui.showNotice('Mirrors repaired', 1.4);
  },
  onGyro: (enabled) => { enableGyro(enabled); },
  onResetOdometer: () => {
    odometer.resetSession();
    odometer.flush();
    syncDashboard();
    ui.showNotice('Trip odometer reset', 1.4);
  },
  onPauseToggle: () => {
    if (paused) resumeGame();
    else setPaused(true);
  },
  onResume: () => resumeGame(),
  onRestart: () => {
    restartGame();
  },
  onStartRide: () => {
    if (inMenu && hasActiveRide) resumeGame();
    else restartGame();
  },
  onCrashContinue: () => respawnAfterCrash(),
  onMainMenu: () => {
    if (!inMenu) hasActiveRide = true;
    ui.closeSettings();
    ui.closeGarage();
    setPaused(true, true);
    refreshMenuStats();
  },
  onSettingsOpenChange: () => {
    clearInputs();
    audio.setPaused(paused || crashed || ui.settingsOpen || ui.garageOpen);
    document.body.classList.toggle('in-settings', ui.settingsOpen);
    if (ui.garageOpen || ui.settingsOpen) refreshMenuStats();
    if (ui.garageOpen) showcaseSnap = true;
    if (!ui.garageOpen && !ui.settingsOpen && !paused && !crashed) motorcycle.cameraSnap = true;
  },
  onRefreshStats: () => refreshMenuStats(),
  onExit: () => {
    if (desktopBridge?.quit) desktopBridge.quit();
    else ui.showNotice('Exit is available in the Windows desktop app', 2.2);
  },
  onDisplay: ({ mode, resolution: res }) => {
    applyDisplay(mode, res);
  },
  onPadSteer: (value) => { padSteer = value; },
  onHoldButton: (name, pressed) => {
    if (name === 'gas') touchGas = pressed;
    else if (name === 'brake') touchBrake = pressed;
    else if (name === 'boost') touchBoost = pressed;
  },
  onShiftButton: (action) => tryShift(action === 'up' ? 'up' : 'down'),
  onTouchActivity: () => enableTouchMode(),
});

// Shadow options override the active preset's cascade setup:
//  - off:    no directional shadow maps (contact decals only)
//  - low:    single 1024 map, compact coverage (near play space only)
//  - medium: single 1024 map, wider coverage
//  - high:   two-split cascade (near + far)
//  - auto:   follows the graphics preset (cascade split on High/Ultra)
function applyShadowSettings() {
  let enabled = preset.shadows;
  let size = preset.shadowMapSize;
  let cascades = preset.shadowCascades;
  let drawDistance = preset.drawDistance;
  if (shadowMode === 'off') {
    enabled = false;
  } else if (shadowMode === 'low') {
    enabled = true;
    size = 1024;
    cascades = 1;
    drawDistance = Math.min(drawDistance, 160);
  } else if (shadowMode === 'medium') {
    enabled = true;
    size = 1024;
    cascades = 1;
    drawDistance = Math.min(drawDistance, 240);
  } else if (shadowMode === 'high') {
    enabled = true;
    size = Math.max(2048, preset.shadowMapSize);
    cascades = 2;
  }
  size = Math.min(size, renderer.capabilities.maxTextureSize);

  renderer.shadowMap.enabled = enabled;
  renderer.shadowMap.needsUpdate = true;
  dayNight.configureShadows({ enabled, size, cascades, drawDistance });
}

function applyGraphics(key, { fromUser = false, force = false } = {}) {
  if (!QUALITY_PRESETS[key] || (!force && key === qualityKey)) return;
  qualityKey = key;
  preset = QUALITY_PRESETS[key];

  if (fromUser) {
    adaptiveEnabled = false;
    ui.showNotice(`Graphics set to ${preset.label}`);
  }
  ui.setQuality(key);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, preset.pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = preset.shadows;

  // Antialiasing is fixed when the WebGL context is created, so recreate it
  // only when that particular setting changes.
  if (renderer.getContext().getContextAttributes().antialias !== preset.antialias) {
    const old = renderer;
    renderer = makeRenderer(preset.antialias);
    old.dispose();
    old.domElement.remove();
    appElement.appendChild(renderer.domElement);
    buildEnvironment();
    postfx.setRenderer(renderer);
  }

  scene.fog.density = preset.fogDensity;
  camera.far = Math.max(720, preset.drawDistance + 240);
  camera.updateProjectionMatrix();

  dayNight.configureShadows({ drawDistance: preset.drawDistance });
  environment.setQuality(preset);
  environment.setVegetationDensity(vegetationDensity);
  traffic.setPreset(preset);
  traffic.setTrafficDensity(trafficDensity);
  birds.setCount(preset.birdCount);
  applyShadowSettings();
  updateEnvironmentIntensity();
  applyAdvancedPreset(preset);
  if (postfx.active) {
    postfx.setPreset(preset);
    postfx.setSize(window.innerWidth, window.innerHeight);
  }
  document.body.classList.toggle('no-postfx', !postfx.active);
}

// Initial state (applyGraphics skips an unchanged key unless forced).
if (savedSettings.simTime) {
  dayNight.setSimulated(true);
  dayNight.simHours = savedSettings.simHour ?? 9.5;
  dayNight.update(0);
}
applyGraphics(qualityKey, { force: true });
ui.setShadow(shadowMode);
ui.setCamera(motorcycle.mode);
ui.setGlassMode(uiGlass);
ui.setSelectedBike(selectedBike);
ui.setRiderConfig(motorcycle.riderConfig);
ui.setMirrorStatus(motorcycle.mirrorsBroken);
ui.setHearts(hearts);
ui.setSimTime(dayNight.simulated);
ui.setTime(dayNight.hour);
ui.setVolume(audio.volume);
ui.setTrafficDensity(trafficDensity);
ui.setVegetationDensity(vegetationDensity);
ui.setSteering(steeringMode);
ui.setTransmission(transmissionMode);
document.body.classList.toggle('manual-transmission', transmissionMode === 'manual');
ui.setThrottleMode(throttleMode);
ui.setGaugeSpeed(gaugeMaxSpeed);
ui.setCollisionMode(collisionMode);
ui.setGyro(false);
ui.setDisplay(displayMode, resolution);
ui.showPause(false);
ui.showMenu(false);
ui.showCrash(false);
ui.showPostFx(postfx.info());
document.body.classList.toggle('no-postfx', !postfx.active);

// ---------------------------------------------------------------------------
// Showcase camera (main menu + garage), menu lifecycle, display options
// ---------------------------------------------------------------------------

let showcaseTime = 0;
let showcaseSnap = true;
// Start on a front three-quarter view so the headlight, forks and rider face
// the player; the slow turntable then orbits around the machine.
let showcaseYaw = Math.PI - 0.68;
let showcasePitch = 0.18;
let showcaseDistance = 4.65;
let showcaseIdleTimer = 1;
let showcaseDrag = null;
const showcaseIdleState = { lean: 0, steer: 0, frontAngle: 0, acceleration: 0 };
const showcaseTarget = new THREE.Vector3();

function showcaseActiveNow() {
  return (inMenu || ui.garageOpen) && !crashed;
}

// Fraction of the viewport width the bike should sit to the right of centre so
// it lands in the gap between the hero card and the info card / open drawer.
function showcaseScreenShift() {
  const width = window.innerWidth;
  if (width <= 860) return 0;
  const hero = document.querySelector('.menu-hero');
  if (!hero) return 0;
  let rightPanel = null;
  if (ui.garageOpen) rightPanel = document.getElementById('garage-panel');
  else if (ui.settingsOpen) rightPanel = document.getElementById('settings-panel');
  else if (inMenu) rightPanel = document.querySelector('.menu-info');
  if (!rightPanel || rightPanel.hidden) return 0;
  const h = hero.getBoundingClientRect();
  const p = rightPanel.getBoundingClientRect();
  if (p.left <= h.right + 40) return 0;
  const gapCenter = (h.right + p.left) / 2;
  return clamp((gapCenter - width / 2) / width, -0.1, 0.16);
}

function updateShowcaseCamera(delta) {
  const inGarage = ui.garageOpen;
  if (!showcaseDrag) {
    showcaseIdleTimer += delta;
    const autoSpeed = inGarage ? 0.06 : 0.085;
    showcaseYaw += delta * autoSpeed * Math.min(1, showcaseIdleTimer * 0.7);
  }
  showcaseDistance = damp(showcaseDistance, inGarage ? 3.85 : 4.4, 2.6, delta);
  showcasePitch = damp(showcasePitch, inGarage ? 0.14 : 0.18, 2.6, delta);
  // The bike is parked in its lane, not at world x = 0, so orbit around its
  // actual position.
  const bx = motorcycle.group.position.x;
  const horiz = Math.cos(showcasePitch) * showcaseDistance;
  showcaseTarget.set(
    bx + Math.sin(showcaseYaw) * horiz,
    0.68 + Math.sin(showcasePitch) * showcaseDistance,
    Math.cos(showcaseYaw) * horiz
  );
  const k = showcaseSnap ? 1 : 1 - Math.exp(-4.2 * delta);
  showcaseSnap = false;
  camera.position.lerp(showcaseTarget, k);
  const targetFov = inGarage ? 40 : 42;
  if (Math.abs(camera.fov - targetFov) > 0.01) {
    camera.fov = damp(camera.fov, targetFov, 3, delta);
    camera.updateProjectionMatrix();
  }
  // Slide the whole rig sideways so the bike sits in the open gap between the
  // UI cards instead of hiding behind them.
  const shift = showcaseScreenShift();
  const worldWidth = 2 * showcaseDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect;
  const shiftWorld = shift * worldWidth;
  const ox = -Math.cos(showcaseYaw) * shiftWorld;
  const oz = Math.sin(showcaseYaw) * shiftWorld;
  camera.position.x += ox;
  camera.position.z += oz;
  camera.lookAt(bx + 0.1 + ox, 0.84, -0.12 + oz);
}

let liquidRects = [];
let liquidRefresh = 0;
function refreshLiquid(force = false) {
  if (uiGlass !== 'liquid' || !postfx.active) {
    if (liquidRects.length) liquidRects = [];
    return;
  }
  const now = performance.now();
  if (!force && now - liquidRefresh < 140) return;
  liquidRefresh = now;
  liquidRects = collectLiquidRects(document);
}

function refreshMenuStats() {
  if (typeof ui === 'undefined' || !ui.updateMenuStats) return;
  const spec = getMotorcycleSpec(selectedBike) || getMotorcycleSpec('ninja-h2r');
  ui.updateMenuStats({
    best: score.best,
    lifetimeKm: odometer.lifetimeKm,
    sessionKm: odometer.sessionKm,
    bike: spec,
    bikeName: spec.name,
    bikeCount: MOTORCYCLE_LIST.length,
    qualityLabel: `${preset.label} · ${averageFps} FPS`,
  });
}

async function applyDisplay(mode, res, { notify = true } = {}) {
  displayMode = ['windowed', 'borderless', 'fullscreen'].includes(mode) ? mode : 'windowed';
  resolution = /^\d{3,5}x\d{3,5}$/.test(res || '') ? res : resolution;
  saveSettings({ displayMode, resolution });
  ui.setDisplay(displayMode, resolution);
  try {
    if (desktopBridge?.setDisplay) {
      await desktopBridge.setDisplay({ mode: displayMode, resolution });
    } else if (displayMode === 'windowed') {
      if (document.fullscreenElement) await document.exitFullscreen?.();
    } else if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen?.();
    }
  } catch {
    if (notify) ui.showNotice('The browser blocked that display change', 1.8);
    return;
  }
  if (notify) {
    const label = displayMode === 'windowed' ? 'Windowed'
      : displayMode === 'borderless' ? 'Borderless fullscreen' : 'Fullscreen';
    ui.showNotice(`${label} · ${resolution.replace('x', ' × ')}`, 1.6);
  }
}

// ---------------------------------------------------------------------------
// Pause, reset and ride lifecycle
// ---------------------------------------------------------------------------

function flushProgress() {
  odometer.flush();
  score.flush();
}

function setPaused(value, menu = false) {
  paused = value;
  inMenu = menu && value;
  ui.showPause(paused && !inMenu);
  ui.showMenu(inMenu);
  audio.setPaused(paused || crashed || ui.settingsOpen || ui.garageOpen);
  document.body.classList.toggle('menu-mode', inMenu);
  document.body.classList.toggle('paused-mode', paused && !inMenu);
  if (inMenu) {
    showcaseSnap = true;
    refreshMenuStats();
    ui.setMenuResumeVisible(hasActiveRide, hasActiveRide ? 'Resume Ride' : 'Start Ride');
  }
  if (paused) {
    clearInputs();
    flushProgress();
  }
}

function resumeGame() {
  const fromShowcase = inMenu || ui.garageOpen || document.body.classList.contains('menu-mode');
  setPaused(false);
  ui.closeSettings();
  ui.closeGarage();
  document.body.classList.remove('menu-mode', 'paused-mode', 'in-garage');
  if (fromShowcase) {
    motorcycle.cameraSnap = true;
    camera.fov = 58;
    camera.updateProjectionMatrix();
  }
  liquidRefresh = 0;
}

function restartGame() {
  hasActiveRide = true;
  resetGame();
  resumeGame();
  ui.showNotice('New ride started', 1.4);
}

function triggerCrash() {
  crashed = true;
  hasActiveRide = false;
  clearInputs();
  flushProgress();
  audio.setPaused(true);
  ui.showCrash(true, {
    score: score.score,
    distanceKm: odometer.sessionKm,
    overtakes: score.overtakes,
    nearMisses: score.nearMisses,
  });
}

function respawnAfterCrash() {
  crashed = false;
  hasActiveRide = true;
  hearts = MAX_HEARTS;
  ui.setHearts(hearts);
  ui.showCrash(false);
  motorcycle.repairMirrors();
  ui.setMirrorStatus(motorcycle.mirrorsBroken);

  collisionCooldown = 2.0;
  controlTimer = 0;
  controlTotal = 0;
  clearPlayerImpact();
  physics.speed = 0;
  physics.lateralVelocity = 0;
  physics.x = 0;
  physics.refreshRpm();

  // Ensure no vehicles overlap the player on respawn
  for (let i = traffic.active.length - 1; i >= 0; i--) {
    const v = traffic.active[i];
    if (Math.abs(v.z) < 22) {
      v.active = false;
      v.contact = false;
      v.group.visible = false;
      traffic.active.splice(i, 1);
    }
  }
  for (const obs of obstacles.obstacles) {
    if (Math.abs(obs.z) < 16) obs.z -= 28;
    obs.contact = false;
  }

  audio.setPaused(paused || ui.settingsOpen || ui.garageOpen);
  syncDashboard();
  ui.showNotice('Respawned safely', 1.5);
}

function resetGame() {
  crashed = false;
  hearts = MAX_HEARTS;
  ui.setHearts(hearts);
  ui.showCrash(false);
  motorcycle.repairMirrors();
  ui.setMirrorStatus(motorcycle.mirrorsBroken);

  collisionCooldown = 0;
  controlTimer = 0;
  controlTotal = 0;
  lastCollision = null;
  clearPlayerImpact();
  manualIndicator = 0;
  motorcycle.setIndicator(0);
  elapsed = 0;
  fpsFrames = 0;
  fpsSeconds = 0;
  averageFps = 60;
  adaptiveSeconds = 0;
  adaptiveCooldown = 8;

  physics.reset();
  physics.setTransmission(transmissionMode);
  odometer.startRide();
  score.reset();
  odometer._lastSavedMeters = odometer.lifetimeMeters;
  odometer._saveTimer = 0;

  environment.reset();
  obstacles.reset();
  tireMarks.reset();
  traffic.reset();
  birds.reset();
  if (dayNight.simulated) {
    dayNight.simHours = savedSettings.simHour ?? 9.5;
  }
  dayNight.update(0);
  ui.setTime(dayNight.hour);
  updateEnvironmentIntensity();
  renderer.toneMappingExposure = dayNight.exposure;
  environment.setNightFactor(dayNight.night);
  traffic.setNightFactor(dayNight.night);
  motorcycle.setNightFactor(dayNight.night);

  clearInputs();
  ui.clearFeed();
  motorcycle.setSteer(0);
  motorcycle.update(0, 0, physics.x, { lean: 0, steer: 0, frontAngle: 0, acceleration: 0 });
  updateBikeContact(physics.x, 0);
  motorcycle.cameraSnap = true;
  motorcycle.updateCamera(physics.x, 0.016, { lean: 0, steer: 0, shake: 0, shakePhase: 0 });
  syncDashboard();
}

// ---------------------------------------------------------------------------
// Keyboard, pointer/touch and window events
// ---------------------------------------------------------------------------

function onKeyDown(event) {
  audio.unlock();
  const key = event.key.toLowerCase();

  if (key === 'escape') {
    if (ui.garageOpen) ui.closeGarage();
    else if (ui.settingsOpen) ui.closeSettings();
    else if (inMenu) { /* stay in the main menu */ }
    else if (crashed) return;
    else if (paused) resumeGame();
    else setPaused(true);
    event.preventDefault();
    return;
  }

  if (inputBlocked()) return;
  const target = event.target;
  if (
    target && target.tagName
    && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
  ) {
    return;
  }

  if (DRIVE_KEYS.has(key)) {
    keys.add(key);
    event.preventDefault();
    return;
  }
  if (event.repeat) return;
  if (key === 'c') {
    const next = motorcycle.toggleCamera();
    saveSettings({ cameraMode: next });
    ui.setCamera(next);
    event.preventDefault();
  } else if (key === 'r') {
    motorcycle.resetOrbit();
    event.preventDefault();
  } else if (key === 'g') {
    ui.toggleGarage();
    event.preventDefault();
  } else if (key === 'z') {
    manualIndicator = manualIndicator === -1 ? 0 : -1;
    event.preventDefault();
  } else if (key === 'x') {
    manualIndicator = manualIndicator === 1 ? 0 : 1;
    event.preventDefault();
  } else if (key === 'e') {
    tryShift('up');
    event.preventDefault();
  } else if (key === 'q') {
    tryShift('down');
    event.preventDefault();
  }
}

function onKeyUp(event) {
  keys.delete(event.key.toLowerCase());
}

function onAppPointerDown(event) {
  audio.unlock();
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (showcaseActiveNow()) {
    showcaseDrag = { id: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    showcaseIdleTimer = 0;
    try { appElement.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
    return;
  }
  if (inputBlocked()) return;
  if (event.pointerType === 'touch') enableTouchMode();

  if (motorcycle.mode === 'orbit') {
    orbitPointer = { id: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    try { appElement.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
    return;
  }
  if (steeringMode === 'keyboard') return;
  dragPointer = {
    id: event.pointerId,
    startX: event.clientX,
    range: event.pointerType === 'touch' ? 62 : 130,
  };
  dragSteer = 0;
  try { appElement.setPointerCapture?.(event.pointerId); } catch { /* optional */ }
}

function onAppPointerMove(event) {
  if (showcaseDrag && event.pointerId === showcaseDrag.id) {
    const dx = event.clientX - showcaseDrag.lastX;
    const dy = event.clientY - showcaseDrag.lastY;
    showcaseDrag.lastX = event.clientX;
    showcaseDrag.lastY = event.clientY;
    showcaseYaw -= dx * 0.0062;
    showcasePitch = clamp(showcasePitch + dy * 0.0034, 0.04, 0.62);
    showcaseIdleTimer = 0;
    return;
  }
  if (orbitPointer && event.pointerId === orbitPointer.id) {
    if (inputBlocked()) return;
    motorcycle.orbitBy(event.clientX - orbitPointer.lastX, event.clientY - orbitPointer.lastY);
    orbitPointer.lastX = event.clientX;
    orbitPointer.lastY = event.clientY;
    return;
  }
  if (!dragPointer || event.pointerId !== dragPointer.id) return;
  if (inputBlocked()) return;
  const dx = event.clientX - dragPointer.startX;
  const dead = 3;
  const magnitude = Math.max(0, Math.abs(dx) - dead) / dragPointer.range;
  dragSteer = Math.sign(dx) * Math.min(1, magnitude);
  if (dragSteer === 0) dragSteer = 0;
}

function onAppPointerRelease(event) {
  if (showcaseDrag && event.pointerId === showcaseDrag.id) {
    showcaseDrag = null;
    showcaseIdleTimer = 0;
  }
  if (orbitPointer && event.pointerId === orbitPointer.id) {
    orbitPointer = null;
  }
  if (dragPointer && event.pointerId === dragPointer.id) {
    dragPointer = null;
    dragSteer = 0;
  }
}

function onWindowBlur() {
  clearInputs();
}

window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', onWindowBlur);
appElement.addEventListener('pointerdown', onAppPointerDown);
appElement.addEventListener('pointermove', onAppPointerMove);
appElement.addEventListener('pointerup', onAppPointerRelease);
appElement.addEventListener('pointercancel', onAppPointerRelease);
appElement.addEventListener('lostpointercapture', onAppPointerRelease);

// Show the touch controls automatically on coarse pointers (phones/tablets).
try {
  if (window.matchMedia?.('(pointer: coarse)').matches) enableTouchMode();
} catch { /* matchMedia is optional */ }

// ---------------------------------------------------------------------------
// Simulation step (delta-time driven, no per-frame allocations in hot paths)
// ---------------------------------------------------------------------------

// Resolves a collision with a relative-velocity impulse along the contact
// normal (nx, nz points from the vehicle toward the bike). Masses come from
// the bike + rider and the struck vehicle; closing-only impulses guarantee
// no energy gain, and the equal-and-opposite impulse is forwarded to the NPC.
function resolveCollisionImpulse(hit, profile) {
  const vehicle = hit.vehicle;
  const nx = hit.nx;
  const nz = hit.nz;

  // Player velocity in world XZ (forward is -Z).
  const vpx = physics.lateralVelocity;
  const vpz = -physics.speed;

  // Vehicle velocity in world XZ.
  let vvx = 0;
  let vvz = 0;
  const isObstacle = vehicle.source === 'obstacle';
  if (!isObstacle) {
    const yaw = vehicle.group ? vehicle.group.rotation.y : 0;
    const fwd = vehicle.currentSpeed || 0;
    if (vehicle.source === 'highway' && vehicle.junctionRuntime == null) {
      vvz = -fwd;
      vvx = 0;
    } else {
      // Junction / cross traffic travels along its own heading (-Z rotated).
      vvx = -Math.sin(yaw) * fwd;
      vvz = -Math.cos(yaw) * fwd;
    }
  }

  // Relative velocity of bike with respect to vehicle.
  const rvx = vpx - vvx;
  const rvz = vpz - vvz;
  const vn = rvx * nx + rvz * nz;          // < 0 means closing
  const closing = Math.max(0, -vn);
  const relSpeed = Math.hypot(rvx, rvz);

  const otherMass = isObstacle ? 900 : (vehicle.mass || 1450);
  const invBike = 1 / BIKE_MASS;
  const invOther = 1 / otherMass;

  // Normal impulse (closing only). A minimum glancing share keeps low-angle
  // side swipes physical without ever creating energy.
  const effectiveClosing = Math.max(closing, Math.min(relSpeed * 0.32, 9));
  const jn = effectiveClosing > 0.05
    ? ((1 + IMPACT_RESTITUTION) * effectiveClosing) / (invBike + invOther)
    : 0;

  // Tangential friction impulse along the contact plane, opposing sliding.
  const tx = -nz;
  const tz = nx;
  const vt = rvx * tx + rvz * tz;
  const jt = -clamp(vt, -effectiveClosing, effectiveClosing) * IMPACT_TANGENT_FRICTION / (invBike + invOther);

  const ix = jn * nx + jt * tx;           // impulse on bike
  const iz = jn * nz + jt * tz;

  // Bike velocity change.
  const dvx = ix * invBike;
  const dvz = iz * invBike;
  // Forward speed change: speed is along -Z, so +dvz reduces forward speed.
  const preSpeed = physics.speed;
  let postSpeed = preSpeed - dvz;
  // Structural / scraping loss from the collision profile, scaled by how
  // much of the impact was absorbed. Never adds energy.
  const retention = clamp(profile.speedRetention, 0.2, 0.95);
  postSpeed *= retention;
  postSpeed = clamp(postSpeed, 0, preSpeed + Math.max(0, -dvz) + 1.5);
  physics.speed = postSpeed;
  physics.lateralVelocity = clamp(physics.lateralVelocity + dvx, -14, 14);

  // Equal-and-opposite impulse on the NPC (world XZ velocity change).
  let npcImpact = null;
  if (!isObstacle && vehicle.group) {
    npcImpact = traffic.applyImpact(vehicle, -ix * invOther, -iz * invOther, clamp(effectiveClosing / 12, 0.3, 2.2));
  }

  // Independent bike/rider/camera response magnitudes from the impulse.
  const impulseSpeed = Math.hypot(dvx, dvz);
  const sideSign = Math.sign(dvx) || 0;
  playerImpact.active = true;
  playerImpact.t = 0;
  playerImpact.duration = 0.9 + clamp(impulseSpeed * 0.02, 0, 0.35);
  playerImpact.roll = clamp(dvx * 0.03, -0.3, 0.3);
  playerImpact.pitch = clamp(-dvz * 0.012, -0.16, 0.16);
  playerImpact.bounce = clamp(0.022 + Math.abs(dvz) * 0.004 + Math.abs(dvx) * 0.003, 0.02, 0.095);
  playerImpact.riderRoll = clamp(dvx * 0.055, -0.42, 0.42);
  playerImpact.cameraRoll = clamp(dvx * 0.008, -0.09, 0.09);
  updatePlayerImpact(0);

  // Independent rider jolt (separate from the chassis roll/pitch/bounce).
  const impactStrength = clamp(0.45 + impulseSpeed / 14, 0.45, 1.8);
  motorcycle.applyImpact(impactStrength, sideSign, nz);

  return {
    closing: +closing.toFixed(2),
    relativeSpeed: +relSpeed.toFixed(2),
    impulseSpeed: +impulseSpeed.toFixed(2),
    bikeDvX: +dvx.toFixed(2),
    bikeDvZ: +dvz.toFixed(2),
    npcDvX: +(-ix * invOther).toFixed(2),
    npcDvZ: +(-iz * invOther).toFixed(2),
    preSpeed: +preSpeed.toFixed(2),
    postSpeed: +postSpeed.toFixed(2),
    otherMass,
    npcImpacted: !!npcImpact,
  };
}

function applyCollision(hit) {
  const profile = COLLISION_PROFILES[collisionMode] || COLLISION_PROFILES.standard;
  const vehicle = hit.vehicle;

  // Relative-velocity / direction / mass-dependent impulse. This replaces the
  // old flat speed cut and also drives the NPC, rider and camera responses.
  const impulse = resolveCollisionImpulse(hit, profile);

  // Push the bike out of the vehicle along the minimum translation axis so
  // it can never remain embedded inside another car.
  const side = physics.x >= vehicle.x ? 1 : -1;
  const nx = hit.nx;
  const lateral = Math.abs(nx) > 0.15
    ? nx * Math.min(1.1, hit.depth + 0.08)
    : side * Math.min(0.4, 0.14 + hit.depth * 0.4);
  physics.x = clamp(physics.x + lateral, -BIKE.boundary, BIKE.boundary);

  // Longitudinal anti-clipping. Highway vehicles only exist in the relative
  // frame (vehicle z += (playerSpeed - vehicleSpeed) * dt): slowing to below
  // the struck vehicle's forward speed lets it pull ahead and out of overlap.
  const isHighway = vehicle.source === 'highway' && vehicle.junctionRuntime == null;
  if (isHighway) {
    const fwd = vehicle.currentSpeed;
    if (Math.abs(hit.nz) >= Math.abs(hit.nx) * 0.8) {
      if (hit.nz > 0) physics.speed = Math.min(physics.speed, Math.max(0, fwd * 0.92));
      else physics.speed = Math.max(physics.speed, Math.min(fwd * 0.88, physics.speed + 8));
    }
  } else if (vehicle.pathDef) {
    // Junction traffic moves along its own heading; extract its speed along
    // the highway forward (-Z) axis so side/rear hits resolve cleanly.
    const yaw = vehicle.group.rotation.y;
    const fwd = vehicle.currentSpeed * Math.cos(yaw);
    if (Math.abs(hit.nz) >= Math.abs(hit.nx) * 0.8) {
      if (hit.nz > 0) physics.speed = Math.min(physics.speed, fwd > 0.5 ? fwd * 0.92 : 0);
      else physics.speed = Math.max(physics.speed, Math.max(0, fwd) * 0.88);
    }
  } else if (vehicle.source === 'obstacle') {
    if (Math.abs(hit.nz) >= Math.abs(hit.nx) * 0.8 && hit.nz > 0) {
      physics.speed = Math.min(physics.speed, 0);
    }
  }
  physics.refreshRpm();

  // Break left/right mirror on meaningful side contact
  if (Math.abs(nx) > 0.25) {
    const mirrorSide = nx > 0 ? 'left' : 'right';
    if (motorcycle.breakMirror(mirrorSide)) {
      ui.setMirrorStatus(motorcycle.mirrorsBroken);
      ui.showNotice(`${mirrorSide === 'left' ? 'Left' : 'Right'} mirror broken!`, 1.4);
    }
  }

  // Three-heart damage system
  hearts = Math.max(0, hearts - 1);
  ui.setHearts(hearts);

  collisionCooldown = profile.invulnerability;
  controlTotal = Math.max(0.01, profile.controlLoss);
  controlTimer = controlTotal;
  const deducted = score.registerCollision(profile.penalty, {
    resetStreak: profile.scoreStreakReset,
  });
  vehicle.lastCollisionTime = elapsed;
  lastCollision = {
    time: elapsed,
    type: vehicle.type,
    source: isHighway ? 'highway' : vehicle.source || 'junction',
    deducted,
    penalty: profile.penalty,
    heartsRemaining: hearts,
    impulse,
  };
  ui.flashCollision();
  audio.thud(0.9);
  if (hearts <= 0) {
    triggerCrash();
  } else {
    ui.showNotice(`Collision! −${deducted} pts · ${hearts} ♥ left`, 1.5);
  }
}

// While the boxes still overlap after an impact, ease the bike sideways out of
// the vehicle so it can never visibly clip through a car, bus or truck.
function resolveOverlap(hit, delta) {
  const vehicle = hit.vehicle;
  const yaw = vehicle.group.rotation.y;
  const cos = Math.abs(Math.cos(yaw));
  const sin = Math.abs(Math.sin(yaw));
  // Horizontal extent of the vehicle's oriented box.
  const extentX = vehicle.halfWidth * cos + vehicle.halfLength * sin;
  const required = extentX + (traffic.playerHalfWidth ?? BIKE.bikeHalfWidth) + 0.05;
  const dx = physics.x - vehicle.x;
  const direction = Math.abs(dx) > 0.02
    ? Math.sign(dx)
    : (hit.nx !== 0 ? Math.sign(hit.nx) : 1);
  const overlapX = required - Math.abs(dx);
  if (overlapX > 0) {
    const target = clamp(vehicle.x + direction * required, -BIKE.boundary, BIKE.boundary);
    const step = Math.min(Math.abs(target - physics.x), (8.5 + Math.abs(physics.lateralVelocity) * 0.4) * delta);
    physics.x = clamp(physics.x + Math.sign(target - physics.x) * step, -BIKE.boundary, BIKE.boundary);
    // Cancel lateral speed pointing back into the vehicle.
    if (physics.lateralVelocity * direction < 0) physics.lateralVelocity *= 0.85;
  }
}

function nearestJunctionIndicator() {
  let best = null;
  const list = junctionTraffic.junctions;
  for (let i = 0; i < list.length; i++) {
    const junction = list[i];
    const z = junction.group.position.z;
    if (z > -4) continue;
    const range = junction.signalized ? 170 : 85;
    if (-z > range) continue;
    if (!best || z > best.z) best = { junction, z };
  }
  if (!best) return null;
  const junction = best.junction;
  indicatorState.active = true;
  if (!junction.signalized) {
    indicatorState.state = 'unsignalized';
    indicatorState.label = 'T-JUNCTION · GIVE WAY';
    return indicatorState;
  }
  const state = junction.signalState;
  const seconds = Math.max(1, Math.ceil(state.remaining));
  indicatorState.state = state.main;
  indicatorState.label = `SIGNAL · ${state.main.toUpperCase()} · ${seconds}s`;
  return indicatorState;
}

function syncDashboard() {
  const b = physics.bike;
  dashState.speedKmh = physics.speedKmh;
  dashState.rpm = physics.rpm;
  dashState.gear = physics.gear;
  dashState.transmission = physics.transmission;
  dashState.throttle = physics.throttle;
  dashState.brake = physics.brake;
  dashState.limiter = physics.limiter;
  dashState.boostCharge = physics.boostCharge;
  dashState.boostActive = physics.boostActive;
  dashState.indicatorDir = motorcycle.indicatorDir;
  dashState.indicatorBlink = Math.floor(elapsed * 4) % 2 === 0;
  dashState.bikeName = physics.spec.name.replace('Royal Enfield ', 'RE ').replace('Kawasaki ', '');
  dashState.dashStyle = physics.spec.dashStyle;
  dashState.redlineRpm = b.redlineRpm;
  dashState.upshiftRpm = b.upshiftRpm;
  dashState.gaugeMaxRpm = b.gaugeMaxRpm;
  dashState.score = score.score;
  dashState.best = score.best;
  dashState.tripKm = odometer.sessionKm;
  dashState.lifetimeKm = odometer.lifetimeKm;
  dashState.overtakes = score.overtakes;
  dashState.nearMisses = score.nearMisses;
  dashState.junction = nearestJunctionIndicator();
  ui.updateDashboard(dashState);
}

function stepSimulation(delta) {
  if (!(delta > 0)) return;
  elapsed += delta;

  dayNight.update(delta);
  updateEnvironmentIntensity();
  renderer.toneMappingExposure = dayNight.exposure;
  const night = dayNight.night;
  environment.setNightFactor(night);
  traffic.setNightFactor(night);
  motorcycle.setNightFactor(night);

  if (collisionCooldown > 0) collisionCooldown = Math.max(0, collisionCooldown - delta);
  if (controlTimer > 0) controlTimer = Math.max(0, controlTimer - delta);
  const loss = controlTimer > 0 ? clamp(controlTimer / controlTotal, 0, 1) : 0;

  // --- Rider inputs
  const steerInput = readSteerInput();
  const keyThrottle = keys.has('w') || keys.has('arrowup');
  const keyBrake = keys.has('s') || keys.has('arrowdown') || keys.has(' ');
  const keyBoost = keys.has('shift');
  const throttleHeld = keyThrottle || touchGas;
  const brakeHeld = keyBrake || touchBrake;
  const boostHeld = keyBoost || touchBoost;
  const brake = brakeHeld ? 1 : 0;
  let throttle;
  if (throttleMode === 'manual') {
    throttle = throttleHeld && !brakeHeld ? 1 : 0;
  } else if (brakeHeld) {
    throttle = 0;
  } else if (throttleHeld) {
    throttle = 1;
  } else if (physics.transmission === 'manual' && physics.gear === 0) {
    throttle = 0; // in manual neutral the engine only revs on request
  } else {
    throttle = clamp((physics.bike.cruiseSpeed - physics.speed) / 8, 0.12, 0.85);
  }
  if (loss > 0) throttle *= 1 - 0.55 * loss;

  const prevPlayerX = physics.x;
  physicsInput.steer = steerInput;
  physicsInput.throttle = throttle;
  physicsInput.brake = brake;
  physicsInput.boost = boostHeld;
  physicsInput.control = 1 - 0.72 * loss;
  physics.update(delta, physicsInput);

  // Player turn indicator: manual toggle or auto-signal on strong steering
  const indDir = manualIndicator !== 0
    ? manualIndicator
    : (Math.abs(steerInput) > 0.45 ? Math.sign(steerInput) : 0);
  motorcycle.setIndicator(indDir);

  // --- Odometer and score accrue from actual simulated movement only.
  if (physics.speed > 0) odometer.addDistance(physics.speed * delta);
  odometer.update(delta);
  score.update(delta, physics.speed);

  // --- World motion
  const speed = physics.speed;
  environment.update(delta, speed);
  obstacles.update(delta, speed);
  tireMarks.update(delta, speed, physics.x, physics, loss);
  birds.update(delta, speed, elapsed);
  junctionTraffic.update(delta, speed);
  traffic.update(delta, speed, physics.x);

  // --- Collisions (traffic + emergency-lane obstacles)
  // Both swept 2D-OBB checks run every frame so continuous contact state stays
  // current; the freshest, deepest hit wins if two overlaps coincide.
  const trafficHit = traffic.checkCollision(physics.x, prevPlayerX);
  const obstacleHit = obstacles.checkCollision(physics.x, prevPlayerX);
  let hit = null;
  if (trafficHit && obstacleHit) {
    if (trafficHit.fresh !== obstacleHit.fresh) hit = trafficHit.fresh ? trafficHit : obstacleHit;
    else hit = trafficHit.depth >= obstacleHit.depth ? trafficHit : obstacleHit;
  } else {
    hit = trafficHit || obstacleHit;
  }
  if (hit) {
    const vehicle = hit.vehicle;
    const sinceSame = vehicle.lastCollisionTime != null ? elapsed - vehicle.lastCollisionTime : Infinity;
    const recentSameVehicle = sinceSame >= 0 && sinceSame < 2.5;
    if (hit.fresh && collisionCooldown <= 0 && !recentSameVehicle) applyCollision(hit);
    else resolveOverlap(hit, delta);
  }

  // --- Overtakes and strict near misses use real bike-to-vehicle clearance.
  score.trackPasses(
    traffic.active,
    physics.x,
    physics.speed,
    null,
    (vehicle, points, clearance) => {
      ui.pushFeed({
        kind: 'near-miss',
        title: 'NEAR MISS',
        points,
        detail: `${Math.max(0, clearance).toFixed(2)} m gap`,
      });
      audio.whoosh(0.9, clamp((vehicle.x - physics.x) / 6, -1, 1));
    },
    collisionCooldown
  );
  score.drainEvents();

  // --- Visual feedback and engine audio
  updatePlayerImpact(delta);
  visualState.lean = physics.lean;
  visualState.steer = physics.steering;
  visualState.frontAngle = physics.frontAngle;
  visualState.acceleration = physics.acceleration;
  motorcycle.update(delta, physics.speed, physics.x, visualState);
  updateBikeContact(physics.x, physics.lean);
  cameraState.lean = physics.lean;
  cameraState.steer = physics.steering;
  cameraState.shake = loss;
  cameraState.shakePhase = elapsed;
  motorcycle.updateCamera(physics.x, delta, cameraState);
  audioState.rpm = physics.rpm;
  audioState.throttle = physics.throttle;
  audioState.gear = physics.gear;
  audioState.limiter = physics.limiter;
  audioState.boost = physics.boostActive;
  audioState.speedFactor = physics.speedFactor;
  audioState.speed = physics.speed;
  audioState.speedKmh = physics.speedKmh;
  audioState.acceleration = physics.acceleration;
  audioState.playerX = physics.x;
  audio.update(audioState);

  syncDashboard();
}

// Deterministic fixed-step advance used by automated checks.
function simulate(seconds, dt = 1 / 60) {
  if (disposed || paused || inMenu || crashed || ui.settingsOpen || ui.garageOpen) return 0;
  let remaining = Math.max(0, Number(seconds) || 0);
  let steps = 0;
  const maxSteps = 400000;
  while (remaining > 1e-6 && steps < maxSteps) {
    const step = Math.min(dt, remaining);
    stepSimulation(step);
    remaining -= step;
    steps++;
  }
  return steps;
}

// ---------------------------------------------------------------------------
// Animation loop
// ---------------------------------------------------------------------------

const timer = new THREE.Timer();
timer.connect(document);

let loadingFrames = 0;
let loadingHidden = false;

function animate() {
  if (disposed) return;
  animationFrame = requestAnimationFrame(animate);
  timer.update();
  const rawDelta = Math.min(timer.getDelta(), 0.05);
  const frozen = paused || crashed || ui.settingsOpen || ui.garageOpen;
  const delta = frozen ? 0 : rawDelta;
  const showcase = showcaseActiveNow();

  if (!frozen) {
    stepSimulation(delta);

    // FPS readout and gentle automatic quality adjustment.
    fpsFrames++;
    fpsSeconds += delta;
    if (fpsSeconds >= 0.5) {
      averageFps = Math.round(fpsFrames / fpsSeconds);
      ui.updateStats(averageFps, dayNight.hour, preset.label);
      fpsFrames = 0;
      fpsSeconds = 0;
    }

    if (adaptiveEnabled) {
      adaptiveSeconds += delta;
      adaptiveCooldown = Math.max(0, adaptiveCooldown - delta);
      if (adaptiveSeconds >= 4 && adaptiveCooldown === 0) {
        adaptiveSeconds = 0;
        const index = QUALITY_ORDER.indexOf(qualityKey);
        if (averageFps < 45 && index > 0) {
          adaptiveCooldown = 12;
          applyGraphics(QUALITY_ORDER[index - 1]);
          ui.showNotice(`Auto quality: ${preset.label}`);
        } else if (averageFps > 58 && index < QUALITY_ORDER.indexOf(detectQuality())) {
          adaptiveCooldown = 12;
          applyGraphics(QUALITY_ORDER[index + 1]);
          ui.showNotice(`Auto quality: ${preset.label}`);
        }
      }
    }
  }

  // Showcase mode (main menu / garage): orbit camera around the parked bike
  // while the rest of the simulation stays frozen.
  if (showcase) {
    showcaseTime += rawDelta;
    showcaseIdleState.steer = Math.sin(showcaseTime * 0.48) * 0.07;
    showcaseIdleState.frontAngle = -showcaseIdleState.steer * 0.2;
    motorcycle.update(rawDelta, 0, physics.x, showcaseIdleState);
    updateBikeContact(physics.x, 0);
    updateShowcaseCamera(rawDelta);
  }

  // Render live rear-view mirrors before the main scene pass.
  if (!frozen) motorcycle.renderMirrors(renderer);

  // Feed DOM surface rects to the Liquid Glass shader and render the frame.
  refreshLiquid(false);
  postfx.setLiquidState(uiGlass === 'liquid', liquidRects, dayNight.night);
  const hazeSpeed = (frozen || showcase)
    ? 0
    : clamp((physics.speed - 6) / 38, 0, 1) * (1 - dayNight.night * 0.85);
  updateAdvancedAtmosphere(hazeSpeed);
  if (!postfx.render(rawDelta)) renderer.render(scene, camera);

  if (!loadingHidden) {
    loadingFrames++;
    if (loadingFrames === 2) {
      loadingHidden = true;
      const screen = document.getElementById('loading-screen');
      if (screen) {
        screen.classList.add('done');
        setTimeout(() => { screen.hidden = true; }, 650);
      }
    }
  }
}

// Boot into the showcase main menu. The rider starts a run from "Start Ride".
resetGame();
hasActiveRide = false;
setPaused(true, true);
if (desktopBridge?.setDisplay) applyDisplay(displayMode, resolution, { notify: false });
animate();

// ---------------------------------------------------------------------------
// Resize handling and teardown
// ---------------------------------------------------------------------------

function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  postfx.setSize(window.innerWidth, window.innerHeight);
  liquidRefresh = 0;
}
window.addEventListener('resize', onResize);

function onVisibilityChange() {
  if (document.hidden) flushProgress();
}

function disposeGame() {
  if (disposed) return;
  disposed = true;
  cancelAnimationFrame(animationFrame);
  flushProgress();
  window.removeEventListener('resize', onResize);
  window.removeEventListener('beforeunload', disposeGame);
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('keyup', onKeyUp);
  window.removeEventListener('blur', onWindowBlur);
  window.removeEventListener('deviceorientation', onDeviceOrientation);
  document.removeEventListener('visibilitychange', onVisibilityChange);
  appElement.removeEventListener('pointerdown', onAppPointerDown);
  appElement.removeEventListener('pointermove', onAppPointerMove);
  appElement.removeEventListener('pointerup', onAppPointerRelease);
  appElement.removeEventListener('pointercancel', onAppPointerRelease);
  appElement.removeEventListener('lostpointercapture', onAppPointerRelease);
  timer.disconnect();
  ui.dispose?.();
  audio.dispose();
  postfx.dispose();
  scene.remove(bikeContact);
  bikeContactGeometry.dispose();
  bikeContactMat.dispose();
  traffic.dispose();
  environment.dispose();
  obstacles.dispose();
  tireMarks.dispose();
  birds.dispose();
  motorcycle.dispose();
  dayNight.dispose();
  score.dispose();
  if (environmentTarget) {
    environmentTarget.dispose();
    environmentTarget = null;
  }
  rawEnvironmentMap.dispose();
  scene.environment = null;
  scene.clear();
  renderer.dispose();
}
window.addEventListener('beforeunload', disposeGame);
document.addEventListener('visibilitychange', onVisibilityChange);

// Debug handle used by the automated browser checks.
window.__highwayRush = {
  scene,
  camera,
  get renderer() { return renderer; },
  environment,
  traffic,
  obstacles,
  tireMarks,
  junctions: junctionTraffic,
  birds,
  dayNight,
  motorcycle,
  audio,
  ui,
  physics,
  score,
  odometer,
  get quality() { return qualityKey; },
  get fps() { return averageFps; },
  get x() { return physics.x; },
  get playerX() { return physics.x; },
  get speed() { return physics.speed; },
  get speedKmh() { return physics.speedKmh; },
  get gear() { return physics.gear; },
  get rpm() { return physics.rpm; },
  get transmission() { return physics.transmission; },
  get scoreValue() { return score.score; },
  get paused() { return paused; },
  get crashed() { return crashed; },
  get hearts() { return hearts; },
  get menu() { return inMenu; },
  get settingsOpen() { return ui.settingsOpen; },
  get garageOpen() { return ui.garageOpen; },
  get frozen() { return paused || crashed || ui.settingsOpen || ui.garageOpen; },
  get selectedBike() { return selectedBike; },
  get mirrorsBroken() { return { ...motorcycle.mirrorsBroken }; },
  get uiGlass() { return uiGlass; },
  get shadowMode() { return shadowMode; },
  get postFxInfo() { return postfx.info(); },
  get advancedInfo() {
    return {
      flakes: advancedUniforms.uFlakeStrength.value,
      leafTranslucency: advancedUniforms.uLeafTranslucency.value,
      pom: advancedUniforms.uPomStrength.value,
      pomSteps: advancedUniforms.uPomSteps.value,
      sunEnergy: +advancedUniforms.uSunEnergy.value.toFixed(3),
      ...postfx.info().advanced,
    };
  },
  get liquidRects() { return liquidRects.length; },
  get showcase() { return showcaseActiveNow(); },
  get showcaseYaw() { return showcaseYaw; },
  get displayMode() { return displayMode; },
  get resolution() { return resolution; },
  get hasActiveRide() { return hasActiveRide; },
  get shadowInfo() { return dayNight.shadowSplitInfo; },
  get cameraFov() { return camera.fov; },
  get postfx() { return postfx; },
  get disposed() { return disposed; },
  get collisionMode() { return collisionMode; },
  get throttleMode() { return throttleMode; },
  get steeringMode() { return steeringMode; },
  get gaugeMaxSpeed() { return gaugeMaxSpeed; },
  get lastCollision() { return lastCollision; },
  get riderPose() { return motorcycle.riderPose; },
  get impact() {
    return {
      active: playerImpact.active,
      t: +playerImpact.t.toFixed(3),
      roll: +playerImpact.roll.toFixed(3),
      pitch: +playerImpact.pitch.toFixed(3),
      bounce: +playerImpact.bounce.toFixed(3),
      riderRoll: +playerImpact.riderRoll.toFixed(3),
      cameraRoll: +playerImpact.cameraRoll.toFixed(3),
    };
  },
  get input() {
    return {
      keys: [...keys],
      dragSteer,
      padSteer,
      touchGas,
      touchBrake,
      gyroEnabled,
      gyroSteer,
      gyroEvents,
    };
  },
  placementReport: () => environment.placement.validateSection('highway'),
  // QA hook: apply a collision with a synthetic contact against a real
  // vehicle object (used to exercise the junction-traffic branch, which is
  // otherwise timing-dependent to stage).
  debugApplyHit: (vehicle, nx = 1, nz = 0, depth = 0.35) => {
    applyCollision({ vehicle, fresh: true, depth, nx, nz });
    return lastCollision;
  },
  reset: restartGame,
  simulate,
  dispose: disposeGame,
};
