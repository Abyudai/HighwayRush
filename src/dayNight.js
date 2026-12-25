import * as THREE from 'three';
import { clamp } from './utils.js';

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const SKY_STOPS = [
  { e: -1.0, c: 0x04070f },
  { e: -0.22, c: 0x0a1428 },
  { e: -0.04, c: 0x24365c },
  { e: 0.06, c: 0xd47a4c },
  { e: 0.2, c: 0x9dc4e2 },
  { e: 0.45, c: 0x5a9ad6 },
  { e: 1.0, c: 0x3f83c9 },
];

const _skyLerpColor = new THREE.Color();

function skyColorAt(elevation, target) {
  const stops = SKY_STOPS;
  if (elevation <= stops[0].e) return target.setHex(stops[0].c);
  if (elevation >= stops[stops.length - 1].e) return target.setHex(stops[stops.length - 1].c);
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (elevation >= a.e && elevation <= b.e) {
      const t = (elevation - a.e) / (b.e - a.e);
      return target.setHex(a.c).lerp(_skyLerpColor.setHex(b.c), t);
    }
  }
  return target.setHex(0x87ceeb);
}

// Cascaded directional shadow split definitions. The highway is a treadmill
// (the rider stays near z = 0 while the world scrolls past), so the splits are
// anchored in world space around the rider. That keeps texel density constant
// frame to frame, which is what stops shadow edges from swimming.
const SPLIT_NEAR = { centerZ: -11, radius: 27, share: 0.62, bias: -0.00022, normalBias: 0.026, softness: 2.0 };
const SPLIT_FAR = { share: 0.38, bias: -0.00055, normalBias: 0.055, softness: 3.0 };

export class DayNightCycle {
  constructor(scene, preset) {
    this.scene = scene;
    this.simulated = false;
    this.simHours = 9.5;
    this.hours = 9.5;
    this.nightFactor = 0;
    this.exposure = 0.98;

    scene.background = new THREE.Color(0x87ceeb);

    // --- Main (near) sun. A second, dimmer copy of the same sun handles the
    // far cascade; both contribute light so neither creates a brightness seam.
    this.sunLight = new THREE.DirectionalLight(0xffffff, 2.4);
    this.sunLight.castShadow = preset.shadows;
    this.sunLight.shadow.bias = SPLIT_NEAR.bias;
    this.sunLight.shadow.normalBias = SPLIT_NEAR.normalBias;
    this.sunLight.shadow.radius = SPLIT_NEAR.softness;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.sunFar = new THREE.DirectionalLight(0xffffff, 0);
    this.sunFar.castShadow = false;
    this.sunFar.shadow.bias = SPLIT_FAR.bias;
    this.sunFar.shadow.normalBias = SPLIT_FAR.normalBias;
    this.sunFar.shadow.radius = SPLIT_FAR.softness;
    scene.add(this.sunFar);
    scene.add(this.sunFar.target);

    this.moonLight = new THREE.DirectionalLight(0xa9c0ff, 0);
    scene.add(this.moonLight);
    scene.add(this.moonLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x4a5d3a, 1.2);
    scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight(0xffffff, 0.25);
    scene.add(this.ambientLight);

    this.skyColor = new THREE.Color();
    this.sunColor = new THREE.Color();
    this.golden = new THREE.Color(0xffa45c);
    this.noon = new THREE.Color(0xfff6e8);
    this.nightSkyTint = new THREE.Color(0xbcd4ff);
    this.nightGroundTint = new THREE.Color(0x16203a);
    this.sunDir = new THREE.Vector3(0.3, 0.8, -0.4).normalize();
    this._tmpRight = new THREE.Vector3();
    this._tmpUp = new THREE.Vector3();
    this._tmpWorldUp = new THREE.Vector3(0, 1, 0);
    this._tmpFallbackUp = new THREE.Vector3(0, 0, -1);
    this._tmpTarget = new THREE.Vector3();
    this._tmpZenithNight = new THREE.Color(0x030611);
    this._tmpGroundNight = new THREE.Color(0x04070e);

    this.shadowConfig = {
      enabled: !!preset.shadows,
      size: preset.shadowMapSize || 1024,
      cascades: preset.shadowCascades || 1,
      drawDistance: preset.drawDistance || 200,
    };
    this.shadowSplitInfo = { nearRadius: 27, farRadius: 0, cascades: 1 };

    this.buildSkyDome();
    this.buildStars();
    this.applyShadowConfig();
    this.update(0);
  }

  buildSkyDome() {
    const geometry = new THREE.SphereGeometry(300, 32, 20);
    this.skyUniforms = {
      uZenith: { value: new THREE.Color(0x2f6fbd) },
      uHorizon: { value: new THREE.Color(0x9cc6e6) },
      uGround: { value: new THREE.Color(0x1d2419) },
      uSunColor: { value: new THREE.Color(0xfff1d6) },
      uSunDir: { value: this.sunDir.clone() },
      uSunVisible: { value: 1 },
    };
    const material = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        uniform vec3 uGround;
        uniform vec3 uSunColor;
        uniform vec3 uSunDir;
        uniform float uSunVisible;
        void main() {
          vec3 dir = normalize(vDir);
          float h = dir.y;
          vec3 sky = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.52));
          // Warm horizon haze band, then ground colour below the horizon.
          float haze = exp(-abs(h) * 16.0);
          sky = mix(sky, uHorizon * 1.08 + vec3(0.02, 0.012, 0.0), haze * 0.32);
          sky = mix(sky, uGround, smoothstep(0.0, -0.14, h));
          // Sun disc and layered atmospheric glow.
          float sd = max(dot(dir, normalize(uSunDir)), 0.0);
          float glow = pow(sd, 900.0) * 3.2 + pow(sd, 48.0) * 0.34 + pow(sd, 6.0) * 0.11;
          sky += uSunColor * glow * uSunVisible;
          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.skyDome = new THREE.Mesh(geometry, material);
    this.skyDome.frustumCulled = false;
    this.skyDome.renderOrder = -100;
    this.scene.add(this.skyDome);
  }

  buildStars() {
    const count = 900;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 0.95 + 0.02);
      const r = 280;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const material = new THREE.PointsMaterial({
      color: 0xdbe8ff,
      size: 1.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    this.stars = new THREE.Points(geometry, material);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -90;
    this.scene.add(this.stars);
  }

  update(delta) {
    if (this.simulated) {
      // Two real minutes become one game day (120 s = 24 h).
      this.simHours = (this.simHours + delta * (24 / 120)) % 24;
      this.hours = this.simHours;
    } else {
      const now = new Date();
      this.hours = now.getHours() + now.getMinutes() / 60 + now.getSeconds() / 3600;
    }

    const angle = ((this.hours - 6) / 12) * Math.PI;
    const elevation = Math.sin(angle);
    const azimuth = Math.cos(angle);

    // The sun's arc is biased toward the road ahead (-Z) so low morning and
    // evening sun sits near the edges of the chase view, giving visible sun
    // glints, back-lit foliage and light shafts through roadside silhouettes.
    const sunDir = this.sunDir.set(
      azimuth * 120,
      Math.max(-25, elevation * 120),
      -150 + Math.cos(angle * 0.5) * 15
    ).normalize();

    const night = 1 - smoothstep(-0.12, 0.16, elevation);
    const dayLight = clamp((elevation + 0.02) / 0.4, 0, 1);
    this.nightFactor = night;
    this.exposure = 0.98 + night * 0.12;

    this.sunColor.copy(this.golden).lerp(this.noon, smoothstep(0.06, 0.34, elevation));
    this.sunLight.color.copy(this.sunColor);
    this.sunFar.color.copy(this.sunColor);
    this.moonLight.intensity = night * 0.6;

    this.hemiLight.intensity = 0.2 + dayLight * 1.45 + night * 0.32;
    this.hemiLight.color.copy(this.sunColor).lerp(this.nightSkyTint, night);
    this.hemiLight.groundColor.setHex(0x33442c).lerp(this.nightGroundTint, night);
    this.ambientLight.intensity = 0.07 + dayLight * 0.26 + night * 0.18;

    skyColorAt(elevation, this.skyColor);
    if (this.scene.background?.isColor) this.scene.background.copy(this.skyColor);
    if (this.scene.fog) this.scene.fog.color.copy(this.skyColor);

    // --- Sky dome colours (reuse pre-allocated scratch colours to avoid GC)
    const u = this.skyUniforms;
    u.uHorizon.value.copy(this.skyColor);
    const zenithDay = 0x2a67b4;
    u.uZenith.value.setHex(zenithDay).lerp(this._tmpZenithNight, night);
    // Pull the zenith a touch toward the horizon colour at dawn/dusk.
    u.uZenith.value.lerp(this.skyColor, 0.22 * (1 - smoothstep(0.05, 0.4, Math.abs(elevation))));
    u.uGround.value.setHex(0x1c2418).lerp(this._tmpGroundNight, night);
    u.uSunColor.value.copy(this.sunColor);
    u.uSunDir.value.copy(sunDir);
    u.uSunVisible.value = smoothstep(-0.1, 0.02, elevation);

    this.stars.material.opacity = night * 0.85;
    this.stars.rotation.y += delta * 0.002;

    // --- Sun lighting and shadow cameras for the active splits
    const cfg = this.shadowConfig;
    const two = cfg.enabled && cfg.cascades >= 2;
    const total = dayLight * 2.55;
    this.sunLight.intensity = total * (two ? SPLIT_NEAR.share : 1);
    this.sunFar.intensity = two ? total * SPLIT_FAR.share : 0;

    const split = this.shadowSplitInfo;
    this._snapShadowLight(
      this.sunLight,
      sunDir,
      SPLIT_NEAR.centerZ,
      SPLIT_NEAR.radius,
      190,
      split.nearMapSize || cfg.size
    );

    if (two) {
      this._snapShadowLight(
        this.sunFar,
        sunDir,
        split.farCenterZ,
        split.farRadius,
        220,
        split.farMapSize || Math.max(1024, Math.floor(cfg.size / 2))
      );
    }

    this.moonLight.position.set(
      -sunDir.x * 160,
      Math.max(45, -sunDir.y * 160),
      -sunDir.z * 160 - 30
    );
    this.moonLight.target.position.set(0, 0, -40);
  }

  // Reconfigures shadow quality. `cascades` = 1 (single map) or 2 (near+far).
  configureShadows({ enabled, size, cascades, drawDistance } = {}) {
    const cfg = this.shadowConfig;
    if (enabled !== undefined) cfg.enabled = !!enabled;
    if (size !== undefined) cfg.size = clamp(Math.round(size), 256, 4096);
    if (cascades !== undefined) cfg.cascades = cascades >= 2 ? 2 : 1;
    if (drawDistance !== undefined) cfg.drawDistance = drawDistance;
    this.applyShadowConfig();
  }

  applyShadowConfig() {
    const cfg = this.shadowConfig;
    const nearSize = cfg.size;
    const farSize = Math.max(1024, Math.floor(cfg.size / 2));

    // Near split
    this.sunLight.castShadow = cfg.enabled;
    this._setMapSize(this.sunLight, nearSize);
    this._setOrtho(this.sunLight, SPLIT_NEAR.radius, SPLIT_NEAR.centerZ, 420);
    this.sunLight.shadow.bias = SPLIT_NEAR.bias;
    this.sunLight.shadow.normalBias = SPLIT_NEAR.normalBias;
    this.sunLight.shadow.radius = SPLIT_NEAR.softness;

    // Far split
    const two = cfg.enabled && cfg.cascades >= 2;
    const farRadius = clamp(cfg.drawDistance * 0.4, 52, 128);
    const farCenterZ = -farRadius * 0.72;
    this.sunFar.castShadow = two;
    if (two) {
      this._setMapSize(this.sunFar, farSize);
    } else if (this.sunFar.shadow.map) {
      this.sunFar.shadow.map.dispose();
      this.sunFar.shadow.map = null;
    }
    this._setOrtho(this.sunFar, farRadius, farCenterZ, 460);
    this.sunFar.shadow.bias = SPLIT_FAR.bias;
    this.sunFar.shadow.normalBias = SPLIT_FAR.normalBias;
    this.sunFar.shadow.radius = SPLIT_FAR.softness;

    this.shadowSplitInfo = {
      cascades: two ? 2 : 1,
      nearRadius: SPLIT_NEAR.radius,
      nearCenterZ: SPLIT_NEAR.centerZ,
      farRadius: two ? farRadius : 0,
      farCenterZ,
      nearMapSize: nearSize,
      farMapSize: two ? farSize : 0,
    };
  }

  // Snaps a directional light's target onto its shadow-map texel grid in
  // light space to reduce shadow-edge shimmering as the sun angle changes.
  _snapShadowLight(light, sunDir, centerZ, radius, distance, mapSize) {
    const target = this._tmpTarget.set(0, 0, centerZ);
    const size = Math.max(1, mapSize);
    const texelSize = (radius * 2) / size;
    if (texelSize > 0) {
      const refUp = Math.abs(sunDir.y) > 0.99 ? this._tmpFallbackUp : this._tmpWorldUp;
      const right = this._tmpRight.crossVectors(refUp, sunDir).normalize();
      const up = this._tmpUp.crossVectors(sunDir, right);
      const u = Math.round(target.dot(right) / texelSize) * texelSize;
      const v = Math.round(target.dot(up) / texelSize) * texelSize;
      const w = target.dot(sunDir);
      target
        .copy(right).multiplyScalar(u)
        .addScaledVector(up, v)
        .addScaledVector(sunDir, w);
    }
    light.target.position.copy(target);
    light.position.copy(target).addScaledVector(sunDir, distance);
    light.target.updateMatrixWorld();
  }

  _setMapSize(light, size) {
    const maxSize = Math.min(4096, size);
    if (light.shadow.mapSize.x === maxSize && light.shadow.mapSize.y === maxSize) return;
    light.shadow.mapSize.set(maxSize, maxSize);
    if (light.shadow.map) {
      light.shadow.map.dispose();
      light.shadow.map = null;
    }
  }

  _setOrtho(light, radius, centerZ, far) {
    const cam = light.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 1;
    cam.far = far;
    cam.updateProjectionMatrix();
    light.target.position.set(0, 0, centerZ);
    light.target.updateMatrixWorld();
  }

  setSimulated(enabled) {
    this.simulated = enabled;
    if (enabled) this.simHours = this.hours;
  }

  setShadowSize(size) {
    this.configureShadows({ size });
  }

  setShadowRange(drawDistance) {
    this.configureShadows({ drawDistance });
  }

  setShadowsEnabled(enabled) {
    this.configureShadows({ enabled });
  }

  dispose() {
    this.skyDome?.geometry?.dispose();
    this.skyDome?.material?.dispose();
    this.stars?.geometry?.dispose();
    this.stars?.material?.dispose();
    if (this.scene) {
      this.scene.remove(this.stars, this.skyDome, this.sunLight, this.sunLight.target,
        this.sunFar, this.sunFar.target, this.moonLight, this.moonLight.target,
        this.hemiLight, this.ambientLight);
    }
    if (this.sunLight?.shadow?.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    if (this.sunFar?.shadow?.map) {
      this.sunFar.shadow.map.dispose();
      this.sunFar.shadow.map = null;
    }
    this.sunLight?.shadow?.dispose?.();
    this.sunFar?.shadow?.dispose?.();
    this.moonLight?.shadow?.dispose?.();
    this.sunLight?.dispose?.();
    this.sunFar?.dispose?.();
    this.moonLight?.dispose?.();
    this.hemiLight?.dispose?.();
    this.ambientLight?.dispose?.();
  }

  get night() {
    return this.nightFactor;
  }

  get hour() {
    return this.hours;
  }
}
