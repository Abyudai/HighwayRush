import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAPass } from 'three/addons/postprocessing/FXAAPass.js';
import { N8AOPass } from 'n8ao';
import { DISPLAY_SHADER, writeLiquidUniforms } from './liquidGlass.js';

// Tiered HDR post-processing pipeline.
//
//   scene (linear HDR)
//     -> N8AO ambient occlusion (Medium: half-res / High & Ultra: full-res)
//        ...or plain RenderPass on Low
//     -> UnrealBloom (subtle HDR highlight bloom)
//     -> OutputPass (ACES tone mapping + sRGB encode)
//     -> FXAA (Medium) or SMAA (High / Ultra)
//     -> Display pass: filmic grade, vignette, grain, and the screen-space
//        Liquid Glass shader for every registered DOM surface.
//
// The pipeline is rebuilt when the graphics preset changes (pass set changes)
// and resized with the window. If anything fails to initialise, the game falls
// back to direct renderer.render() so a driver/extension problem can never
// leave a black screen.
export class PostPipeline {
  constructor(renderer, scene, camera, preset) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.preset = preset;
    this.composer = null;
    this.active = false;
    this.error = null;
    this.passes = {};
    this.uniforms = null;
    this.liquid = { active: false, rects: [], blurScale: 1 };
    this.time = 0;
    this.night = 0;
    this._bufferSize = new THREE.Vector2();
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    this.dpr = renderer.getPixelRatio();
    try {
      this.build(preset);
      this.active = true;
    } catch (error) {
      this.error = error?.message || String(error);
      console.warn('[HighwayRush] Post-processing unavailable, using direct rendering:', error);
      this.teardown();
    }
  }

  build(preset) {
    const renderer = this.renderer;
    const size = renderer.getSize(new THREE.Vector2());
    const w = Math.max(1, size.x);
    const h = Math.max(1, size.y);
    this.width = w;
    this.height = h;

    const composer = new EffectComposer(renderer);
    this.composer = composer;
    const dpr = renderer.getPixelRatio();
    this.dpr = dpr;
    composer.setPixelRatio(dpr);
    const passes = {};

    // --- Ambient occlusion / beauty render
    if (preset.ao?.enabled) {
      const ao = new N8AOPass(this.scene, this.camera, w, h);
      const cfg = preset.ao;
      ao.configuration.aoSamples = cfg.aoSamples ?? 12;
      ao.configuration.denoiseSamples = cfg.denoiseSamples ?? 8;
      ao.configuration.denoiseRadius = cfg.denoiseRadius ?? 12;
      ao.configuration.distanceFalloff = cfg.distanceFalloff ?? 1.0;
      ao.configuration.intensity = cfg.intensity ?? 2.0;
      ao.configuration.aoRadius = cfg.aoRadius ?? 4.5;
      ao.configuration.halfRes = !!cfg.halfRes;
      ao.configuration.screenSpaceRadius = false;
      ao.configuration.gammaCorrection = false; // OutputPass handles tonemap/encode
      ao.configuration.autoRenderBeauty = true;
      ao.configuration.colorMultiply = true;
      ao.configuration.transparencyAware = false;
      composer.addPass(ao);
      passes.ao = ao;
    } else {
      const renderPass = new RenderPass(this.scene, this.camera);
      composer.addPass(renderPass);
      passes.render = renderPass;
    }

    // --- HDR bloom
    if (preset.bloom?.enabled) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        preset.bloom.strength ?? 0.2,
        preset.bloom.radius ?? 0.5,
        preset.bloom.threshold ?? 0.9
      );
      composer.addPass(bloom);
      passes.bloom = bloom;
    }

    // --- Tone mapping + colour space encoding
    const output = new OutputPass();
    composer.addPass(output);
    passes.output = output;

    // --- Anti-aliasing (post tonemap, display-referred)
    if (preset.aa === 'smaa') {
      const smaa = new SMAAPass();
      composer.addPass(smaa);
      passes.smaa = smaa;
    } else if (preset.aa === 'fxaa') {
      const fxaa = new FXAAPass();
      composer.addPass(fxaa);
      passes.fxaa = fxaa;
    }

    // --- Display finish + Liquid Glass (always last, renders to screen)
    const display = new ShaderPass(DISPLAY_SHADER);
    display.renderToScreen = true;
    composer.addPass(display);
    passes.display = display;

    composer.setPixelRatio(dpr);
    composer.setSize(w, h);

    this.passes = passes;
    this.uniforms = display.uniforms;
    this.preset = preset;

    this._applyGrade();
    this._applySize();
  }

  teardown() {
    const composer = this.composer;
    this.composer = null;
    this.uniforms = null;
    this.passes = {};
    if (composer) {
      for (const pass of composer.passes) {
        try { pass.dispose?.(); } catch { /* best effort */ }
      }
      composer.passes.length = 0;
      try { composer.dispose?.(); } catch { /* best effort */ }
    }
  }

  setPreset(preset) {
    if (preset === this.preset && this.active) return;
    this.teardown();
    this.preset = preset;
    try {
      this.build(preset);
      this.active = true;
      this.error = null;
    } catch (error) {
      this.error = error?.message || String(error);
      console.warn('[HighwayRush] Post-processing rebuild failed, using direct rendering:', error);
      this.teardown();
      this.active = false;
    }
  }

  setRenderer(renderer) {
    // Renderer is recreated when context antialiasing changes.
    this.renderer = renderer;
    if (!this.active) {
      try {
        this.build(this.preset);
        this.active = true;
      } catch (error) {
        this.error = error?.message || String(error);
        this.active = false;
      }
      return;
    }
    // EffectComposer keeps a renderer reference; rebuild on the new context.
    const preset = this.preset;
    this.teardown();
    try {
      this.build(preset);
      this.active = true;
    } catch (error) {
      this.error = error?.message || String(error);
      this.active = false;
    }
  }

  setSize(width, height) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    if (!this.active || !this.composer) return;
    const renderer = this.renderer;
    const dpr = renderer.getPixelRatio();
    this.dpr = dpr;
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(this.width, this.height);
    this._applySize();
  }

  _applySize() {
    if (!this.uniforms) return;
    const renderer = this.renderer;
    renderer.getDrawingBufferSize(this._bufferSize);
    const bw = Math.max(1, this._bufferSize.x);
    const bh = Math.max(1, this._bufferSize.y);
    this.uniforms.uResolution.value.set(bw, bh);
    this.uniforms.uDpr.value = Math.max(0.5, bw / Math.max(1, window.innerWidth || this.width));
    this.uniforms.uAspect.value = bw / Math.max(1, bh);
  }

  _applyGrade() {
    const u = this.uniforms;
    if (!u) return;
    const grade = this.preset.grade || {};
    const enabled = grade.enabled !== false;
    u.uGradeStrength.value = enabled ? (grade.strength ?? 1) : 0;
    u.uVignette.value = enabled ? (grade.vignette ?? 0.25) : 0;
    u.uGrain.value = enabled ? (grade.grain ?? 0.016) : 0;
    u.uSaturation.value = 1.05;
    u.uContrast.value = 1.045;
    // Advanced atmosphere effects scale with the quality preset.
    const adv = this.preset.advanced || {};
    u.uGodRays.value = adv.godRays ?? 0;
    u.uGodRaySamples.value = Math.max(1, Math.round(adv.godRaySamples ?? 8));
    u.uHaze.value = adv.heatHaze ?? 0;
  }

  /**
   * Per-frame atmosphere inputs from the simulation: sun position on screen,
   * visibility (above horizon + in front of camera), tint, fog density and
   * current speed factor for heat haze.
   */
  setAtmosphere({ sunScreenX, sunScreenY, sunVisible, sunTint, fogScatter, hazeSpeed }) {
    const u = this.uniforms;
    if (!u) return;
    if (sunScreenX !== undefined) u.uSunScreen.value.set(sunScreenX, sunScreenY);
    if (sunVisible !== undefined) u.uSunVisible.value = sunVisible;
    if (sunTint) u.uSunTint.value.copy(sunTint);
    if (fogScatter !== undefined) u.uFogScatter.value = fogScatter;
    if (hazeSpeed !== undefined) u.uHazeSpeed.value = hazeSpeed;
  }

  /** Called once per frame (or a few times a second) with registered DOM surfaces. */
  setLiquidState(active, rects, night = this.night) {
    this.liquid.active = !!active;
    this.liquid.rects = rects || [];
    this.night = night;
  }

  render(delta) {
    if (!this.active || !this.composer || !this.uniforms) return false;
    const u = this.uniforms;
    const preset = this.preset;
    const dt = Number.isFinite(delta) ? Math.max(0, Math.min(delta, 0.1)) : 0;
    this.time += dt;

    const liquidPreset = preset.liquid || { enabled: true, taps: 10, chromatic: 0.6, blurScale: 1 };
    const liquidOn = this.liquid.active && liquidPreset.enabled !== false;
    u.uTime.value = this.time;
    u.uNight.value = this.night;
    u.uLiquidStrength.value = liquidOn ? 1 : 0;
    if (liquidOn) {
      u.uLiquidTaps.value = Math.max(4, Math.min(24, Math.round(liquidPreset.taps ?? 10)));
      u.uLiquidChromatic.value = liquidPreset.chromatic ?? 0.6;
      writeLiquidUniforms(u, this.liquid.rects, u.uDpr.value, liquidPreset.blurScale ?? 1);
    } else {
      u.uLiquidCount.value = 0;
    }

    if (this.passes.bloom) {
      const bloom = preset.bloom || {};
      this.passes.bloom.strength = (bloom.strength ?? 0.2) * (1 + this.night * 0.65);
    }

    this.composer.render(dt);
    return true;
  }

  info() {
    return {
      active: this.active,
      error: this.error,
      ao: !!this.passes.ao,
      aoHalfRes: this.passes.ao ? !!this.preset.ao?.halfRes : false,
      aoSamples: this.passes.ao ? this.preset.ao?.aoSamples : 0,
      bloom: !!this.passes.bloom,
      aa: this.passes.smaa ? 'smaa' : this.passes.fxaa ? 'fxaa' : 'none',
      liquid: {
        strength: this.uniforms ? this.uniforms.uLiquidStrength.value : 0,
        count: this.uniforms ? this.uniforms.uLiquidCount.value : 0,
        taps: this.uniforms ? this.uniforms.uLiquidTaps.value : 0,
        chromatic: this.uniforms ? this.uniforms.uLiquidChromatic.value : 0,
      },
      advanced: {
        godRays: this.uniforms ? this.uniforms.uGodRays.value : 0,
        godRaySamples: this.uniforms ? this.uniforms.uGodRaySamples.value : 0,
        heatHaze: this.uniforms ? this.uniforms.uHaze.value : 0,
        sunVisible: this.uniforms ? this.uniforms.uSunVisible.value : 0,
      },
      passes: this.composer ? this.composer.passes.length : 0,
      size: this.composer ? [this.width, this.height, this.renderer.getPixelRatio()] : null,
    };
  }

  dispose() {
    this.teardown();
    this.active = false;
  }
}
