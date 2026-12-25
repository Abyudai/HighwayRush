// Screen-space Liquid Glass + display finishing shader.
//
// The glass is rendered by the main WebGL pipeline as a final ShaderPass: it
// samples the finished scene behind every registered DOM panel and simulates a
// physical glass slab there: rounded-rect SDF, edge-concentrated refraction,
// chromatic dispersion, Fresnel rim light, a bevel shadow, soft internal
// sheen and a scene-dependent blur. DOM panels only draw their content (text,
// controls) on top with transparent backgrounds in Liquid mode.

import { Vector2, Vector3, Vector4 } from 'three';

export const MAX_LIQUID_RECTS = 24;

export const DISPLAY_SHADER = {
  name: 'HighwayRushDisplayShader',
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new Vector2(1, 1) },
    uTime: { value: 0 },
    uDpr: { value: 1 },
    uNight: { value: 0 },
    uSaturation: { value: 1.05 },
    uContrast: { value: 1.045 },
    uVignette: { value: 0.26 },
    uGrain: { value: 0.018 },
    uGradeStrength: { value: 1 },
    // Screen-space atmosphere: sun light shafts (god rays) and heat haze.
    uGodRays: { value: 0 },
    uGodRaySamples: { value: 12 },
    uSunScreen: { value: new Vector2(0.5, 0.8) },
    uSunVisible: { value: 0 },
    uSunTint: { value: new Vector3(1.0, 0.88, 0.7) },
    uFogScatter: { value: 0.6 },
    uAspect: { value: 1.777 },
    uHaze: { value: 0 },
    uHazeSpeed: { value: 0 },
    uLiquidStrength: { value: 0 },
    uLiquidCount: { value: 0 },
    uLiquidTaps: { value: 12 },
    uLiquidChromatic: { value: 1 },
    // Three.js uploads vec4 arrays via Vector4 elements (it calls .toArray on
    // each entry), so the uniforms must not be plain JS arrays.
    uRects: { value: Array.from({ length: MAX_LIQUID_RECTS }, () => new Vector4()) },
    uStyles: { value: Array.from({ length: MAX_LIQUID_RECTS }, () => new Vector4(16, 18, 10, 0.42)) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    #define MAX_RECTS ${MAX_LIQUID_RECTS}
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uDpr;
    uniform float uNight;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uGradeStrength;
    uniform float uGodRays;
    uniform int uGodRaySamples;
    uniform vec2 uSunScreen;
    uniform float uSunVisible;
    uniform vec3 uSunTint;
    uniform float uFogScatter;
    uniform float uAspect;
    uniform float uHaze;
    uniform float uHazeSpeed;
    uniform float uLiquidStrength;
    uniform int uLiquidCount;
    uniform int uLiquidTaps;
    uniform float uLiquidChromatic;
    uniform vec4 uRects[MAX_RECTS];
    uniform vec4 uStyles[MAX_RECTS];

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    // Signed distance to a rounded box centred at the origin.
    float sdRoundBox(vec2 p, vec2 b, float r) {
      vec2 q = abs(p) - b + r;
      return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    }

    float roundBoxAt(vec2 rel, vec2 halfSize, float radius) {
      return sdRoundBox(rel, halfSize, radius);
    }

    vec3 sceneAtPixel(vec2 pixel) {
      vec2 uv = pixel / uResolution;
      uv.y = 1.0 - uv.y;
      return texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
    }

    // Display-referred finishing: restrained filmic grade with cool shadows,
    // warm highlights, mild saturation/contrast and a soft vignette.
    vec3 grade(vec3 color, vec2 uv) {
      if (uGradeStrength <= 0.001) return color;
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      // Split toning: cool shadows, slightly warm highlights.
      vec3 shadowTint = vec3(0.93, 0.98, 1.07);
      vec3 highlightTint = vec3(1.035, 1.0, 0.955);
      vec3 toned = color * mix(shadowTint, highlightTint, smoothstep(0.05, 0.85, luma));
      toned = mix(vec3(luma), toned, mix(uSaturation, uSaturation * 0.9, uNight));
      toned = (toned - 0.5) * uContrast + 0.5;
      // Gentle toe so blacks stay rich without crushing detail.
      toned = max(toned, vec3(0.0));
      toned = pow(toned, vec3(1.025));
      vec3 graded = mix(color, toned, uGradeStrength);
      // Vignette (stronger at night for focus).
      vec2 centered = uv - 0.5;
      float vig = 1.0 - dot(centered, centered) * (uVignette + uNight * 0.10);
      return graded * clamp(vig, 0.0, 1.0);
    }

    void main() {
      vec2 uv = vUv;
      vec2 pixel = vec2(uv.x * uResolution.x, (1.0 - uv.y) * uResolution.y);

      // Heat haze: subtle refractive shimmer confined to a band above the
      // road ahead (never over the DOM HUD, which is composited on top).
      // Amplitude follows engine speed; the effect fades out at rest.
      vec2 sampleUv = uv;
      if (uHaze > 0.001) {
        float band = smoothstep(0.14, 0.32, uv.y) * (1.0 - smoothstep(0.46, 0.66, uv.y));
        float t = uTime * (1.2 + uHazeSpeed * 2.8);
        vec2 hn = uv * vec2(13.0, 21.0);
        float n1 = sin(hn.y * 1.6 + t + sin(hn.x * 1.25 + t * 0.62) * 1.35);
        float n2 = sin(hn.y * 3.3 - t * 1.35 + hn.x * 2.2 + 1.7);
        float amp = 0.0019 * band * uHaze * (0.35 + 0.65 * uHazeSpeed);
        sampleUv += vec2(n1 * 0.62 + n2 * 0.38, n1 * 0.28) * amp;
      }

      vec3 color = texture2D(tDiffuse, clamp(sampleUv, vec2(0.001), vec2(0.999))).rgb;

      // Screen-space volumetric light shafts (god rays). March from this pixel
      // toward the sun's screen position and accumulate bright, unoccluded sky
      // pixels. Scene geometry in front of the sun blocks the march, so shafts
      // stream through silhouettes. Strength adapts to fog density and the
      // day/night sun visibility.
      if (uGodRays > 0.001 && uSunVisible > 0.001) {
        int samples = max(uGodRaySamples, 1);
        vec2 stepUv = (uSunScreen - uv) * (0.94 / float(samples));
        vec2 coord = uv;
        float accum = 0.0;
        float w = 1.0;
        for (int i = 0; i < 16; i++) {
          if (i >= samples) break;
          coord += stepUv;
          if (coord.x < 0.0 || coord.x > 1.0 || coord.y < 0.0 || coord.y > 1.0) break;
          vec3 s = texture2D(tDiffuse, coord).rgb;
          float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
          accum += smoothstep(0.64, 0.97, l) * w;
          w *= 0.94;
        }
        accum /= float(samples);
        float radial = length((uv - uSunScreen) * vec2(uAspect, 1.0));
        float falloff = exp(-radial * 1.45) * uSunVisible;
        color += uSunTint * accum * falloff * uGodRays * (0.55 + 0.45 * uFogScatter) * 2.1;
      }

      color = grade(color, uv);

      if (uLiquidStrength > 0.001 && uLiquidCount > 0) {
        float dpr = max(uDpr, 0.5);
        for (int i = 0; i < MAX_RECTS; i++) {
          if (i >= uLiquidCount) break;
          vec4 rect = uRects[i];
          vec4 style = uStyles[i];
          vec2 halfSize = rect.zw * 0.5;
          vec2 center = rect.xy + halfSize;
          vec2 rel = pixel - center;
          // Quick reject outside the rounded box (+ antialias margin).
          if (abs(rel.x) > halfSize.x + 2.0 || abs(rel.y) > halfSize.y + 2.0) continue;

          float radius = min(style.x * dpr, min(halfSize.x, halfSize.y));
          float dist = sdRoundBox(rel, halfSize, radius);
          if (dist > 1.5) continue;

          // Approximate outward SDF gradient for lens bending and light.
          float eps = 1.5;
          vec2 grad = vec2(
            roundBoxAt(rel + vec2(eps, 0.0), halfSize, radius) - dist,
            roundBoxAt(rel + vec2(0.0, eps), halfSize, radius) - dist
          );
          float gradLen = length(grad);
          grad = gradLen > 0.0001 ? grad / gradLen : vec2(0.0, -1.0);

          float inside = 1.0 - smoothstep(-1.2 * dpr, 1.2 * dpr, dist);
          // 1 at the rim, falling smoothly toward the centre.
          float edgeWidth = 30.0 * dpr;
          float edge = 1.0 - smoothstep(0.0, edgeWidth, -min(dist, 0.0));
          edge = clamp(edge * edge * (3.0 - 2.0 * edge), 0.0, 1.0);

          // ---- Refraction: background is pulled outward near the rim, with
          // an extra inward lens shift at the corners. Smaller panels bend less.
          float refractPx = style.y * dpr * (0.18 + 0.82 * pow(max(edge, 0.0001), 1.45));
          vec2 bend = grad * refractPx;
          // Add a subtle convex-lens term towards the centre.
          bend += normalize(rel + vec2(0.0001)) * (1.0 - edge) * style.y * dpr * 0.045;
          // Top-left light direction gives the edge light a consistent source.
          vec2 lightDir = normalize(vec2(-0.52, -0.85));
          float facing = clamp(dot(grad, lightDir), 0.0, 1.0);

          // ---- Blurred, refracted background (golden-angle disc taps).
          vec3 base = vec3(0.0);
          float taps = max(float(uLiquidTaps), 1.0);
          float blurPx = style.z * dpr * (0.72 + 0.4 * edge);
          float chroma = uLiquidChromatic * edge * 0.9 * dpr;
          for (int j = 0; j < 24; j++) {
            if (float(j) >= taps) break;
            float fj = float(j);
            float a = fj * 2.39996323 + 0.35;
            float rr = sqrt((fj + 0.5) / taps) * blurPx;
            vec2 offs = vec2(cos(a), sin(a)) * rr;
            vec2 sp = pixel + bend + offs;
            if (chroma > 0.02) {
              // Dispersion: red bends a little less, blue a little more.
              vec2 disp = normalize(bend + offs + vec2(0.0001)) * chroma;
              base.r += sceneAtPixel(sp + disp).r;
              base.g += sceneAtPixel(sp).g;
              base.b += sceneAtPixel(sp - disp).b;
            } else {
              base += sceneAtPixel(sp);
            }
          }
          base /= taps;

          // ---- Glass body tint + saturation lift (glass focuses colour).
          vec3 glass = base;
          float gluma = dot(glass, vec3(0.2126, 0.7152, 0.0722));
          glass = mix(vec3(gluma), glass, 1.12);
          vec3 tint = mix(vec3(0.030, 0.044, 0.068), vec3(0.11, 0.14, 0.20), 0.18);
          float body = clamp(style.w, 0.0, 0.85);
          glass = mix(glass, tint, body * 0.62) * (1.0 + 0.04 * edge);
          // Soft top sheen: a gentle gradient across the glass face.
          float vertical = clamp(rel.y / max(halfSize.y, 1.0) * 0.5 + 0.5, 0.0, 1.0);
          glass += vec3(0.62, 0.76, 0.94) * 0.055 * (1.0 - vertical) * (1.0 - edge * 0.4);

          // ---- Internal bevel: dark inner groove just behind the rim and a
          // bright refracting lip on the edge itself.
          float innerShade = exp(-abs(dist + 6.0 * dpr) / (3.4 * dpr));
          glass *= 1.0 - 0.26 * innerShade;
          float lip = exp(-pow((dist + 1.6 * dpr) / (0.95 * dpr), 2.0));
          vec3 rimColor = mix(vec3(0.68, 0.82, 1.0), vec3(1.0, 0.95, 0.86), facing);
          glass += rimColor * lip * (0.17 + 0.48 * facing);

          // Fresnel-style edge brightening toward the corners.
          float fresnel = pow(max(edge, 0.0001), 2.6) * (0.22 + 0.55 * facing);
          glass += vec3(0.72, 0.85, 1.0) * fresnel * 0.42;
          // A moving specular sweep across the upper rim, like a light source
          // passing over a physical glass edge. Kept very subtle.
          float sweep = 0.5 + 0.5 * sin((rel.x + rel.y * 0.35) * 0.022 - uTime * 0.35);
          glass += vec3(1.0, 0.93, 0.82) * pow(max(sweep, 0.0001), 9.0) * edge * 0.14 * facing;

          // Fine edge grain: avoids banding in the soft gradients.
          float n = hash12(pixel + vec2(uTime * 0.7, 0.0));
          glass += (n - 0.5) * 0.012;

          color = mix(color, glass, inside * uLiquidStrength);
        }
      }

      // Fine film grain, stronger in darker tones (hides 8-bit banding).
      if (uGrain > 0.0001) {
        float g = hash12(pixel + fract(uTime) * 61.0) - 0.5;
        float lum = dot(color, vec3(0.299, 0.587, 0.114));
        color += g * uGrain * (1.0 - lum * 0.55);
      }

      gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
    }
  `,
};

// Elements that receive the shader glass. Anything with [data-liquid] is
// picked up automatically; dynamic widgets are listed here as well.
// Only top-level surfaces are listed: nested cards sit on top of an already
// refracted panel and must not be refracted a second time.
const AUTO_LIQUID_SELECTORS = [
  '#hud .brand',
  '#hearts-bar',
  '.score-card',
  '.hud-hint',
  '#dashboard',
  '#event-feed .feed-item',
  '#hud-actions .icon-button',
  '#touch-controls .touch-btn',
  '.overlay-card',
  '.menu-hero',
  '.menu-info',
  '.panel',
];

/**
 * Marks dynamic UI elements as Liquid Glass surfaces.
 */
export function registerLiquidElements(root = document) {
  for (const selector of AUTO_LIQUID_SELECTORS) {
    root.querySelectorAll?.(selector).forEach((el) => {
      if (!el.hasAttribute('data-liquid')) el.setAttribute('data-liquid', '');
    });
  }
}

function stackingOrder(el) {
  let node = el;
  while (node && node.nodeType === 1) {
    const z = parseInt(getComputedStyle(node).zIndex, 10);
    if (!Number.isNaN(z)) return z;
    node = node.parentElement;
  }
  return 0;
}

/**
 * Collects visible glass surfaces ordered back-to-front by CSS z-index.
 * Returns an array of { x, y, w, h, radius, refract, blur, tint } in CSS px.
 */
export function collectLiquidRects(root = document) {
  registerLiquidElements(root);
  const nodes = root.querySelectorAll('[data-liquid]');
  const rects = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const drawerOpen = document.body?.classList?.contains('in-settings')
    || document.body?.classList?.contains('in-garage')
    || document.body?.classList?.contains('panel-open');
  for (const el of nodes) {
    if (el.hidden || el.closest('[hidden]')) continue;
    // Skip occluded top-right HUD buttons when a drawer covers them.
    if (drawerOpen && el.closest('#hud-actions')) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 12 || r.height < 12) continue;
    if (r.right < 0 || r.bottom < 0 || r.left > vw || r.top > vh) continue;

    // Always read radius from computed style so breakpoint/resize changes apply immediately.
    const raw = parseFloat(cs.borderTopLeftRadius);
    const radius = Math.min(Number.isFinite(raw) ? Math.max(0, raw) : 14, Math.min(r.width, r.height) * 0.5);

    // Per-surface optical profile. Small controls stay crisp and bend less;
    // large panels get deeper refraction and a softer scene blur.
    const area = r.width * r.height;
    const isPanel = el.classList.contains('panel');
    const isOverlay = el.classList.contains('overlay-card') || el.classList.contains('menu-hero')
      || el.classList.contains('menu-info');
    const isControl = el.classList.contains('icon-button') || el.classList.contains('touch-btn')
      || el.classList.contains('segmented') || el.tagName === 'BUTTON';
    const isHud = el.id === 'dashboard' || el.classList.contains('score-card')
      || el.classList.contains('hearts-bar');
    let tint = 0.42;
    let refract = 17;
    let blur = 11;
    if (isControl) { tint = 0.34; refract = 10; blur = 7; }
    else if (isHud) { tint = 0.44; refract = 15; blur = 12; }
    else if (el.classList.contains('overlay-card') || el.classList.contains('menu-info')) {
      tint = 0.46; refract = 22; blur = 15;
    } else if (area < 26000) { tint = 0.36; refract = 12; blur = 8; }

    rects.push({
      x: r.left, y: r.top, w: r.width, h: r.height,
      radius, refract, blur, tint,
      z: stackingOrder(el),
      priority: isPanel ? 2 : isOverlay ? 1 : 0,
    });
  }
  rects.sort((a, b) => a.z - b.z || a.priority - b.priority);
  return rects.length > MAX_LIQUID_RECTS ? rects.slice(-MAX_LIQUID_RECTS) : rects;
}

/**
 * Copies collected rects into the shader uniform arrays (physical pixels).
 */
export function writeLiquidUniforms(uniforms, rects, dpr, blurScale = 1) {
  const count = Math.min(rects.length, MAX_LIQUID_RECTS);
  const rectArr = uniforms.uRects.value;
  const styleArr = uniforms.uStyles.value;
  for (let i = 0; i < count; i++) {
    const r = rects[i];
    rectArr[i].set(r.x * dpr, r.y * dpr, r.w * dpr, r.h * dpr);
    // Radius stays in CSS px; the shader scales it by the drawing-buffer DPR.
    styleArr[i].set(r.radius, r.refract, r.blur * blurScale, r.tint);
  }
  uniforms.uLiquidCount.value = count;
}
