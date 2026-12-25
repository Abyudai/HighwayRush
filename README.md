# Highway Rush

A browser-based 3D motorcycle highway game built with Three.js and Vite.

## Run it

```powershell
cd "C:\Users\Abyudai\Documents\Default Project\HighwayRush"
npm.cmd run dev
```

Open the URL Vite prints (usually <http://localhost:5173>).

Use `npm.cmd` on this machine because PowerShell blocks the `npm.ps1` wrapper.

## Controls

- `←` / `A`, `→` / `D` — change lane
- Swipe left/right on touch screens — change lane
- `C` — toggle chase / rider camera
- Settings panel (top right) — graphics quality and simulated day

## Included systems

- Procedural endless highway with asphalt texture, lane markings, shoulders,
  guardrails and scrolling scenery
- Instanced trees, bushes, grass, flowers, signs, streetlights, signals,
  buildings, mountains and dust particles
- Pooled traffic: cars, SUVs, buses and trucks with varied colours, speeds,
  lane placement and collision detection
- Flocks of birds with wing-flapping animation
- Real local-time day/night cycle with sun position, sky colours, stars,
  moonlight, streetlights, headlights and taillights
- Quality presets (Low/Medium/High/Ultra) with adaptive FPS fallback
- Detailed motorcycle with chase and first-person cameras and steering lean

## Production build

```powershell
npm.cmd run build
npm.cmd run preview
```

The build may print a chunk-size notice because Three.js is a large library;
that is not an error.
