import * as THREE from 'three';

// Advanced material features shared by the bike paint, roadside foliage and
// asphalt. Every effect is driven by shared uniforms that are scaled by the
// active quality preset, so switching Low -> Ultra changes real shader work.
//
//  - Clearcoat microflakes: procedural flakes embedded in the bike's clearcoat
//    perturb the clearcoat normal per ~4 mm cell, so highlights break up into
//    sparkle close up and average out at distance (no texture lookups).
//  - Leaf translucency: thin-leaf back-scatter term added to the foliage
//    lighting when looking toward the sun (day/night aware via uSunEnergy).
//  - Parallax occlusion mapping: steep parallax ray-march against a procedural
//    asphalt height map before the diffuse sample, giving the road surface
//    real depth relief at grazing angles.
export const advancedUniforms = {
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, -0.4) },
  uSunColor: { value: new THREE.Color(1.0, 0.95, 0.86) },
  uSunEnergy: { value: 1 },
  uFlakeStrength: { value: 0 },
  uLeafTranslucency: { value: 0 },
  uPomStrength: { value: 0 },
  uPomSteps: { value: 0 },
};

/**
 * Adds a procedural microflake layer to a clearcoat material's normal. The
 * material's base clearcoat/environment response is left untouched, so at low
 * strength the effect is a subtle metallic shimmer in direct sun.
 */
export function applyClearcoatFlakes(material, { scale = 210 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFlakeStrength = advancedUniforms.uFlakeStrength;
    shader.uniforms.uFlakeScale = { value: scale };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakePos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vFlakePos = position;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vFlakePos;
        uniform float uFlakeStrength;
        uniform float uFlakeScale;
        float flakeHash(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.zyx + 31.32);
          return fract((p.x + p.y) * p.z);
        }
        vec3 flakeCell(vec3 c) {
          return vec3(flakeHash(c), flakeHash(c + 17.31), flakeHash(c + 41.73)) - 0.5;
        }`
      )
      .replace(
        '#include <clearcoat_normal_fragment_maps>',
        `#include <clearcoat_normal_fragment_maps>
        #ifdef USE_CLEARCOAT
        if (uFlakeStrength > 0.001) {
          // Flakes live in the paint layer, so the cell pattern is anchored to
          // object space and moves with the bike.
          vec3 fp = vFlakePos * uFlakeScale;
          // Derivative-based anti-aliasing attenuates sub-pixel flakes at mid-range
          // so highlights average smoothly instead of shimmering.
          vec3 dfp = fwidth(fp);
          float maxFootprint = max(dfp.x, max(dfp.y, dfp.z));
          float aaCoarse = 1.0 - smoothstep(0.35, 1.25, maxFootprint);
          float aaFine = 1.0 - smoothstep(0.35, 1.1, maxFootprint * 2.17);
          float distFade = 1.0 - smoothstep(1.8, 10.0, length(vViewPosition));
          float baseFade = uFlakeStrength * distFade;
          if (baseFade * aaCoarse > 0.001) {
            vec3 cell = floor(fp);
            vec3 coarse = flakeCell(cell);
            vec3 fine = flakeCell(floor(fp * 2.17) + 5.0);
            float density = step(0.32, flakeHash(cell + 7.13));
            vec3 perturb = (coarse * aaCoarse + fine * (0.55 * aaFine)) * (baseFade * density);
            clearcoatNormal = normalize(clearcoatNormal + perturb);
          }
        }
        #endif`
      );
    material.userData.flakeShader = shader;
  };
  material.customProgramCacheKey = () => 'hr-clearcoat-flakes';
  material.needsUpdate = true;
  return material;
}

/**
 * Adds back-lit translucency to a foliage material (instanced or not).
 */
export function applyLeafTranslucency(material, { strength = 1 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = advancedUniforms.uSunDir;
    shader.uniforms.uSunColor = advancedUniforms.uSunColor;
    shader.uniforms.uSunEnergy = advancedUniforms.uSunEnergy;
    shader.uniforms.uLeafTranslucency = advancedUniforms.uLeafTranslucency;
    shader.uniforms.uLeafStrength = { value: strength };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLeafWorld;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          vec4 leafLocal = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            leafLocal = instanceMatrix * leafLocal;
          #endif
          vLeafWorld = (modelMatrix * leafLocal).xyz;
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vLeafWorld;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform float uSunEnergy;
        uniform float uLeafTranslucency;
        uniform float uLeafStrength;`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
          float leafAmount = uLeafTranslucency * uLeafStrength * uSunEnergy;
          if (leafAmount > 0.001) {
            vec3 leafV = normalize(cameraPosition - vLeafWorld);
            vec3 leafL = normalize(uSunDir);
            // Forward scattering: brightest when the sun sits behind the
            // canopy from the viewer's point of view.
            float toward = saturate(dot(-leafV, leafL));
            float through = pow(toward, 2.6) * 0.85 + pow(toward, 8.0) * 0.5;
            // Thin-leaf wrap: light bleeding around the silhouette.
            float wrap = saturate(dot(-leafL, -leafV) * 0.5 + 0.5);
            outgoingLight += diffuseColor.rgb * uSunColor * leafAmount * (through + wrap * wrap * 0.16);
          }
        }
        #include <opaque_fragment>`
      );
    material.userData.leafShader = shader;
  };
  material.customProgramCacheKey = () => 'hr-leaf-translucency';
  material.needsUpdate = true;
  return material;
}

/**
 * Steep parallax occlusion mapping for the asphalt. `heightMap` is a tileable
 * grayscale canvas texture where white = top of the surface.
 */
export function applyParallaxOcclusion(material, heightMap, { depth = 0.0075 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.tHeightMap = { value: heightMap };
    shader.uniforms.uPomStrength = advancedUniforms.uPomStrength;
    shader.uniforms.uPomSteps = advancedUniforms.uPomSteps;
    shader.uniforms.uPomDepth = { value: depth };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tHeightMap;
        uniform float uPomStrength;
        uniform float uPomSteps;
        uniform float uPomDepth;`
      )
      .replace(
        '#include <map_fragment>',
        `#if defined( USE_MAP ) && defined( USE_UV )
        if (uPomStrength > 0.001 && uPomSteps >= 1.0) {
          // Tangent frame reconstructed from screen-space derivatives, so the
          // road needs no precomputed tangents.
          vec3 pomP = -vViewPosition;
          vec3 dPdx = dFdx(pomP);
          vec3 dPdy = dFdy(pomP);
          vec2 dUdx = dFdx(vMapUv);
          vec2 dUdy = dFdy(vMapUv);
          float det = dUdx.x * dUdy.y - dUdx.y * dUdy.x;
          if (abs(det) > 1e-10) {
            float detSign = det >= 0.0 ? 1.0 : -1.0;
            vec3 T = (dPdx * dUdy.y - dPdy * dUdx.y) * detSign;
            vec3 B = (dPdy * dUdx.x - dPdx * dUdy.x) * detSign;
            float tl = length(T);
            float bl = length(B);
            T = tl > 1e-8 ? T / tl : vec3(1.0, 0.0, 0.0);
            B = bl > 1e-8 ? B / bl : vec3(0.0, 0.0, 1.0);
            vec3 V = normalize(vViewPosition);
            vec2 vxy = vec2(dot(V, T), dot(V, B));
            float vxyLenSq = min(dot(vxy, vxy), 1.0);
            float vz = sqrt(max(0.06, 1.0 - vxyLenSq));
            // Fade POM softly on distant road fragments to avoid horizon swimming.
            float pomDistFade = 1.0 - smoothstep(18.0, 65.0, length(vViewPosition));
            float effectiveStrength = uPomStrength * pomDistFade;
            if (effectiveStrength > 0.001) {
              float steps = max(uPomSteps, 1.0);
              vec2 delta = (vxy / vz) * (uPomDepth * effectiveStrength / steps);
              vec2 pomUv = vMapUv;
              vec2 prevUv = pomUv;
              float depth = 0.0;
              float prevDepth = 0.0;
              float layer = 1.0 - texture2D(tHeightMap, pomUv).r;
              float prevLayer = layer;
              float invSteps = 1.0 / steps;
              for (int i = 0; i < 16; i++) {
                if (float(i) >= steps || depth >= layer) break;
                prevUv = pomUv;
                prevDepth = depth;
                prevLayer = layer;
                pomUv -= delta;
                depth += invSteps;
                layer = 1.0 - texture2D(tHeightMap, pomUv).r;
              }
              // Linear occlusion refinement only when a surface crossing occurred.
              vec2 refinedUv = pomUv;
              if (depth >= layer) {
                float afterD = layer - depth;
                float beforeD = prevLayer - prevDepth;
                float denom = afterD - beforeD;
                float weight = abs(denom) > 1e-5 ? clamp(afterD / denom, 0.0, 1.0) : 0.0;
                refinedUv = mix(pomUv, prevUv, weight);
              }
              // Clamp total UV offset (without clamping repeating road UVs).
              float maxShift = uPomDepth * effectiveStrength * 2.5;
              vec2 shift = clamp(vMapUv - refinedUv, vec2(-maxShift), vec2(maxShift));
              vMapUv = vMapUv - shift;
            }
          }
        }
        #endif
        #include <map_fragment>`
      );
    material.userData.pomShader = shader;
  };
  material.customProgramCacheKey = () => 'hr-asphalt-pom';
  material.needsUpdate = true;
  return material;
}

/**
 * Tileable asphalt height map: fine aggregate speckle plus a few sealed cracks.
 */
export function createAsphaltHeightTexture(random = Math.random, size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  // Coarse value-noise lattice, wrapping at the tile edge.
  const lattice = 16;
  const grid = new Float32Array(lattice * lattice);
  for (let i = 0; i < grid.length; i++) grid[i] = random();
  const sample = (x, y) => {
    const gx = (x / size) * lattice;
    const gy = (y / size) * lattice;
    const x0 = Math.floor(gx) % lattice;
    const y0 = Math.floor(gy) % lattice;
    const x1 = (x0 + 1) % lattice;
    const y1 = (y0 + 1) % lattice;
    const fx = gx - Math.floor(gx);
    const fy = gy - Math.floor(gy);
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = grid[y0 * lattice + x0] + (grid[y0 * lattice + x1] - grid[y0 * lattice + x0]) * sx;
    const b = grid[y1 * lattice + x0] + (grid[y1 * lattice + x1] - grid[y1 * lattice + x0]) * sx;
    return a + (b - a) * sy;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      // Aggregate bump + smooth undulation; sealed cracks are carved below.
      const aggregate = random() * 0.22;
      const undulation = sample(x, y) * 0.35;
      const value = Math.max(0, Math.min(1, 0.62 + undulation * 0.55 + aggregate - 0.22));
      const c = Math.round(value * 255);
      data[i] = c;
      data[i + 1] = c;
      data[i + 2] = c;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // A couple of dark sealed cracks (low height = deep groove).
  ctx.strokeStyle = 'rgba(20,20,20,0.85)';
  ctx.lineWidth = 2.2;
  for (let k = 0; k < 3; k++) {
    ctx.beginPath();
    let cx = random() * size;
    let cy = random() * size;
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 9; s++) {
      cx += (random() - 0.5) * 34;
      cy += 12 + random() * 14;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
