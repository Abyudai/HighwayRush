// Persistent user preferences stored in localStorage.
// Kept separate from score/odometer keys so resetting a ride or score never
// overwrites user settings.

const SETTINGS_KEY = 'highwayRush.settings.v1';

export const DEFAULT_SETTINGS = {
  quality: null, // null -> auto-detect on first load
  shadowMode: 'auto',
  simTime: false,
  simHour: 9.5,
  cameraMode: 'chase',
  volume: 0.35,
  trafficDensity: 1,
  vegetationDensity: 1,
  steeringMode: 'both',
  transmissionMode: 'auto',
  throttleMode: 'auto',
  gaugeMaxSpeed: 280,
  collisionMode: 'standard',
  uiGlass: 'liquid',
  displayMode: 'windowed',
  resolution: '1600x900',
  selectedBike: 'ninja-h2r',
  helmetType: 'sport',
  helmetColor: '#e9edf2',
  outfitType: 'sport',
  outfitColor: '#24384c',
};

export function loadSettings() {
  const out = { ...DEFAULT_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return out;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (parsed[key] !== undefined && parsed[key] !== null) {
        out[key] = parsed[key];
      }
    }
  } catch {
    /* localStorage may be unavailable in private browsing */
  }
  return out;
}

export function saveSettings(partial) {
  try {
    const current = loadSettings();
    const next = { ...current, ...partial };
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* storage quota or private mode */
  }
}
