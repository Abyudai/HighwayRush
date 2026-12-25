import { MOTORCYCLE_LIST } from './bikes.js';

// DOM bridge for the HUD, racing dashboard, settings drawer, garage and menus.
// All game logic stays in main.js / the simulation modules; this class only
// translates DOM events into callbacks and reflects state back into the UI.
// Per-frame HUD writes are cached so unchanged values never touch the DOM.
const SVG_NS = 'http://www.w3.org/2000/svg';
const GAUGE = { cx: 100, cy: 100, radius: 72, start: 225, sweep: 270 };

const formatTime = (hours) => {
  const h = Math.floor(hours) % 24;
  const m = Math.floor((hours % 1) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

const formatInt = (value) => Math.max(0, Math.floor(value)).toLocaleString('en-US');

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';

function gaugePoint(fraction, radius = GAUGE.radius) {
  const angle = ((GAUGE.start - fraction * GAUGE.sweep) * Math.PI) / 180;
  return {
    x: GAUGE.cx + Math.cos(angle) * radius,
    y: GAUGE.cy - Math.sin(angle) * radius,
  };
}

function arcSegment(from, to) {
  const a = gaugePoint(from);
  const b = gaugePoint(to);
  const large = Math.abs(to - from) * GAUGE.sweep > 180 ? 1 : 0;
  return `M ${a.x.toFixed(2)} ${a.y.toFixed(2)} A ${GAUGE.radius} ${GAUGE.radius} 0 ${large} 1 ${b.x.toFixed(2)} ${b.y.toFixed(2)}`;
}

function fullArcPath() {
  // Two 135 degree pieces always stay below the 180 degree single-arc limit.
  return `${arcSegment(0, 0.5)} ${arcSegment(0.5, 1)}`;
}

function valueArcPath(fraction) {
  if (fraction <= 0.004) return '';
  if (fraction <= 0.5) return arcSegment(0, fraction);
  return `${arcSegment(0, 0.5)} ${arcSegment(0.5, fraction)}`;
}

export class SettingsUI {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.settingsOpen = false;
    this.gaugeMaxSpeed = 280;
    this._padPointer = null;
    this.padSteer = 0;
    this._feedTimers = new Set();

    this.panel = document.getElementById('settings-panel');
    this.garagePanel = document.getElementById('garage-panel');
    this.garageOpen = false;
    this._returnFocusEl = null;
    this.pauseOverlay = document.getElementById('pause-overlay');
    this.menuOverlay = document.getElementById('menu-overlay');
    this.crashOverlay = document.getElementById('crash-overlay');
    this.pauseButton = document.getElementById('pause-button');
    this.settingsButton = document.getElementById('settings-button');
    this.garageButton = document.getElementById('garage-button');
    this.resetCameraButton = document.getElementById('reset-camera-button');
    this.menuResumeButton = document.getElementById('menu-resume-button');

    this.qualityButtons = [...document.querySelectorAll('[data-quality]')];
    this.shadowButtons = [...document.querySelectorAll('[data-shadow]')];
    this.cameraButtons = [...document.querySelectorAll('[data-camera]')];
    this.glassButtons = [...document.querySelectorAll('[data-glass]')];

    this.wireSegments(this.qualityButtons, 'quality', (value) => callbacks.onQuality(value));
    this.wireSegments(this.shadowButtons, 'shadow', (value) => callbacks.onShadow(value));
    this.wireSegments(this.cameraButtons, 'camera', (value) => callbacks.onCamera(value));
    this.wireSegments(this.glassButtons, 'glass', (value) => callbacks.onGlassMode?.(value));

    this.simTime = document.getElementById('sim-time');
    this.timeSlider = document.getElementById('time-slider');
    this.timeValue = document.getElementById('time-value');
    this.volumeSlider = document.getElementById('volume-slider');
    this.volumeValue = document.getElementById('volume-value');
    this.trafficSlider = document.getElementById('traffic-slider');
    this.trafficValue = document.getElementById('traffic-value');
    this.vegetationSlider = document.getElementById('vegetation-slider');
    this.vegetationValue = document.getElementById('vegetation-value');
    this.steeringMode = document.getElementById('steering-mode');
    this.transmissionMode = document.getElementById('transmission-mode');
    this.throttleMode = document.getElementById('throttle-mode');
    this.gaugeSpeed = document.getElementById('gauge-speed');
    this.collisionMode = document.getElementById('collision-mode');
    this.gyroToggle = document.getElementById('gyro-toggle');

    this.simTime.addEventListener('change', () => callbacks.onSimTime(this.simTime.checked));
    this.timeSlider.addEventListener('input', () => {
      const hour = Number(this.timeSlider.value);
      this.timeValue.textContent = formatTime(hour);
      callbacks.onTime(hour);
    });
    this.volumeSlider.addEventListener('input', () => {
      const percent = Number(this.volumeSlider.value);
      this.volumeValue.textContent = `${percent}%`;
      callbacks.onVolume(percent / 100);
    });
    this.trafficSlider.addEventListener('input', () => {
      const percent = Number(this.trafficSlider.value);
      this.trafficValue.textContent = `${percent}%`;
      callbacks.onTrafficDensity(percent / 100);
    });
    this.vegetationSlider.addEventListener('input', () => {
      const percent = Number(this.vegetationSlider.value);
      this.vegetationValue.textContent = `${percent}%`;
      callbacks.onVegetationDensity(percent / 100);
    });
    this.steeringMode.addEventListener('change', () => {
      callbacks.onSteering(this.steeringMode.value);
    });
    this.transmissionMode.addEventListener('change', () => {
      callbacks.onTransmission(this.transmissionMode.value);
    });
    this.throttleMode.addEventListener('change', () => {
      callbacks.onThrottleMode(this.throttleMode.value);
    });
    this.gaugeSpeed.addEventListener('change', () => {
      callbacks.onGaugeSpeed(Number(this.gaugeSpeed.value));
    });
    this.collisionMode.addEventListener('change', () => {
      callbacks.onCollisionMode(this.collisionMode.value);
    });
    this.gyroToggle.addEventListener('change', () => {
      callbacks.onGyro(this.gyroToggle.checked);
    });
    document.getElementById('reset-odometer').addEventListener('click', () => {
      callbacks.onResetOdometer?.();
    });

    this.pauseButton.addEventListener('click', () => callbacks.onPauseToggle());
    this.settingsButton.addEventListener('click', () => this.toggleSettings());
    this.garageButton?.addEventListener('click', () => this.toggleGarage());
    this.resetCameraButton?.addEventListener('click', () => callbacks.onResetCamera?.());
    document.getElementById('close-settings').addEventListener('click', () => this.closeSettings());
    document.getElementById('close-garage')?.addEventListener('click', () => this.closeGarage());
    document.getElementById('pause-settings-button').addEventListener('click', () => this.openSettings());
    document.getElementById('pause-garage-button')?.addEventListener('click', () => this.openGarage());
    document.getElementById('menu-garage-button')?.addEventListener('click', () => this.openGarage());

    document.getElementById('resume-button').addEventListener('click', () => callbacks.onResume());
    document.getElementById('restart-button').addEventListener('click', () => callbacks.onRestart());
    document.getElementById('main-menu-button').addEventListener('click', () => callbacks.onMainMenu());
    this.menuResumeButton?.addEventListener('click', () => callbacks.onResume());
    document.getElementById('menu-restart-button').addEventListener('click', () => callbacks.onRestart());
    document.getElementById('crash-restart-button')?.addEventListener('click', () => callbacks.onRestart());
    document.getElementById('crash-continue-button')?.addEventListener('click', () => callbacks.onCrashContinue?.());

    // --- Main menu showcase
    document.getElementById('menu-start-button')?.addEventListener('click', () => callbacks.onStartRide?.());
    document.getElementById('menu-settings-button')?.addEventListener('click', () => this.openSettings());
    document.getElementById('menu-exit-button')?.addEventListener('click', () => callbacks.onExit?.());
    this.menuTabs = [...document.querySelectorAll('[data-menu-tab]')];
    this.menuPanels = [...document.querySelectorAll('[data-menu-panel]')];
    for (const tab of this.menuTabs) {
      tab.addEventListener('click', () => this.showMenuPanel(tab.dataset.menuTab));
    }

    // --- Display options (desktop bridge when available, browser fullscreen otherwise)
    this.displayMode = document.getElementById('display-mode');
    this.resolutionSelect = document.getElementById('resolution-select');
    this.displayHint = document.getElementById('display-hint');
    this.postfxSummary = document.getElementById('postfx-summary');
    this._populateResolutions();
    this.displayMode?.addEventListener('change', () => {
      callbacks.onDisplay?.({ mode: this.displayMode.value, resolution: this.resolutionSelect?.value });
    });
    this.resolutionSelect?.addEventListener('change', () => {
      callbacks.onDisplay?.({ mode: this.displayMode?.value || 'windowed', resolution: this.resolutionSelect.value });
    });

    this._wireGarage();

    // Clicking the canvas or any other non-settings UI closes open drawers.
    document.addEventListener('pointerdown', (event) => {
      const clickedInteractive = !!event.target.closest?.('button, a, input, select, textarea');
      if (this.settingsOpen) {
        if (!this.panel.contains(event.target) && !this.settingsButton.contains(event.target) &&
            !event.target.closest?.('[data-open-settings]')) {
          this.closeSettings(!clickedInteractive);
        }
      }
      if (this.garageOpen) {
        if (!this.garagePanel.contains(event.target) && !this.garageButton?.contains(event.target) &&
            !event.target.closest?.('[data-open-garage]')) {
          this.closeGarage(!clickedInteractive);
        }
      }
    });

    this.stats = document.getElementById('stats');
    this.flash = document.getElementById('collision-flash');
    this.notice = document.getElementById('notice');
    this.feed = document.getElementById('event-feed');

    // --- Dashboard elements
    this.dom = {
      score: document.getElementById('score-value'),
      best: document.getElementById('best-value'),
      trip: document.getElementById('trip-km'),
      lifetime: document.getElementById('life-km'),
      overtakes: document.getElementById('overtake-count'),
      nearMisses: document.getElementById('nearmiss-count'),
      speed: document.getElementById('speed-value'),
      gear: document.getElementById('gear-value'),
      transMode: document.getElementById('trans-mode'),
      rpmBox: document.getElementById('rpm-box'),
      rpm: document.getElementById('rpm-value'),
      rpmFill: document.getElementById('rpm-fill'),
      rpmRedzone: document.getElementById('rpm-redzone'),
      shiftLight: document.getElementById('shift-light'),
      throttleFill: document.getElementById('throttle-fill'),
      brakeFill: document.getElementById('brake-fill'),
      boostFill: document.getElementById('boost-fill'),
      indLeft: document.getElementById('dash-ind-left'),
      indRight: document.getElementById('dash-ind-right'),
      bikeName: document.getElementById('dash-bike-name'),
      dashboard: document.getElementById('dashboard'),
      hearts: [...document.querySelectorAll('#hearts-bar .heart')],
      junction: document.getElementById('junction-indicator'),
      junctionLight: document.getElementById('junction-light'),
      junctionLabel: document.getElementById('junction-label'),
    };
    this.gaugeArcBg = document.getElementById('gauge-arc-bg');
    this.gaugeArcValue = document.getElementById('gauge-arc-value');
    this.gaugeTicks = document.getElementById('gauge-ticks');
    this.speedNeedle = document.getElementById('speed-needle');
    this.speedReadout = document.querySelector('.speed-readout');
    this._dash = {};
    this._buildGauge();

    // --- Touch steering pad and hold buttons
    this._wireTouchControls();
  }

  // -------------------------------------------------------------------------
  // Main menu, display options and pipeline reporting
  // -------------------------------------------------------------------------

  _populateResolutions() {
    if (!this.resolutionSelect) return;
    const desktop = !!window.highwayRushDesktop;
    const list = [
      ['1280x720', '1280 × 720'],
      ['1600x900', '1600 × 900'],
      ['1920x1080', '1920 × 1080'],
      ['2560x1440', '2560 × 1440'],
    ];
    // Offer the monitor's native resolution when the desktop bridge reports it.
    const native = window.highwayRushDesktop?.nativeResolution;
    if (native && !list.some(([value]) => value === native)) {
      list.push([native, `${native.split('x')[0]} × ${native.split('x')[1]} (native)`]);
    }
    this.resolutionSelect.textContent = '';
    for (const [value, label] of list) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      this.resolutionSelect.appendChild(option);
    }
    if (this.displayHint) {
      this.displayHint.textContent = desktop
        ? 'Windowed, borderless or exclusive fullscreen. Resolution applies immediately and is remembered.'
        : 'In the browser, fullscreen uses your display’s native resolution. Resolution presets apply in the Windows desktop app.';
    }
  }

  setDisplay(mode, resolution) {
    if (this.displayMode && ['windowed', 'borderless', 'fullscreen'].includes(mode)) {
      this.displayMode.value = mode;
    }
    if (this.resolutionSelect && resolution) {
      const exists = [...this.resolutionSelect.options].some((option) => option.value === resolution);
      if (!exists) {
        const option = document.createElement('option');
        option.value = resolution;
        option.textContent = resolution.replace('x', ' × ');
        this.resolutionSelect.appendChild(option);
      }
      this.resolutionSelect.value = resolution;
    }
    if (this.resolutionSelect) this.resolutionSelect.disabled = false;
  }

  showPostFx(info) {
    if (!this.postfxSummary || !info) return;
    if (!info.active) {
      this.postfxSummary.textContent = 'Post-processing unavailable on this GPU — direct rendering active.';
      return;
    }
    const parts = [];
    parts.push(info.ao ? `AO ${info.aoSamples} spp${info.aoHalfRes ? ' half-res' : ''}` : 'AO off');
    parts.push(info.bloom ? 'HDR bloom' : 'Bloom off');
    parts.push(`AA ${info.aa.toUpperCase()}`);
    parts.push('ACES grade');
    parts.push(`Liquid glass ${info.liquid.taps} taps`);
    this.postfxSummary.textContent = `Active pipeline: ${parts.join(' · ')}.`;
  }

  updateMenuStats(data) {
    if (!data) return;
    const set = (id, value) => {
      const el = document.getElementById(id);
      if (el) el.textContent = value;
    };
    const best = formatInt(data.best || 0);
    const lifetime = (data.lifetimeKm || 0) >= 1000
      ? (data.lifetimeKm || 0).toFixed(1)
      : (data.lifetimeKm || 0).toFixed(2);
    const session = (data.sessionKm || 0).toFixed(2);
    set('menu-best', best);
    set('menu-lifetime', lifetime);
    set('stat-best', best);
    set('stat-lifetime', lifetime);
    set('stat-session', session);
    set('stat-bike', data.bikeName || '—');
    set('stat-garage', `${data.bikeCount ?? 0} motorcycles`);
    set('stat-quality', data.qualityLabel || '—');
    if (data.bike) {
      const bike = data.bike;
      set('menu-bike-name', bike.name);
      set('menu-bike-category', bike.category);
      set('menu-bike-gears', `${bike.physics.gearRatios.length}-speed`);
      set('menu-bike-desc', bike.description || '');
      set('menu-bike-redline', Math.round(bike.physics.redlineRpm).toLocaleString('en-US'));
      set('menu-bike-gauge', String(bike.physics.gaugeMaxSpeedKmh));
      set('menu-bike-boost', `${(bike.physics.boostMultiplier || 1).toFixed(2)}×`);
      set('menu-bike-drive', String(bike.physics.gearRatios.length));
    }
  }

  setMenuResumeVisible(show, primaryLabel) {
    if (this.menuResumeButton) this.menuResumeButton.hidden = !show;
    const label = document.getElementById('menu-start-label');
    if (label && primaryLabel) label.textContent = primaryLabel;
  }

  showMenuPanel(name) {
    const target = ['overview', 'stats', 'controls'].includes(name) ? name : 'overview';
    for (const tab of this.menuTabs || []) {
      const active = tab.dataset.menuTab === target;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    for (const panel of this.menuPanels || []) {
      panel.hidden = panel.dataset.menuPanel !== target;
    }
  }

  // -------------------------------------------------------------------------
  // Speedometer gauge (rebuilt when the configured maximum changes)
  // -------------------------------------------------------------------------

  _buildGauge() {
    const max = this.gaugeMaxSpeed;
    this.gaugeArcBg.setAttribute('d', fullArcPath());
    this.gaugeArcValue.setAttribute('d', '');
    while (this.gaugeTicks.firstChild) this.gaugeTicks.removeChild(this.gaugeTicks.firstChild);

    const minorStep = max / 14; // 280 -> 20 km/h minor increments
    const majorEvery = 2; // 40 km/h labels
    for (let i = 0; i <= 14; i++) {
      const value = minorStep * i;
      const fraction = i / 14;
      const major = i % majorEvery === 0;
      const outer = gaugePoint(fraction, GAUGE.radius);
      const inner = gaugePoint(fraction, major ? GAUGE.radius - 11 : GAUGE.radius - 6);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', outer.x.toFixed(2));
      line.setAttribute('y1', outer.y.toFixed(2));
      line.setAttribute('x2', inner.x.toFixed(2));
      line.setAttribute('y2', inner.y.toFixed(2));
      line.setAttribute('class', major ? 'gauge-tick major' : 'gauge-tick');
      this.gaugeTicks.appendChild(line);
      if (major) {
        const pos = gaugePoint(fraction, GAUGE.radius - 23);
        const label = document.createElementNS(SVG_NS, 'text');
        label.setAttribute('x', pos.x.toFixed(2));
        label.setAttribute('y', pos.y.toFixed(2));
        label.setAttribute('class', 'gauge-label');
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute('dominant-baseline', 'middle');
        label.textContent = String(Math.round(value));
        this.gaugeTicks.appendChild(label);
      }
    }
    this._dash.arcKey = '';
    this._dash.needleKey = '';
  }

  setGaugeSpeed(max) {
    const next = [240, 280, 320, 360].includes(Number(max)) ? Number(max) : 280;
    this.gaugeSpeed.value = String(next);
    if (next === this.gaugeMaxSpeed) return;
    this.gaugeMaxSpeed = next;
    this._buildGauge();
  }

  // -------------------------------------------------------------------------
  // Per-frame dashboard update. Only changed values touch the DOM.
  // -------------------------------------------------------------------------

  updateDashboard(state) {
    const d = this.dom;
    const c = this._dash;

    const speedKmh = Math.max(0, state.speedKmh);
    const speedInt = Math.round(speedKmh);
    if (c.speedInt !== speedInt) {
      c.speedInt = speedInt;
      d.speed.textContent = String(speedInt);
    }

    // Needle + coloured arc. The gauge max is configurable (240/280/320).
    const fraction = Math.min(1, speedKmh / this.gaugeMaxSpeed);
    const angle = (-135 + fraction * 270).toFixed(2);
    if (c.needleKey !== angle) {
      c.needleKey = angle;
      this.speedNeedle.setAttribute('transform', `rotate(${angle} ${GAUGE.cx} ${GAUGE.cy})`);
    }
    const arcBucket = Math.round(fraction * 500);
    if (c.arcKey !== arcBucket) {
      c.arcKey = arcBucket;
      this.gaugeArcValue.setAttribute('d', valueArcPath(arcBucket / 500));
    }
    // Above the configured maximum: show the maximum speed in the gauge.
    const over = speedKmh > this.gaugeMaxSpeed + 0.5 ? ' over' : '';
    if (c.over !== over) {
      c.over = over;
      this.speedReadout.classList.toggle('over', over !== '');
    }

    const rpm = Math.max(0, Math.round(state.rpm));
    if (c.rpm !== rpm) {
      c.rpm = rpm;
      d.rpm.textContent = String(rpm);
    }
    const rpmMax = state.gaugeMaxRpm || 14000;
    const rpmPct = Math.round(Math.min(1.08, rpm / rpmMax) * 1000) / 10;
    if (c.rpmPct !== rpmPct) {
      c.rpmPct = rpmPct;
      d.rpmFill.style.width = `${Math.min(100, rpmPct)}%`;
    }
    const redlinePct = Math.round((state.redlineRpm / rpmMax) * 1000) / 10;
    if (c.redlinePct !== redlinePct) {
      c.redlinePct = redlinePct;
      d.rpmRedzone.style.left = `${redlinePct}%`;
    }
    const redline = rpm >= state.redlineRpm - 120;
    if (c.redline !== redline) {
      c.redline = redline;
      d.rpmBox.classList.toggle('redline', redline);
    }
    // Shift light: bright at the upshift point / limiter, dim by redline.
    const shift = rpm >= state.upshiftRpm - 700 || state.limiter;
    const shiftClass = state.limiter ? 'limiter' : shift ? 'on' : '';
    if (c.shiftClass !== shiftClass) {
      c.shiftClass = shiftClass;
      d.shiftLight.className = `shift-light ${shiftClass}`.trim();
      d.rpmBox.classList.toggle('shift', shift);
    }

    const gearText = state.gear > 0 ? String(state.gear) : 'N';
    if (c.gearText !== gearText) {
      c.gearText = gearText;
      d.gear.textContent = gearText;
      d.gear.classList.remove('bump');
      void d.gear.offsetWidth;
      d.gear.classList.add('bump');
    }
    const trans = state.transmission === 'manual' ? 'MANUAL' : 'AUTO';
    if (c.trans !== trans) {
      c.trans = trans;
      d.transMode.textContent = trans;
      d.transMode.classList.toggle('manual', trans === 'MANUAL');
    }

    const throttlePct = Math.round(Math.max(0, Math.min(1, state.throttle)) * 100);
    if (c.throttlePct !== throttlePct) {
      c.throttlePct = throttlePct;
      d.throttleFill.style.width = `${throttlePct}%`;
    }
    const brakePct = Math.round(Math.max(0, Math.min(1, state.brake)) * 100);
    if (c.brakePct !== brakePct) {
      c.brakePct = brakePct;
      d.brakeFill.style.width = `${brakePct}%`;
    }
    const boostPct = Math.round(Math.max(0, Math.min(1, state.boostCharge ?? 1)) * 100);
    const boostKey = `${boostPct}|${!!state.boostActive}`;
    if (c.boostKey !== boostKey && d.boostFill) {
      c.boostKey = boostKey;
      d.boostFill.style.width = `${boostPct}%`;
      d.boostFill.classList.toggle('active', !!state.boostActive);
    }
    const indDir = state.indicatorDir || 0;
    const indKey = `${indDir}|${!!state.indicatorBlink}`;
    if (c.indKey !== indKey) {
      c.indKey = indKey;
      d.indLeft?.classList.toggle('on', indDir < 0 && !!state.indicatorBlink);
      d.indRight?.classList.toggle('on', indDir > 0 && !!state.indicatorBlink);
    }
    if (state.bikeName && c.bikeName !== state.bikeName && d.bikeName) {
      c.bikeName = state.bikeName;
      d.bikeName.textContent = state.bikeName;
    }
    if (state.dashStyle && c.dashStyle !== state.dashStyle && d.dashboard) {
      c.dashStyle = state.dashStyle;
      d.dashboard.dataset.dashStyle = state.dashStyle;
    }

    const score = Math.floor(state.score);
    if (c.score !== score) {
      c.score = score;
      d.score.textContent = formatInt(score);
    }
    const best = Math.floor(state.best);
    if (c.best !== best) {
      c.best = best;
      d.best.textContent = formatInt(best);
    }
    const trip = state.tripKm.toFixed(2);
    if (c.trip !== trip) {
      c.trip = trip;
      d.trip.textContent = trip;
    }
    const lifetime = state.lifetimeKm >= 1000
      ? state.lifetimeKm.toFixed(1)
      : state.lifetimeKm.toFixed(2);
    if (c.lifetime !== lifetime) {
      c.lifetime = lifetime;
      d.lifetime.textContent = lifetime;
    }
    if (c.overtakes !== state.overtakes) {
      c.overtakes = state.overtakes;
      d.overtakes.textContent = String(state.overtakes);
    }
    if (c.nearMisses !== state.nearMisses) {
      c.nearMisses = state.nearMisses;
      d.nearMisses.textContent = String(state.nearMisses);
    }

    // Nearest signalized junction ahead: shows the live light state.
    const junction = state.junction;
    if (junction && junction.active) {
      const key = `${junction.state}|${junction.label}`;
      if (c.junctionKey !== key) {
        c.junctionKey = key;
        d.junction.hidden = false;
        d.junctionLight.className = `junction-dot ${junction.state}`;
        d.junctionLabel.textContent = junction.label;
      }
    } else if (c.junctionKey !== 'off') {
      c.junctionKey = 'off';
      d.junction.hidden = true;
    }
  }

  // -------------------------------------------------------------------------
  // Touch controls
  // -------------------------------------------------------------------------

  _wireTouchControls() {
    const pad = document.getElementById('steer-pad');
    const knob = document.getElementById('steer-knob');
    const updatePad = (event) => {
      const rect = pad.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      const range = Math.max(28, rect.width / 2 - 20);
      const raw = (event.clientX - center) / range;
      const value = Math.max(-1, Math.min(1, raw));
      this.padSteer = Math.abs(value) < 0.07 ? 0 : value;
      knob.style.transform = `translate(calc(-50% + ${(this.padSteer * range).toFixed(1)}px), -50%)`;
      this.callbacks.onPadSteer?.(this.padSteer);
    };
    const releasePad = (event) => {
      if (this._padPointer === null || (event && event.pointerId !== this._padPointer)) return;
      this._padPointer = null;
      this.padSteer = 0;
      knob.style.transform = 'translate(-50%, -50%)';
      this.callbacks.onPadSteer?.(0);
    };
    pad.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this._padPointer = event.pointerId;
      try { pad.setPointerCapture(event.pointerId); } catch { /* optional */ }
      this.callbacks.onTouchActivity?.();
      updatePad(event);
    });
    pad.addEventListener('pointermove', (event) => {
      if (this._padPointer !== event.pointerId) return;
      event.preventDefault();
      updatePad(event);
    });
    pad.addEventListener('pointerup', releasePad);
    pad.addEventListener('pointercancel', releasePad);
    pad.addEventListener('lostpointercapture', releasePad);
    this.resetPad = () => {
      this._padPointer = null;
      this.padSteer = 0;
      knob.style.transform = 'translate(-50%, -50%)';
    };

    const holdButton = (id, name) => {
      const element = document.getElementById(id);
      const press = (event) => {
        event.preventDefault();
        event.stopPropagation();
        element.classList.add('pressed');
        try { element.setPointerCapture(event.pointerId); } catch { /* optional */ }
        this.callbacks.onTouchActivity?.();
        this.callbacks.onHoldButton?.(name, true);
      };
      const release = (event) => {
        if (event) event.preventDefault();
        if (!element.classList.contains('pressed')) return;
        element.classList.remove('pressed');
        this.callbacks.onHoldButton?.(name, false);
      };
      element.addEventListener('pointerdown', press);
      element.addEventListener('pointerup', release);
      element.addEventListener('pointercancel', release);
      element.addEventListener('lostpointercapture', release);
      element.addEventListener('contextmenu', (event) => event.preventDefault());
    };
    holdButton('touch-gas', 'gas');
    holdButton('touch-brake', 'brake');
    holdButton('touch-boost', 'boost');

    const tapButton = (id, action) => {
      const element = document.getElementById(id);
      element.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        element.classList.add('pressed');
        this.callbacks.onTouchActivity?.();
        this.callbacks.onShiftButton?.(action);
      });
      const release = () => element.classList.remove('pressed');
      element.addEventListener('pointerup', release);
      element.addEventListener('pointercancel', release);
      element.addEventListener('pointerleave', release);
    };
    tapButton('touch-shift-up', 'up');
    tapButton('touch-shift-down', 'down');
  }

  // -------------------------------------------------------------------------
  // Segmented controls / settings reflection
  // -------------------------------------------------------------------------

  wireSegments(buttons, datasetKey, callback) {
    for (const button of buttons) {
      button.addEventListener('click', () => callback(button.dataset[datasetKey]));
    }
  }

  selectSegment(buttons, datasetKey, value) {
    buttons.forEach((button) => {
      button.classList.toggle('active', button.dataset[datasetKey] === value);
    });
  }

  setQuality(key) {
    this.selectSegment(this.qualityButtons, 'quality', key);
  }

  setShadow(key) {
    this.selectSegment(this.shadowButtons, 'shadow', key);
  }

  setCamera(mode) {
    this.selectSegment(this.cameraButtons, 'camera', mode);
    if (this.resetCameraButton) this.resetCameraButton.hidden = mode !== 'orbit';
  }

  setGlassMode(mode) {
    const valid = ['standard', 'frosted', 'liquid'].includes(mode) ? mode : 'frosted';
    this.selectSegment(this.glassButtons, 'glass', valid);
    document.body.classList.remove('ui-standard', 'ui-frosted', 'ui-liquid');
    document.body.classList.add(`ui-${valid}`);
  }

  setHearts(count) {
    this.dom.hearts.forEach((el, idx) => {
      el.classList.toggle('active', idx < count);
    });
  }

  showCrash(show, stats = null) {
    if (!this.crashOverlay) return;
    this.crashOverlay.hidden = !show;
    if (show && stats) {
      document.getElementById('crash-score').textContent = formatInt(stats.score || 0);
      document.getElementById('crash-distance').textContent = `${(stats.distanceKm || 0).toFixed(2)} km`;
      document.getElementById('crash-overtakes').textContent = String(stats.overtakes || 0);
      document.getElementById('crash-nearmiss').textContent = String(stats.nearMisses || 0);
    }
  }

  _wireGarage() {
    const listEl = document.getElementById('bike-list');
    if (listEl) {
      listEl.textContent = '';
      this._bikeCards = [];
      for (const bike of MOTORCYCLE_LIST) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'bike-card';
        card.dataset.bikeId = bike.id;
        const head = document.createElement('div');
        head.className = 'bike-card-head';
        const title = document.createElement('span');
        title.textContent = bike.name;
        const cat = document.createElement('span');
        cat.className = 'bike-card-cat';
        cat.textContent = bike.category;
        head.append(title, cat);

        const specs = document.createElement('div');
        specs.className = 'bike-card-specs';
        specs.textContent = `${bike.physics.gearRatios.length}-speed · Redline ${bike.physics.redlineRpm} RPM`;

        card.append(head, specs);
        card.addEventListener('click', () => this.callbacks.onSelectBike?.(bike.id));
        listEl.appendChild(card);
        this._bikeCards.push(card);
      }
    }

    this.helmetType = document.getElementById('helmet-type');
    this.helmetColor = document.getElementById('helmet-color');
    this.outfitType = document.getElementById('outfit-type');
    this.outfitColor = document.getElementById('outfit-color');
    const emitRider = () => {
      this.callbacks.onRiderChange?.({
        helmetType: this.helmetType.value,
        helmetColor: this.helmetColor.value,
        outfitType: this.outfitType.value,
        outfitColor: this.outfitColor.value,
      });
    };
    this.helmetType?.addEventListener('change', emitRider);
    this.helmetColor?.addEventListener('change', emitRider);
    this.outfitType?.addEventListener('change', emitRider);
    this.outfitColor?.addEventListener('change', emitRider);

    document.getElementById('repair-mirrors-button')?.addEventListener('click', () => {
      this.callbacks.onRepairMirrors?.();
    });
  }

  setSelectedBike(bikeId) {
    if (this._bikeCards) {
      for (const card of this._bikeCards) {
        card.classList.toggle('active', card.dataset.bikeId === bikeId);
      }
    }
    const spec = MOTORCYCLE_LIST.find((bike) => bike.id === bikeId);
    const nameEl = document.getElementById('garage-bike-name');
    const descEl = document.getElementById('garage-bike-desc');
    const specsEl = document.getElementById('garage-bike-specs');
    if (!spec || !nameEl) return;
    nameEl.textContent = spec.name;
    if (descEl) descEl.textContent = spec.description || '';
    if (specsEl) {
      specsEl.textContent = '';
      const chips = [
        spec.category,
        `${spec.physics.gearRatios.length}-speed`,
        `${Math.round(spec.physics.redlineRpm).toLocaleString('en-US')} rpm redline`,
        `${spec.physics.gaugeMaxSpeedKmh} km/h gauge`,
        `Boost ${(spec.physics.boostMultiplier || 1).toFixed(2)}×`,
      ];
      for (const text of chips) {
        const chip = document.createElement('span');
        chip.textContent = text;
        specsEl.appendChild(chip);
      }
    }
  }

  setRiderConfig(cfg) {
    if (this.helmetType) this.helmetType.value = cfg.helmetType;
    if (this.helmetColor) this.helmetColor.value = cfg.helmetColor;
    if (this.outfitType) this.outfitType.value = cfg.outfitType;
    if (this.outfitColor) this.outfitColor.value = cfg.outfitColor;
  }

  setMirrorStatus(broken) {
    const el = document.getElementById('mirror-status');
    const btn = document.getElementById('repair-mirrors-button');
    if (!el || !btn) return;
    const count = (broken.left ? 1 : 0) + (broken.right ? 1 : 0);
    if (count === 0) {
      el.textContent = 'Both mirrors intact';
      btn.disabled = true;
    } else if (count === 1) {
      el.textContent = `${broken.left ? 'Left' : 'Right'} mirror broken`;
      btn.disabled = false;
    } else {
      el.textContent = 'Both mirrors broken';
      btn.disabled = false;
    }
  }

  _focusFirstIn(container) {
    if (!container) return;
    const focusable = container.querySelector(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    const target = focusable || container;
    if (typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  _restoreFocus(target) {
    if (target && target.isConnected && !target.closest('[hidden]') && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }

  openGarage() {
    if (this.garageOpen) return;
    if (!this.settingsOpen) {
      this._returnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.closeSettings(false);
    this.garageOpen = true;
    if (this.garagePanel) this.garagePanel.hidden = false;
    document.body.classList.add('in-garage');
    this._syncPanelClass();
    this.callbacks.onRefreshStats?.();
    this.callbacks.onSettingsOpenChange?.(true);
    this._focusFirstIn(this.garagePanel);
  }

  closeGarage(restoreFocus = true) {
    if (!this.garageOpen) return;
    this.garageOpen = false;
    if (this.garagePanel) this.garagePanel.hidden = true;
    document.body.classList.remove('in-garage');
    this._syncPanelClass();
    this.callbacks.onSettingsOpenChange?.(false);
    if (restoreFocus) {
      const target = this._returnFocusEl;
      this._returnFocusEl = null;
      this._restoreFocus(target);
    }
  }

  _syncPanelClass() {
    document.body.classList.toggle('panel-open', !!(this.settingsOpen || this.garageOpen));
  }

  toggleGarage() {
    if (this.garageOpen) this.closeGarage();
    else this.openGarage();
  }

  setSimTime(enabled) {
    this.simTime.checked = enabled;
  }

  setTime(hour) {
    this.timeSlider.value = String(Math.min(23.9, Math.max(0, hour)));
    this.timeValue.textContent = formatTime(hour);
  }

  setVolume(value) {
    const percent = Math.round(value * 100);
    this.volumeSlider.value = String(percent);
    this.volumeValue.textContent = `${percent}%`;
  }

  setTrafficDensity(value) {
    const percent = Math.round(value * 100);
    this.trafficSlider.value = String(percent);
    this.trafficValue.textContent = `${percent}%`;
  }

  setVegetationDensity(value) {
    const percent = Math.round(value * 100);
    this.vegetationSlider.value = String(percent);
    this.vegetationValue.textContent = `${percent}%`;
  }

  setSteering(mode) {
    this.steeringMode.value = mode;
  }

  setTransmission(mode) {
    this.transmissionMode.value = mode;
  }

  setThrottleMode(mode) {
    this.throttleMode.value = mode;
  }

  setCollisionMode(mode) {
    this.collisionMode.value = mode;
  }

  setGyro(enabled) {
    this.gyroToggle.checked = !!enabled;
  }

  openSettings() {
    if (this.settingsOpen) return;
    if (!this.garageOpen) {
      this._returnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.closeGarage(false);
    this.settingsOpen = true;
    this.panel.hidden = false;
    this._syncPanelClass();
    this.callbacks.onRefreshStats?.();
    this.callbacks.onSettingsOpenChange?.(true);
    this._focusFirstIn(this.panel);
  }

  closeSettings(restoreFocus = true) {
    if (!this.settingsOpen) return;
    this.settingsOpen = false;
    this.panel.hidden = true;
    this._syncPanelClass();
    this.callbacks.onSettingsOpenChange?.(false);
    if (restoreFocus) {
      const target = this._returnFocusEl;
      this._returnFocusEl = null;
      this._restoreFocus(target);
    }
  }

  toggleSettings() {
    if (this.settingsOpen) this.closeSettings();
    else this.openSettings();
  }

  showPause(show) {
    this.pauseOverlay.hidden = !show;
    this.pauseButton.innerHTML = show ? PLAY_ICON : PAUSE_ICON;
    this.pauseButton.setAttribute('aria-label', show ? 'Resume game' : 'Pause game');
    this.pauseButton.title = show ? 'Resume (Esc)' : 'Pause (Esc)';
    if (!show) this.menuOverlay.hidden = true;
  }

  showMenu(show) {
    this.menuOverlay.hidden = !show;
    if (show) {
      this.pauseOverlay.hidden = true;
      this.showMenuPanel('overview');
    }
  }

  updateStats(fps, hours, quality) {
    this.stats.textContent = `${fps} FPS · ${formatTime(hours)} · ${quality.toUpperCase()}`;
  }

  // Small toast used for setting changes, kept for compatibility with
  // notice timing expectations.
  showNotice(text, seconds = 2.5) {
    this.notice.textContent = text;
    this.notice.classList.add('visible');
    clearTimeout(this._noticeTimer);
    this._noticeTimer = setTimeout(() => this.notice.classList.remove('visible'), seconds * 1000);
  }

  // Floating award pill in the top-centre feed (near misses).
  pushFeed({ kind = 'near-miss', title, points, detail = '', seconds = 1.35 }) {
    if (!this.feed) return;
    while (this.feed.children.length >= 3) {
      this.feed.removeChild(this.feed.firstChild);
    }
    const item = document.createElement('div');
    item.className = `feed-item ${kind}`;
    const titleEl = document.createElement('span');
    titleEl.className = 'feed-title';
    titleEl.textContent = title;
    const pointsEl = document.createElement('strong');
    pointsEl.className = 'feed-points';
    pointsEl.textContent = `+${points}`;
    item.appendChild(titleEl);
    item.appendChild(pointsEl);
    if (detail) {
      const detailEl = document.createElement('span');
      detailEl.className = 'feed-sub';
      detailEl.textContent = detail;
      item.appendChild(detailEl);
    }
    this.feed.appendChild(item);
    const timer = setTimeout(() => {
      this._feedTimers.delete(timer);
      if (item.parentNode === this.feed) this.feed.removeChild(item);
    }, seconds * 1000);
    this._feedTimers.add(timer);
  }

  clearFeed() {
    for (const timer of this._feedTimers) clearTimeout(timer);
    this._feedTimers.clear();
    if (this.feed) this.feed.textContent = '';
  }

  flashCollision() {
    this.flash.classList.remove('hit');
    void this.flash.offsetWidth; // restart the CSS animation
    this.flash.classList.add('hit');
  }

  dispose() {
    clearTimeout(this._noticeTimer);
    this.clearFeed();
  }
}
