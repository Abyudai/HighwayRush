// Automated visual + functional QA harness for Highway Rush.
// Runs the built game in Electron at 1600x900, drives it through the real UI
// and saves screenshots + a JSON report to qa-artifacts/.
//
//   node_modules\.bin\electron.cmd scripts\qa-capture.cjs [menu|gameplay|all]
//
// Uses an isolated temporary profile so it never touches the player's saves.

const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const ROOT = path.join(__dirname, '..');
const OUT = process.env.QA_OUT || path.join(os.tmpdir(), 'opencode', 'highway-rush-qa');
fs.mkdirSync(OUT, { recursive: true });
const profile = path.join(os.tmpdir(), 'highway-rush-qa-profile');
if (!process.env.QA_KEEP_PROFILE) fs.rmSync(profile, { recursive: true, force: true });
app.setPath('userData', profile);
app.commandLine.appendSwitch('ignore-gpu-blocklist');

const scenario = process.argv[2] || 'menu';
const WIDTH = 1600;
const HEIGHT = 900;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const consoleLog = [];
const report = { scenario, startedAt: new Date().toISOString(), steps: [], screenshots: [], console: consoleLog };
let win = null;

function record(name, data) {
  report.steps.push({ name, at: Date.now(), data });
  console.log(`\n=== ${name} ===\n${JSON.stringify(data, null, 1)}`);
}

async function shot(name) {
  try {
    const image = await win.webContents.capturePage();
    const file = path.join(OUT, name);
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(file, image.toPNG());
    const size = image.getSize();
    report.screenshots.push({ name, width: size.width, height: size.height });
    console.log(`[shot] ${name} ${size.width}x${size.height}`);
    return file;
  } catch (error) {
    console.log(`[shot] FAILED ${name}: ${error.message}`);
    return null;
  }
}

async function js(code) {
  try {
    return await win.webContents.executeJavaScript(code, true);
  } catch (error) {
    return { __error: String(error && error.message ? error.message : error) };
  }
}

const click = (selector) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`);

async function waitReady() {
  for (let i = 0; i < 120; i++) {
    const ready = await js(`(() => { const g = window.__highwayRush; const l = document.getElementById('loading-screen'); return !!(g && l && l.hidden); })()`);
    if (ready === true) return true;
    await sleep(250);
  }
  return false;
}

function stateCode() {
  return `(() => {
    const g = window.__highwayRush;
    if (!g) return { ready: false };
    const p = g.postFxInfo;
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), display: cs.display, visibility: cs.visibility, opacity: cs.opacity, bg: cs.backgroundColor, backdrop: cs.backdropFilter }; };
    const canvas = document.querySelector('#app canvas');
    return {
      ready: true,
      paused: g.paused, menu: g.menu, showcase: g.showcase, quality: g.quality, glass: g.uiGlass,
      shadowMode: g.shadowMode, hasActiveRide: g.hasActiveRide,
      info: p, liquidRects: g.liquidRects, shadow: g.shadowInfo,
      bodyClass: document.body.className,
      viewport: [window.innerWidth, window.innerHeight, window.devicePixelRatio],
      canvas: canvas ? [canvas.width, canvas.height] : null,
      speedKmh: Math.round(g.physics.speedKmh ?? g.physics.speed ?? 0),
      score: g.score ? g.score.score : null,
      hero: rect('.menu-hero'), infoCard: rect('.menu-info'), start: rect('#menu-start-button'),
      heroHidden: document.getElementById('menu-overlay').hidden,
      glassVal: document.body.className.match(/ui-\\w+/)?.[0],
      bike: (() => {
        const m = g.motorcycle;
        const out = {};
        const project = (x, y, z) => { const v = m.group.position.clone(); v.set(x, y, z); m.group.localToWorld(v); v.project(g.camera); return [Math.round((v.x * 0.5 + 0.5) * innerWidth), Math.round((-v.y * 0.5 + 0.5) * innerHeight)]; };
        out.origin = project(0, 0.8, 0);
        out.front = project(0, 0.6, -0.9);
        out.rear = project(0, 0.6, 0.9);
        out.top = project(0, 1.7, 0);
        out.cam = g.camera.position.toArray().map((n) => +n.toFixed(2));
        out.fov = g.camera.fov;
        out.aspect = +g.camera.aspect.toFixed(3);
        return out;
      })(),
    };
  })()`;
}

async function state() {
  return js(stateCode());
}

async function setQuality(quality) {
  await click(`[data-quality="${quality}"]`);
  await sleep(2200);
}
async function setTime(hour) {
  await js(`(() => { const s = document.getElementById('time-slider'); s.value = ${hour}; s.dispatchEvent(new Event('input', { bubbles: true })); return s.value; })()`);
  await sleep(900);
}
async function setGlass(mode) {
  await click(`[data-glass="${mode}"]`);
  await sleep(1100);
}

async function runMenuScenario() {
  await sleep(1400);
  await shot('01-menu-liquid-dusk.png');
  record('menu-liquid', await state());

  // Daylight is easier to judge for material and glass quality.
  await js(`(() => { document.getElementById('menu-settings-button')?.click(); return true; })()`);
  await sleep(500);
  await setTime(11.5);
  await click('#close-settings');
  await sleep(500);
  await shot('01b-menu-liquid-day.png');
  record('menu-day', await state());

  await js(`(() => { document.getElementById('menu-settings-button')?.click(); return true; })()`);
  await sleep(500);
  await setGlass('standard');
  await click('#close-settings');
  await sleep(450);
  await shot('02-menu-standard.png');
  record('menu-standard', await js(`(() => { const el = document.querySelector('.menu-hero'); const cs = getComputedStyle(el); return { bg: cs.backgroundColor, bgImage: cs.backgroundImage.slice(0, 60), backdrop: cs.backdropFilter }; })()`));

  await js(`(() => { document.getElementById('menu-settings-button')?.click(); return true; })()`);
  await sleep(500);
  await setGlass('frosted');
  await click('#close-settings');
  await sleep(450);
  await shot('03-menu-frosted.png');
  record('menu-frosted', await js(`(() => { const el = document.querySelector('.menu-hero'); const cs = getComputedStyle(el); return { bg: cs.backgroundColor, bgImage: cs.backgroundImage.slice(0, 60), backdrop: cs.backdropFilter }; })()`));

  await js(`(() => { document.getElementById('menu-settings-button')?.click(); return true; })()`);
  await sleep(500);
  await setGlass('liquid');
  await click('#close-settings');
  await sleep(450);
  await shot('04-menu-liquid-day.png');

  await click('[data-menu-tab="stats"]');
  await sleep(900);
  await shot('05-menu-stats.png');
  record('tab-stats', await js(`(() => ({ tabs: [...document.querySelectorAll('[data-menu-tab]')].map(t => t.dataset.menuTab + ':' + t.classList.contains('active')), panels: [...document.querySelectorAll('[data-menu-panel]')].map(p => p.dataset.menuPanel + ':' + p.hidden) }))()`));
  await click('[data-menu-tab="controls"]');
  await sleep(900);
  await shot('06-menu-controls.png');
  record('tab-controls', await js(`(() => ({ tabs: [...document.querySelectorAll('[data-menu-tab]')].map(t => t.dataset.menuTab + ':' + t.classList.contains('active')), panels: [...document.querySelectorAll('[data-menu-panel]')].map(p => p.dataset.menuPanel + ':' + p.hidden) }))()`));
  await click('[data-menu-tab="overview"]');
  await sleep(500);

  await click('#menu-garage-button');
  await sleep(2200);
  await shot('07-garage.png');
  record('garage', await state());
  const bikes = await js(`(() => { const cards = [...document.querySelectorAll('.bike-card')]; if (cards[2]) cards[2].click(); return cards.map(c => c.dataset.bikeId || c.textContent.trim().slice(0, 30)); })()`);
  await sleep(1300);
  await shot('08-garage-bike2.png');
  record('garage-bike-change', { bikes, name: await js(`document.getElementById('garage-bike-name')?.textContent`), menuName: await js(`document.getElementById('menu-bike-name')?.textContent`) });
  await click('#close-garage');
  await sleep(700);

  await click('#menu-settings-button');
  await sleep(900);
  record('settings-open', await js(`(() => { const p = document.getElementById('settings-panel'); const i = document.querySelector('.menu-info'); return { body: document.body.className, panelHidden: p.hidden, panelOpacity: getComputedStyle(p).opacity, panelTransform: getComputedStyle(p).transform, infoOpacity: getComputedStyle(i).opacity, infoVis: getComputedStyle(i).visibility, activeEl: document.activeElement?.id }; })()`));
  await shot('09-settings.png');
  record('settings', await js(`(() => ({ summary: document.getElementById('postfx-summary')?.textContent, hint: document.getElementById('display-hint')?.textContent, qualityButtons: [...document.querySelectorAll('#quality-buttons button')].map(b => b.dataset.quality + ':' + b.classList.contains('active')), glassButtons: [...document.querySelectorAll('#glass-buttons button')].map(b => b.dataset.glass + ':' + b.classList.contains('active')) }))()`));
  await click('#close-settings');
  await sleep(500);
}

async function runGameplayScenario() {
  // Pick High explicitly through the real settings drawer so the captures are
  // deterministic regardless of the auto-detected default.
  await click('#menu-settings-button');
  await sleep(500);
  await setQuality('high');
  await setTime(10.6);
  await click('#close-settings');
  await sleep(500);
  await shot('09b-menu-day-liquid.png');

  // Uses the in-game settings drawer to pick High (menu is left via Start Ride).
  await click('#menu-start-button');
  await sleep(3200);
  await shot('10-gameplay-high-liquid.png');
  record('gameplay-started', await state());
  record('gameplay-hud', await js(`(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); const cs = getComputedStyle(e); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), opacity: cs.opacity, vis: cs.visibility }; }; return { hud: r('#hud'), actions: r('#hud-actions'), dashboard: r('#dashboard'), speed: document.getElementById('speed-value')?.textContent, gear: document.getElementById('gear-value')?.textContent, score: document.getElementById('score-value')?.textContent, body: document.body.className, menuHidden: document.getElementById('menu-overlay').hidden, loadingHidden: document.getElementById('loading-screen')?.hidden }; })()`));

  // Move the bike a little through real time (auto-cruise) and re-capture.
  await sleep(2500);
  await shot('11-gameplay-high-liquid-later.png');
  record('gameplay-later', await state());

  // Pause overlay.
  await click('#pause-button');
  await sleep(700);
  await shot('12-pause.png');
  record('paused', { paused: await js('window.__highwayRush.paused'), pauseHidden: await js(`document.getElementById('pause-overlay').hidden`) });
  await click('#resume-button');
  await sleep(600);

  // Graphics presets during gameplay.
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    await setQuality(q);
    await shot(`13-gameplay-${q}.png`);
    record(`preset-${q}`, await js(`(() => { const g = window.__highwayRush; return { quality: g.quality, info: g.postFxInfo, shadow: g.shadowInfo, pixelRatio: g.renderer.getPixelRatio(), canvas: [g.renderer.domElement.width, g.renderer.domElement.height], drawCalls: g.renderer.info.render.calls, triangles: g.renderer.info.render.triangles }; })()`));
  }

  // Time of day (still on ultra).
  await setTime(12.5);
  await shot('14-gameplay-noon-ultra.png');
  await setTime(22.5);
  await shot('15-gameplay-night-ultra.png');
  record('time', await js(`(() => { const g = window.__highwayRush; return { hour: g.dayNight.hour, night: g.dayNight.night, exposure: g.renderer.toneMappingExposure, sun: g.dayNight.sunSplitInfo }; })()`));

  // Frame time sample over 3 seconds (real time, unpaused).
  await setQuality('high');
  const perf = await js(`new Promise((resolve) => {
    let frames = 0; const start = performance.now(); let worst = 0; let last = start;
    function tick(now) { frames++; worst = Math.max(worst, now - last); last = now; if (now - start < 3000) requestAnimationFrame(tick); else resolve({ frames, ms: Math.round(now - start), fps: Math.round(frames * 1000 / (now - start)), worstFrameMs: Math.round(worst * 10) / 10 }); }
    requestAnimationFrame(tick);
  })`);
  record('perf-high', perf);
  await shot('16-gameplay-high-after.png');
}

async function runPerfScenario() {
  record('perf-default', await js(`(() => { const g = window.__highwayRush; return { quality: g.quality, glass: g.uiGlass, info: g.postFxInfo }; })()`));
  await click('#menu-start-button');
  await sleep(1800);
  const measure = `new Promise((resolve) => {
    let frames = 0; const start = performance.now(); let worst = 0; let last = start;
    function tick(now) { frames++; worst = Math.max(worst, now - last); last = now; if (now - start < 3000) requestAnimationFrame(tick); else resolve({ frames, ms: Math.round(now - start), fps: Math.round(frames * 1000 / (now - start)), worstFrameMs: Math.round(worst * 10) / 10 }); }
    requestAnimationFrame(tick);
  })`;
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    await js(`(() => { document.getElementById('settings-button')?.click(); return true; })()`);
    await sleep(350);
    await click(`[data-quality="${q}"]`);
    await sleep(1500);
    await click('#close-settings');
    await sleep(450);
    const perf = await js(measure);
    record(`perf-${q}`, perf);
    await shot(`perf-${q}.png`);
  }
}

// ---------------------------------------------------------------------------
// Advanced overhaul QA: distance-only score, stop/start foot IK, crash impulse
// response for every vehicle type, advanced-effect preset scaling, and
// high-speed road streaming.
// ---------------------------------------------------------------------------

function highwayCrashCode(type, variant = 'rear') {
  return `(() => {
    const g = window.__highwayRush;
    g.reset();
    const lx = 1.75, lane = 2;
    const v = g.traffic.pool.find((p) => !p.active);
    g.traffic.configureVehicle(v, ${JSON.stringify(type)});
    v.source = 'highway'; v.junctionRuntime = null; v.ownership = 'highway';
    v.lane = lane; v.targetLane = lane; v.homeLane = lane;
    v.laneChanging = false; v.laneChange = null; v.laneChangeCooldown = 8; v.blockedTime = 0; v.hornCooldown = 0;
    const side = ${JSON.stringify(variant)} === 'side';
    v.x = side ? lx - 0.98 : lx; v.prevX = v.x;
    v.z = side ? -2.4 : -10; v.prevZ = v.z;
    v.cruiseSpeed = side ? 26 : 16; v.currentSpeed = v.cruiseSpeed;
    v.collided = false; v.contact = false; v.hadCollision = false; v.passAwarded = false; v.minClearance = Infinity;
    v.active = true; v.group.visible = true; v.group.position.set(v.x, 0, v.z); v.group.rotation.set(0, 0, 0);
    g.traffic.active.length = 0; g.traffic.active.push(v);
    g.traffic.spawnTimer = 999;
    g.physics.x = lx; g.physics.lateralVelocity = 0; g.physics.speed = side ? 30 : 32; g.physics.refreshRpm();
    const t0 = g.scoreValue;
    g.simulate(side ? 0.5 : 1.2, 1 / 60);
    const hit = g.lastCollision;
    return {
      type: ${JSON.stringify(type)}, variant: ${JSON.stringify(variant)},
      npcMass: v.mass,
      impulse: hit ? hit.impulse : null,
      npcSpeedAfter: +v.currentSpeed.toFixed(2),
      npcImpact: v.impact ? { duration: +v.impact.duration.toFixed(2), bounce: +v.impact.bounce.toFixed(3), pitch: +v.impact.pitch.toFixed(3), yaw: +v.impact.yaw.toFixed(3), roll: +v.impact.roll.toFixed(3), strength: +v.impact.strength.toFixed(2) } : null,
      npcBody: v.body ? { y: +v.body.position.y.toFixed(4), rx: +v.body.rotation.x.toFixed(4), rz: +v.body.rotation.z.toFixed(4) } : null,
      npcDamage: +(v.damage || 0).toFixed(2),
      npcLaneChangeCooldown: +(v.laneChangeCooldown || 0).toFixed(2),
      bikeSpeedAfter: +g.speed.toFixed(2),
      bikeXAfter: +g.x.toFixed(2),
      bikeLateralVel: +g.physics.lateralVelocity.toFixed(2),
      playerImpact: g.impact,
      riderJolt: { t: +g.motorcycle._riderJolt.t.toFixed(2), amount: +g.motorcycle._riderJolt.amount.toFixed(2), side: g.motorcycle._riderJolt.side, dirZ: g.motorcycle._riderJolt.dirZ },
      hearts: g.hearts,
      scoreDelta: +(g.scoreValue - t0).toFixed(1),
      notice: document.getElementById('notice')?.textContent || '',
    };
  })()`;
}

async function runAdvancedScenario() {
  // Daylight + High preset through the real settings drawer.
  await click('#menu-settings-button');
  await sleep(500);
  await setQuality('high');
  await setTime(10.6);
  await click('#close-settings');
  await sleep(700);
  await shot('adv-01-menu-idle-feet.png');
  record('menu-idle-pose', await js(`(() => { const g = window.__highwayRush; return { pose: g.riderPose, speed: g.speed, advanced: g.advancedInfo }; })()`));

  // --- A. Score unit checks on the pure score model.
  record('score-unit', await js(`(() => {
    const g = window.__highwayRush;
    const S = g.score.constructor;
    const mk = () => { const s = new S(); s.best = 0; s.reset(); return s; };
    const a = mk(); a.update(5, 0);
    const b = mk(); for (let i = 0; i < 60; i++) b.update(1 / 60, 10);
    const c = mk(); c.update(1, -8);
    const d = mk(); d.update(1, 10);
    const e = mk(); e.update(2, 30);
    const f = mk(); for (let i = 0; i < 20; i++) f.update(0.1, 30);
    return {
      stationary5s: a.score, reverse: c.score,
      sixtyFineSteps: +b.score.toFixed(6), oneBigStep: +d.score.toFixed(6),
      distanceFine: +b.distanceMeters.toFixed(4), distanceBig: +d.distanceMeters.toFixed(4),
      highSpeedOneStep: +e.score.toFixed(6), highSpeed20Steps: +f.score.toFixed(6),
    };
  })()`));

  // --- B. Feet to the road at a complete stop, zero score while stationary.
  await click('#menu-start-button');
  await sleep(1600);
  record('score-stationary-brake', await js(`(() => {
    const g = window.__highwayRush;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's' }));
    g.simulate(8, 1 / 60);
    const s0 = g.scoreValue, d0 = g.score.distanceMeters;
    const poseStopped = g.riderPose;
    g.simulate(5, 1 / 60);
    return {
      speedStopped: +g.speed.toFixed(4), speedAfter5s: +g.speed.toFixed(4),
      scoreBefore: +s0.toFixed(3), scoreAfter: +g.scoreValue.toFixed(3),
      deltaScore: +(g.scoreValue - s0).toFixed(4),
      deltaDistance: +(g.score.distanceMeters - d0).toFixed(4),
      poseStopped,
      advanced: g.advancedInfo,
    };
  })()`));
  await sleep(300);
  await shot('adv-02-stopped-feet-on-road.png');

  // --- C. Accelerate away: feet lift back to pegs, score accrues with distance.
  record('score-accelerate-feet-pegs', await js(`(() => {
    const g = window.__highwayRush;
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 's' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
    const s0 = g.scoreValue, d0 = g.score.distanceMeters;
    const samples = [];
    for (const t of [0.25, 0.5, 0.9, 1.4]) {
      g.simulate(t === 0.25 ? 0.25 : (t === 0.5 ? 0.25 : (t === 0.9 ? 0.4 : 0.5)), 1 / 60);
      const p = g.riderPose;
      samples.push({ t, speed: +g.speed.toFixed(2), stopBlend: p.stopBlend, soleY: p.legs.map((l) => l.soleY) });
    }
    g.simulate(2.0, 1 / 60);
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
    const pose = g.riderPose;
    return {
      samples,
      finalSpeed: +g.speed.toFixed(2),
      deltaDistance: +(g.score.distanceMeters - d0).toFixed(2),
      deltaScore: +(g.scoreValue - s0).toFixed(2),
      finalPose: pose,
      feetOnPegs: pose.legs.every((l) => l.soleY > 0.2),
    };
  })()`));
  await sleep(250);
  await shot('adv-03-riding-feet-on-pegs.png');

  // --- D. Pause freezes score in real time.
  await click('#pause-button');
  await sleep(500);
  const pauseA = await js('window.__highwayRush.scoreValue');
  await sleep(1800);
  const pauseB = await js('window.__highwayRush.scoreValue');
  record('pause-freezes-score', { before: pauseA, after: pauseB, paused: await js('window.__highwayRush.paused'), frozen: await js('window.__highwayRush.frozen') });
  await click('#resume-button');
  await sleep(500);

  // --- E. Feet contact across every bike (zero-delta snap while parked).
  record('all-bikes-stop-pose', await js(`(() => {
    const g = window.__highwayRush;
    const original = g.motorcycle.bikeId;
    const ids = [...document.querySelectorAll('.bike-card')].map((c) => c.dataset.bikeId).filter(Boolean);
    const out = {};
    for (const id of ids) {
      g.motorcycle.setBike(id);
      g.motorcycle.update(0, 0, g.x);
      const p = g.riderPose;
      out[id] = { stopBlend: p.stopBlend, soles: p.legs.map((l) => l.soleY), ankles: p.legs.map((l) => l.ankle), knees: p.legs.map((l) => l.knee) };
    }
    g.motorcycle.setBike(original);
    g.motorcycle.update(0, 0, g.x);
    return out;
  })()`));

  // --- F. Crash impulse response per vehicle type (rear-end) and side swipe.
  for (const type of ['car', 'suv', 'bus', 'truck', 'moto']) {
    record(`crash-rear-${type}`, await js(highwayCrashCode(type, 'rear')));
  }
  record('crash-side-car', await js(highwayCrashCode('car', 'side')));
  record('crash-side-bus', await js(highwayCrashCode('bus', 'side')));

  // Obstacle (static hazard in the emergency lane).
  record('crash-obstacle', await js(`(() => {
    const g = window.__highwayRush;
    g.reset();
    g.traffic.active.length = 0; g.traffic.spawnTimer = 999;
    const obs = g.obstacles.obstacles[0];
    obs.z = -12; obs.prevZ = -12; obs.contact = false; obs.lastCollisionTime = null; obs.group.position.z = obs.z;
    g.physics.x = obs.x; g.physics.lateralVelocity = 0; g.physics.speed = 28; g.physics.refreshRpm();
    g.simulate(0.9, 1 / 60);
    const hit = g.lastCollision;
    return {
      kind: obs.kind, obstacleX: +obs.x.toFixed(2),
      hit: hit ? { type: hit.type, source: hit.source, impulse: hit.impulse } : null,
      bikeSpeedAfter: +g.speed.toFixed(2), bikeLateralVel: +g.physics.lateralVelocity.toFixed(2),
      playerImpact: g.impact, riderJolt: { t: +g.motorcycle._riderJolt.t.toFixed(2), amount: +g.motorcycle._riderJolt.amount.toFixed(2) }, hearts: g.hearts,
    };
  })()`));

  // Junction / cross traffic (real junction vehicle, synthetic contact).
  record('crash-junction', await js(`(() => {
    const g = window.__highwayRush;
    g.reset();
    g.traffic.active.length = 0; g.traffic.spawnTimer = 999;
    const j = g.junctions.junctions[0];
    let v = null;
    for (let i = 0; i < 6 && !v; i++) v = g.junctions.spawnVehicle(j) || v;
    if (!v) return { error: 'no junction vehicle available' };
    v.group.rotation.y = Math.PI / 2; v.headingYaw = Math.PI / 2; v.currentSpeed = 9;
    v.x = 0; v.z = 0; v.prevX = 0; v.prevZ = 0;
    g.physics.x = 1.75; g.physics.lateralVelocity = 0; g.physics.speed = 24; g.physics.refreshRpm();
    const before = { speed: +g.speed.toFixed(2), npcSpeed: +v.currentSpeed.toFixed(2), npcMass: v.mass, type: v.type, source: v.source };
    const hit = g.debugApplyHit(v, 0.92, -0.39, 0.5);
    return {
      before,
      hit: hit ? { type: hit.type, source: hit.source, impulse: hit.impulse } : null,
      bikeSpeedAfter: +g.speed.toFixed(2), bikeLateralVel: +g.physics.lateralVelocity.toFixed(2),
      npcSpeedAfter: +v.currentSpeed.toFixed(2),
      npcImpact: v.impact ? { bounce: +v.impact.bounce.toFixed(3), yaw: +v.impact.yaw.toFixed(3), roll: +v.impact.roll.toFixed(3), strength: +v.impact.strength.toFixed(2) } : null,
      npcDamage: +(v.damage || 0).toFixed(2),
      playerImpact: g.impact, riderJolt: { t: +g.motorcycle._riderJolt.t.toFixed(2), amount: +g.motorcycle._riderJolt.amount.toFixed(2) },
    };
  })()`));

  // --- G. Advanced effects scale with each preset (real settings UI).
  await js('window.__highwayRush.reset()');
  await sleep(1500);
  for (const q of ['low', 'medium', 'high', 'ultra']) {
    await js(`(() => { document.getElementById('settings-button')?.click(); return true; })()`);
    await sleep(350);
    await click(`[data-quality="${q}"]`);
    await sleep(1200);
    await click('#close-settings');
    await sleep(700);
    record(`advanced-${q}`, await js(`(() => { const g = window.__highwayRush; return { quality: g.quality, advanced: g.advancedInfo, postfx: g.postFxInfo, pixelRatio: g.renderer.getPixelRatio() }; })()`));
    if (q === 'ultra') await shot('adv-04-gameplay-ultra-day.png');
  }

  // --- H. Golden-hour atmosphere: sun low ahead, god rays / leaf translucency.
  await setTime(17.2);
  await sleep(900);
  await js(`(() => { const g = window.__highwayRush; g.physics.speed = 42; g.simulate(1.5, 1 / 60); return true; })()`);
  await sleep(350);
  await shot('adv-05-golden-hour-ultra.png');
  record('golden-hour', await js(`(() => { const g = window.__highwayRush; const d = g.dayNight; return { hour: +d.hour.toFixed(2), sunDir: d.sunDir.toArray().map((n) => +n.toFixed(3)), night: +d.night.toFixed(3), advanced: g.advancedInfo }; })()`));

  // --- I. High-speed road streaming: 70 m/s for 30 s (~2.1 km, 3.5 segments).
  await setTime(10.6);
  await sleep(600);
  record('streaming', await js(`(() => {
    const g = window.__highwayRush;
    g.reset();
    g.traffic.spawnTimer = 999;
    const env = g.environment;
    const before = { offsetY: +env.asphaltMap.offset.y.toFixed(3), segment: 600 };
    g.physics.speed = 70; g.physics.refreshRpm();
    let minRoad = Infinity, maxJump = 0;
    for (let i = 0; i < 30; i++) {
      g.simulate(1, 1 / 60);
      g.physics.speed = Math.max(g.physics.speed, 68);
      // Continuity: count road-side scroller items present in the visible range.
      for (const s of env.scrollers) {
        let inView = 0;
        for (const item of s.items) if (item.z <= 4 && item.z >= -360) inView++;
        if (s.items.length > 200) minRoad = Math.min(minRoad, inView);
      }
    }
    const after = { offsetY: +env.asphaltMap.offset.y.toFixed(3), speed: +g.speed.toFixed(2), score: +g.scoreValue.toFixed(1), distance: +g.score.distanceMeters.toFixed(1) };
    const scrollerReport = env.scrollers.slice(0, 12).map((s) => {
      let inView = 0, inDraw = 0, minZ = Infinity, maxZ = -Infinity;
      for (const item of s.items) { if (item.z <= 4 && item.z >= -360) inView++; if (item.z <= 4 && item.z >= -285) inDraw++; minZ = Math.min(minZ, item.z); maxZ = Math.max(maxZ, item.z); }
      return { total: s.items.length, inView360: inView, inDraw285: inDraw, minZ: +minZ.toFixed(1), maxZ: +maxZ.toFixed(1) };
    });
    return { before, after, scrollerReport, drawDistance: g.quality, drawCalls: g.renderer.info.render.calls, triangles: g.renderer.info.render.triangles, geometries: g.renderer.info.memory.geometries, textures: g.renderer.info.memory.textures };
  })()`));
  await sleep(300);
  await shot('adv-06-streaming-2100m.png');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    win = new BrowserWindow({
      width: WIDTH,
      height: HEIGHT,
      useContentSize: true,
      show: true,
      backgroundColor: '#05070b',
      autoHideMenuBar: true,
      webPreferences: { backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('console-message', (event) => {
      consoleLog.push({ level: String(event.level), message: String(event.message).slice(0, 600) });
    });
    win.webContents.on('render-process-gone', (_e, details) => console.log('[renderer-gone]', JSON.stringify(details)));
    process.on('unhandledRejection', (err) => console.log('[unhandledRejection]', err));

    try {
      await win.loadFile(path.join(ROOT, 'dist', 'index.html'));
      const ready = await waitReady();
      record('boot', { ready, gpu: await js(`(() => { const g = window.__highwayRush; if (!g) return null; const gl = g.renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); return { renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown', vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : 'unknown', version: gl.getParameter(gl.VERSION) }; })()`) });
      if (ready) {
        if (scenario === 'probe') {
          await sleep(1800);
          await shot('probe.png');
          record('probe', await state());
          record('probe-shift', await js(`(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), hidden: e.hidden, vis: getComputedStyle(e).visibility, opacity: getComputedStyle(e).opacity, transform: getComputedStyle(e).transform }; }; return { hero: r('.menu-hero'), info: r('.menu-info'), settings: r('#settings-panel'), garage: r('#garage-panel'), body: document.body.className, width: innerWidth, scrollX: window.scrollX }; })()`));
          record('probe-bike', await js(`(() => { const g = window.__highwayRush; const m = g.motorcycle; const c = g.camera; const proj = (v) => { const p = v.clone().project(c); return [Math.round((p.x * 0.5 + 0.5) * innerWidth), Math.round((-p.y * 0.5 + 0.5) * innerHeight), +p.z.toFixed(3)]; }; const gw = m.group.getWorldPosition(m.group.position.clone()); const dir = c.getWorldDirection(c.position.clone()); return { groupWorld: gw.toArray().map((n) => +n.toFixed(2)), groupPos: m.group.position.toArray().map((n) => +n.toFixed(2)), groupRot: [m.group.rotation.x, m.group.rotation.y, m.group.rotation.z].map((n) => +n.toFixed(2)), cam: c.position.toArray().map((n) => +n.toFixed(2)), camDir: dir.toArray().map((n) => +n.toFixed(3)), camQuat: c.quaternion.toArray().map((n) => +n.toFixed(3)), originProj: proj(gw.clone().setY(0.8)), wheels: m.wheels.map((w) => { const p = w.mesh.getWorldPosition(w.mesh.position.clone()); return { world: p.toArray().map((n) => +n.toFixed(2)), screen: proj(p) }; }), dims: m.dimensions, rootChildren: m.chassisGroup.children.length }; })()`));
        }
        if (scenario === 'menu' || scenario === 'all') await runMenuScenario();
        if (scenario === 'perf') await runPerfScenario();
        if (scenario === 'advanced') await runAdvancedScenario();
        if (scenario === 'gameplay' || scenario === 'all') {
          if (scenario === 'all') await sleep(400);
          await runGameplayScenario();
        }
      }
    } catch (error) {
      console.log('[harness-error]', error && error.stack ? error.stack : error);
      report.harnessError = String(error && error.stack ? error.stack : error);
    } finally {
      try {
        fs.mkdirSync(OUT, { recursive: true });
        fs.writeFileSync(path.join(OUT, `report-${scenario}.json`), JSON.stringify(report, null, 1));
      } catch (writeError) {
        console.log('[report-write-failed]', writeError && writeError.message);
      }
      const errors = consoleLog.filter((entry) => entry.level === 'error');
      console.log(`\n[console] ${consoleLog.length} messages, ${errors.length} errors`);
      for (const entry of errors.slice(0, 12)) console.log(`  [error] ${entry.message}`);
      for (const entry of consoleLog.filter((e) => e.level === 'warning').slice(0, 8)) console.log(`  [warn] ${entry.message}`);
      app.quit();
    }
  });

  app.on('window-all-closed', () => app.quit());
}
