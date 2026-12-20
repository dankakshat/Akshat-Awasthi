import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectAttribute,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import * as THREE from 'three';
import { TierConfig } from './QualityManager';
import { damp } from '../utils/math';

export interface PostFrameParams {
  elapsed: number;
  delta: number;
  scrollVelocity: number;
  portalFlash: number;
  sunScreenPos: THREE.Vector2;
  sunVisibility: number; // 0..1 when sun is in front of camera
  portalScreenPos: THREE.Vector2;
  portalVisibility: number;
  doorScreenPos: THREE.Vector2;
  doorVisibility: number;
  focusDistance: number;
  fStop: number; // e.g., 2.8 hero, 4.0 slabs
  cameraSpeed: number;
  chamberMix: number;
  sunColor: THREE.Color;
  skyScatterColor: THREE.Color;
  reducedMotion: boolean;
  sceneBrightnessHint: number; // smooth analytic fallback (0.08 chamber .. 0.68 sunlit snow)
  exposureBiasEV: number;
}

/**
 * Per-pixel depth-reconstructed motion blur (180° shutter equivalent).
 * Runs in HDR linear space before DOF & bloom; skipped smoothly when camera is still.
 */
class VelocityMotionBlurEffect extends Effect {
  public prevViewProj = new THREE.Matrix4();
  public invViewProj = new THREE.Matrix4();

  constructor(blueNoiseTex: THREE.Texture) {
    super(
      'VelocityMotionBlurEffect',
      /* glsl */ `
      uniform mat4 uPrevViewProj;
      uniform mat4 uInvViewProj;
      uniform float uShutter;
      uniform float uStrength;
      uniform int uSamples;
      uniform vec2 uResolution;
      uniform sampler2D uBlueNoise;
      uniform float uTime;

      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        if (uStrength < 0.001 || depth >= 0.9999) {
          outputColor = inputColor;
          return;
        }

        // Reconstruct world position from depth buffer
        vec4 clipPos = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 worldPos = uInvViewProj * clipPos;
        worldPos /= max(worldPos.w, 0.0001);

        // Project into previous frame clip space
        vec4 prevClip = uPrevViewProj * worldPos;
        vec2 prevUv = (prevClip.xy / max(prevClip.w, 0.0001)) * 0.5 + 0.5;

        // 180-degree shutter: half per-frame velocity
        vec2 vel = (uv - prevUv) * uShutter * uStrength;

        // Clamp blur vector to 24 px max to eliminate ghosting on rapid cuts
        vec2 maxVel = vec2(24.0) / max(uResolution, vec2(1.0));
        float vLen = length(vel);
        float maxLen = length(maxVel);
        if (vLen > maxLen) {
          vel = vel * (maxLen / vLen);
        }

        if (length(vel * uResolution) < 0.65) {
          outputColor = inputColor;
          return;
        }

        float jitter = texture2D(uBlueNoise, (uv * uResolution) / 64.0 + fract(uTime * 13.7)).r - 0.5;
        vec3 acc = vec3(0.0);
        float total = 0.0;
        float invCount = 1.0 / float(uSamples);

        for (int i = 0; i < 12; i++) {
          if (i >= uSamples) break;
          float t = (float(i) + 0.5 + jitter) * invCount - 0.5;
          vec2 sUv = clamp(uv + vel * t, vec2(0.001), vec2(0.999));
          float w = 1.0 - abs(t) * 0.4;
          acc += texture2D(inputBuffer, sUv).rgb * w;
          total += w;
        }

        outputColor = vec4(acc / max(total, 0.001), inputColor.a);
      }
      `,
      {
        attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform<unknown>>([
          ['uPrevViewProj', new THREE.Uniform(new THREE.Matrix4())],
          ['uInvViewProj', new THREE.Uniform(new THREE.Matrix4())],
          ['uShutter', new THREE.Uniform(0.5)],
          ['uStrength', new THREE.Uniform(0.0)],
          ['uSamples', new THREE.Uniform(10)],
          ['uResolution', new THREE.Uniform(new THREE.Vector2(1280, 720))],
          ['uBlueNoise', new THREE.Uniform(blueNoiseTex)],
          ['uTime', new THREE.Uniform(0)],
        ]),
      }
    );
    this.prevViewProj = this.uniforms.get('uPrevViewProj')!.value as THREE.Matrix4;
    this.invViewProj = this.uniforms.get('uInvViewProj')!.value as THREE.Matrix4;
  }
}

/**
 * Physically sized gather bokeh Depth of Field (36mm full-frame sensor model).
 * Highlight-weighted so bright snow motes and glints blossom into soft discs.
 */
class PhysicalBokehDofEffect extends Effect {
  constructor(blueNoiseTex: THREE.Texture) {
    super(
      'PhysicalBokehDofEffect',
      /* glsl */ `
      uniform float uFocusDist;
      uniform float uFocalLength; // meters (derived from FOV & 36mm sensor)
      uniform float uFStop;
      uniform float uNear;
      uniform float uFar;
      uniform float uEnabled;
      uniform vec2 uResolution;
      uniform sampler2D uBlueNoise;

      float linearizeDepth(float d) {
        float z = d * 2.0 - 1.0;
        return (2.0 * uNear * uFar) / max(uFar + uNear - z * (uFar - uNear), 0.0001);
      }

      float computeCoc(float dist) {
        // Scaled thin-lens CoC (capped gently for filmic readability)
        float aperture = uFocalLength / max(uFStop, 1.4);
        float coc = abs(dist - uFocusDist) / max(dist * uFocusDist, 0.01) * aperture * 6.8;
        return clamp(coc, 0.0, 1.0);
      }

      void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
        if (uEnabled < 0.5) {
          outputColor = inputColor;
          return;
        }

        float centerDist = linearizeDepth(depth);
        float centerCoc = computeCoc(centerDist);
        if (centerCoc < 0.045) {
          outputColor = inputColor;
          return;
        }

        float aspect = uResolution.x / max(uResolution.y, 1.0);
        float maxRadius = 0.0085 * centerCoc;
        float angleOffset = texture2D(uBlueNoise, (uv * uResolution) / 64.0).g * 6.283185;

        // 16-tap golden-angle Vogel disk gather with highlight weighting
        const float GOLDEN_ANGLE = 2.39996323;
        vec3 acc = inputColor.rgb;
        float totalW = 1.0;

        for (int i = 1; i <= 16; i++) {
          float fi = float(i);
          float r = sqrt(fi / 16.0) * maxRadius;
          float a = fi * GOLDEN_ANGLE + angleOffset;
          vec2 offset = vec2(cos(a) / aspect, sin(a)) * r;
          vec2 sUv = clamp(uv + offset, vec2(0.001), vec2(0.999));

          vec3 col = texture2D(inputBuffer, sUv).rgb;
          float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
          // Weight highlights higher so out-of-focus snow sparkles form soft bokeh discs
          float highlightW = 1.0 + smoothstep(0.75, 2.2, lum) * 2.4;
          float w = highlightW;
          acc += col * w;
          totalW += w;
        }

        vec3 blurred = acc / max(totalW, 0.001);
        outputColor = vec4(mix(inputColor.rgb, blurred, smoothstep(0.045, 0.45, centerCoc)), inputColor.a);
      }
      `,
      {
        attributes: EffectAttribute.CONVOLUTION | EffectAttribute.DEPTH,
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform<unknown>>([
          ['uFocusDist', new THREE.Uniform(10.0)],
          ['uFocalLength', new THREE.Uniform(0.043)],
          ['uFStop', new THREE.Uniform(2.8)],
          ['uNear', new THREE.Uniform(0.1)],
          ['uFar', new THREE.Uniform(480.0)],
          ['uEnabled', new THREE.Uniform(1.0)],
          ['uResolution', new THREE.Uniform(new THREE.Vector2(1280, 720))],
          ['uBlueNoise', new THREE.Uniform(blueNoiseTex)],
        ]),
      }
    );
  }
}

/**
 * Pre-tonemap linear HDR optics:
 * - Screen-space volumetric light shafts (sun / igloo doorway / portal collar)
 * - Auto-exposure gain scalar
 * - Subtle warm halation around highlights + circular sun glare + lens dirt
 * - Physically motivated cos^4 vignette
 */
class PreToneOpticsEffect extends Effect {
  constructor(lensDirtTex: THREE.Texture, blueNoiseTex: THREE.Texture) {
    super(
      'PreToneOpticsEffect',
      /* glsl */ `
      uniform float uExposure;
      uniform float uVolumetricMode; // 0 = off, 1 = screen shafts, 2 = rich raymarch-feel shafts
      uniform vec2 uSunScreen;
      uniform float uSunVis;
      uniform vec2 uDoorScreen;
      uniform float uDoorVis;
      uniform vec2 uPortalScreen;
      uniform float uPortalVis;
      uniform vec3 uSunColor;
      uniform float uPortalFlash;
      uniform float uChamberMix;
      uniform sampler2D uLensDirt;
      uniform sampler2D uBlueNoise;
      uniform vec2 uResolution;
      uniform float uReducedMotion;

      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 col = inputColor.rgb;

        // 1. Volumetric light shafts (sun + igloo doorway + portal collar)
        if (uVolumetricMode > 0.5) {
          float jitter = texture2D(uBlueNoise, (uv * uResolution) / 64.0).r;
          int steps = uVolumetricMode > 1.5 ? 20 : 12;
          float invSteps = 1.0 / float(steps);

          // Sun shafts in open alpine sky
          if (uSunVis > 0.01 && uChamberMix < 0.85) {
            vec2 delta = (uv - uSunScreen) * 0.42 * invSteps;
            vec2 sUv = uv - delta * jitter;
            float rays = 0.0;
            float decay = 1.0;
            for (int i = 0; i < 20; i++) {
              if (i >= steps) break;
              sUv -= delta;
              vec3 sc = texture2D(inputBuffer, clamp(sUv, vec2(0.001), vec2(0.999))).rgb;
              float lum = dot(sc, vec3(0.2126, 0.7152, 0.0722));
              rays += smoothstep(0.92, 2.2, lum) * decay;
              decay *= 0.93;
            }
            col += uSunColor * rays * invSteps * 0.24 * uSunVis * (1.0 - uChamberMix);
          }

          // Doorway volumetric light leak on Act I
          if (uDoorVis > 0.01 && uChamberMix < 0.25) {
            vec2 dVec = uv - uDoorScreen;
            float dDist = length(dVec);
            float cone = exp(-dDist * 4.2) * (1.0 - uChamberMix * 4.0);
            col += vec3(0.95, 0.92, 0.88) * cone * 0.065 * uDoorVis;
          }

          // Portal collar god-rays
          if (uPortalVis > 0.01) {
            vec2 delta = (uv - uPortalScreen) * 0.35 * invSteps;
            vec2 sUv = uv - delta * jitter;
            float pRays = 0.0;
            float decay = 1.0;
            for (int i = 0; i < 20; i++) {
              if (i >= steps) break;
              sUv -= delta;
              vec3 sc = texture2D(inputBuffer, clamp(sUv, vec2(0.001), vec2(0.999))).rgb;
              float lum = dot(sc, vec3(0.2126, 0.7152, 0.0722));
              pRays += smoothstep(0.85, 2.0, lum) * decay;
              decay *= 0.92;
            }
            col += vec3(0.85, 0.92, 1.0) * pRays * invSteps * 0.32 * uPortalVis;
          }
        }

        // 2. Subtle circular sun glare + halation + procedural lens dirt
        float aspect = uResolution.x / max(uResolution.y, 1.0);
        if (uSunVis > 0.01 && uChamberMix < 0.8) {
          vec2 dSun = uv - uSunScreen;
          dSun.x *= aspect;
          float sDist = length(dSun);
          float glare = exp(-sDist * 5.2) * 0.22 + exp(-sDist * 18.0) * 0.45;
          float dirt = texture2D(uLensDirt, uv).r;
          col += uSunColor * (glare + dirt * exp(-sDist * 2.2) * 0.22) * uSunVis * (1.0 - uChamberMix);
        }

        // Halation: warm subtle bleed around bright HDR edges
        float cLum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        if (cLum > 0.72) {
          vec2 off = vec2(2.2) / max(uResolution, vec2(1.0));
          float hSum =
            dot(texture2D(inputBuffer, clamp(uv + vec2(off.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.2126, 0.7152, 0.0722)) +
            dot(texture2D(inputBuffer, clamp(uv - vec2(off.x, 0.0), vec2(0.001), vec2(0.999))).rgb, vec3(0.2126, 0.7152, 0.0722)) +
            dot(texture2D(inputBuffer, clamp(uv + vec2(0.0, off.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.2126, 0.7152, 0.0722)) +
            dot(texture2D(inputBuffer, clamp(uv - vec2(0.0, off.y), vec2(0.001), vec2(0.999))).rgb, vec3(0.2126, 0.7152, 0.0722));
          float hal = smoothstep(0.95, 2.5, hSum * 0.25);
          float dirtM = texture2D(uLensDirt, uv).r;
          col += vec3(1.0, 0.36, 0.14) * hal * 0.045 + col * dirtM * hal * 0.06;
        }

        // Restrained portal transition flash (disabled under prefers-reduced-motion)
        if (uReducedMotion < 0.5 && uPortalFlash > 0.001) {
          col += vec3(0.92, 0.96, 1.0) * min(uPortalFlash, 0.35) * 0.26;
        }

        // Apply auto-exposure gain in linear HDR space
        col *= uExposure;

        // Physically based cos^4 natural vignetting
        vec2 cUv = uv - vec2(0.5);
        cUv.x *= aspect * 0.62;
        cUv.y *= 0.62;
        float r2 = dot(cUv, cUv);
        float cosTheta = inversesqrt(1.0 + r2);
        float cos4 = cosTheta * cosTheta * cosTheta * cosTheta;
        col *= mix(0.68, 1.0, cos4);

        outputColor = vec4(max(col, vec3(0.0)), inputColor.a);
      }
      `,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform<unknown>>([
          ['uExposure', new THREE.Uniform(1.0)],
          ['uVolumetricMode', new THREE.Uniform(2.0)],
          ['uSunScreen', new THREE.Uniform(new THREE.Vector2(0.5, 0.8))],
          ['uSunVis', new THREE.Uniform(0.0)],
          ['uDoorScreen', new THREE.Uniform(new THREE.Vector2(0.55, 0.45))],
          ['uDoorVis', new THREE.Uniform(0.0)],
          ['uPortalScreen', new THREE.Uniform(new THREE.Vector2(0.5, 0.5))],
          ['uPortalVis', new THREE.Uniform(0.0)],
          ['uSunColor', new THREE.Uniform(new THREE.Color('#fff2de'))],
          ['uPortalFlash', new THREE.Uniform(0.0)],
          ['uChamberMix', new THREE.Uniform(0.0)],
          ['uLensDirt', new THREE.Uniform(lensDirtTex)],
          ['uBlueNoise', new THREE.Uniform(blueNoiseTex)],
          ['uResolution', new THREE.Uniform(new THREE.Vector2(1280, 720))],
          ['uReducedMotion', new THREE.Uniform(0.0)],
        ]),
      }
    );
  }
}

/**
 * Display-referred final pass (runs AFTER AgX tone mapping!):
 * - Radial chromatic aberration (0.0008..0.0014 + subtle motion impulse)
 * - Luminance-dependent 24 Hz film grain (0.035 shadows -> 0.008 highlights, slightly colored)
 * - 1/255 blue-noise dither to eliminate banding in smooth sky and fog gradients
 */
class PostToneDisplayEffect extends Effect {
  constructor(blueNoiseTex: THREE.Texture) {
    super(
      'PostToneDisplayEffect',
      /* glsl */ `
      uniform float uAberration;
      uniform float uGrainTime;
      uniform float uGrainScale;
      uniform vec2 uResolution;
      uniform sampler2D uBlueNoise;

      vec3 linToSrgb(vec3 c) {
        vec3 lo = c * 12.92;
        vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
        return mix(lo, hi, step(vec3(0.0031308), c));
      }

      vec3 srgbToLin(vec3 c) {
        vec3 lo = c / 12.92;
        vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
        return mix(lo, hi, step(vec3(0.04045), c));
      }

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        // Chromatic aberration in display-referred image growing radially from center
        vec2 dir = uv - vec2(0.5);
        float dist = length(dir);
        vec2 off = dir * dist * uAberration;

        vec3 rgb;
        if (uAberration > 0.0001) {
          rgb.r = texture2D(inputBuffer, clamp(uv + off, vec2(0.001), vec2(0.999))).r;
          rgb.g = inputColor.g;
          rgb.b = texture2D(inputBuffer, clamp(uv - off, vec2(0.001), vec2(0.999))).b;
        } else {
          rgb = inputColor.rgb;
        }

        // Convert to display-referred sRGB for physically authentic film grain + dither
        vec3 srgb = linToSrgb(clamp(rgb, vec3(0.0), vec3(1.0)));
        float luma = dot(srgb, vec3(0.2126, 0.7152, 0.0722));

        // 24 Hz temporally stepping luminance-dependent slightly colored sensor grain
        float grainAmp = mix(0.032, 0.007, smoothstep(0.06, 0.88, luma)) * uGrainScale;
        vec2 gCoord = floor(uv * uResolution) + vec2(uGrainTime * 173.1, uGrainTime * 297.7);
        float gR = hash12(gCoord + vec2(0.0, 0.0)) - 0.5;
        float gG = hash12(gCoord + vec2(19.3, 41.7)) - 0.5;
        float gB = hash12(gCoord + vec2(57.1, 13.9)) - 0.5;
        vec3 grain = mix(vec3(gG), vec3(gR, gG, gB), 0.35) * grainAmp;

        // 1/255 blue-noise dither kills sky/fog 8-bit quantization banding
        float bn = texture2D(uBlueNoise, (uv * uResolution) / 64.0).r - 0.5;
        vec3 dither = vec3(bn / 255.0);

        srgb = clamp(srgb + grain + dither, vec3(0.0), vec3(1.0));
        outputColor = vec4(srgbToLin(srgb), inputColor.a);
      }
      `,
      {
        attributes: EffectAttribute.CONVOLUTION,
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map<string, THREE.Uniform<unknown>>([
          ['uAberration', new THREE.Uniform(0.0011)],
          ['uGrainTime', new THREE.Uniform(0.0)],
          ['uGrainScale', new THREE.Uniform(1.0)],
          ['uResolution', new THREE.Uniform(new THREE.Vector2(1280, 720))],
          ['uBlueNoise', new THREE.Uniform(blueNoiseTex)],
        ]),
      }
    );
  }
}

/**
 * Full cinematic post-processing pipeline using pmndrs `postprocessing` + `N8AO`:
 * Scene (HalfFloat HDR + MSAA4) -> N8AO -> MotionBlur -> Gather Bokeh DOF ->
 * Bloom (mipmapBlur) -> PreTone Optics (Volumetrics/Halation/Glare/Dirt/Exposure/cos4 Vignette) ->
 * AgX Tone Mapping -> Display-referred Chromatic Aberration + 24Hz Luminance Grain + Blue-Noise Dither.
 */
export class PostProcessPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly n8aoPass: N8AOPostPass;
  private readonly motionBlurEffect: VelocityMotionBlurEffect;
  private readonly dofEffect: PhysicalBokehDofEffect;
  private readonly bloomEffect: BloomEffect;
  private readonly smaaEffect: SMAAEffect;
  private readonly opticsEffect: PreToneOpticsEffect;
  private readonly toneMappingEffect: ToneMappingEffect;
  private readonly displayEffect: PostToneDisplayEffect;

  private readonly motionPass: EffectPass;
  private readonly dofPass: EffectPass;
  private readonly bloomSmaaPass: EffectPass;
  private readonly preTonePass: EffectPass;
  private readonly displayPass: EffectPass;

  private currentConfig: TierConfig;
  private diveImpulse = 0;
  private adaptedExposure = 1.0;
  private grainAccum = 0;
  private grainFrame = 0;
  private prevFlash = 0;
  private readonly tmpMat = new THREE.Matrix4();
  private hasPrevMatrix = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number,
    blueNoiseTex: THREE.Texture,
    lensDirtTex: THREE.Texture,
    initialConfig: TierConfig
  ) {
    this.renderer = renderer;
    this.camera = camera;
    this.currentConfig = initialConfig;

    // pmndrs EffectComposer handles tone mapping & output encoding
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: initialConfig.aa === 'msaa4' ? 4 : 0,
      depthBuffer: true,
    });

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.n8aoPass = new N8AOPostPass(scene, camera, width, height);
    this.n8aoPass.configuration.aoRadius = 0.65;
    this.n8aoPass.configuration.distanceFalloff = 1.0;
    this.n8aoPass.configuration.intensity = 1.45;
    this.n8aoPass.configuration.denoiseRadius = 10;
    this.n8aoPass.configuration.color = new THREE.Color('#131b26');
    this.n8aoPass.configuration.gammaCorrection = false;
    this.n8aoPass.autosetGamma = false;
    this.composer.addPass(this.n8aoPass);

    this.motionBlurEffect = new VelocityMotionBlurEffect(blueNoiseTex);
    this.motionPass = new EffectPass(camera, this.motionBlurEffect);
    this.composer.addPass(this.motionPass);

    this.dofEffect = new PhysicalBokehDofEffect(blueNoiseTex);
    this.dofPass = new EffectPass(camera, this.dofEffect);
    this.composer.addPass(this.dofPass);

    this.bloomEffect = new BloomEffect({
      blendFunction: BlendFunction.ADD,
      mipmapBlur: true,
      luminanceThreshold: 1.04,
      luminanceSmoothing: 0.14,
      intensity: 0.34,
      radius: 0.68,
    });

    this.smaaEffect = new SMAAEffect({ preset: SMAAPreset.HIGH });
    this.bloomSmaaPass = new EffectPass(camera, this.bloomEffect, this.smaaEffect);
    this.composer.addPass(this.bloomSmaaPass);

    this.opticsEffect = new PreToneOpticsEffect(lensDirtTex, blueNoiseTex);
    this.toneMappingEffect = new ToneMappingEffect({
      mode: ToneMappingMode.AGX,
    });
    this.preTonePass = new EffectPass(camera, this.opticsEffect, this.toneMappingEffect);
    this.composer.addPass(this.preTonePass);

    this.displayEffect = new PostToneDisplayEffect(blueNoiseTex);
    this.displayPass = new EffectPass(camera, this.displayEffect);
    this.composer.addPass(this.displayPass);

    this.setSize(width, height);
    this.applyQuality(initialConfig, false);
  }

  public getCurrentExposureEV(): number {
    return Math.log2(Math.max(this.adaptedExposure, 0.05));
  }

  public applyQuality(config: TierConfig, reducedMotion: boolean): void {
    this.currentConfig = config;

    // Update MSAA sample count live (recreates internal composer RT cleanly only on change)
    const targetSamples = config.aa === 'msaa4' ? 4 : 0;
    if (this.composer.multisampling !== targetSamples) {
      this.composer.multisampling = targetSamples;
    }

    // N8AO
    if (config.ao === 'off') {
      this.n8aoPass.enabled = false;
    } else {
      this.n8aoPass.enabled = true;
      this.n8aoPass.configuration.halfRes = config.ao === 'half';
      this.n8aoPass.setQualityMode(config.ao === 'full' ? 'Medium' : 'Performance');
    }

    // Motion blur
    const mbActive = config.motionBlur !== 'off' && !reducedMotion;
    this.motionPass.enabled = mbActive;
    const mbSamples = this.motionBlurEffect.uniforms.get('uSamples')!;
    mbSamples.value = config.motionBlur === 'full' ? 12 : 8;

    // Depth of Field
    this.dofPass.enabled = config.dof;
    this.dofEffect.uniforms.get('uEnabled')!.value = config.dof ? 1.0 : 0.0;

    // SMAA vs MSAA
    this.smaaEffect.blendMode.setBlendFunction(
      config.aa === 'smaa' ? BlendFunction.NORMAL : BlendFunction.SKIP
    );

    // Volumetrics
    const volMode =
      config.volumetrics === 'raymarch' ? 2.0 : config.volumetrics === 'screen' ? 1.0 : 0.0;
    this.opticsEffect.uniforms.get('uVolumetricMode')!.value = volMode;
    this.opticsEffect.uniforms.get('uReducedMotion')!.value = reducedMotion ? 1.0 : 0.0;
    this.displayEffect.uniforms.get('uGrainScale')!.value = reducedMotion ? 0.45 : 1.0;
  }

  public triggerDive(strength = 1.0): void {
    this.diveImpulse = Math.max(this.diveImpulse, strength);
  }

  public setSize(width: number, height: number): void {
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    this.composer.setSize(w, h, false);
    this.n8aoPass.setSize(w, h);

    const res = this.motionBlurEffect.uniforms.get('uResolution')!.value as THREE.Vector2;
    res.set(w, h);
    (this.dofEffect.uniforms.get('uResolution')!.value as THREE.Vector2).set(w, h);
    (this.opticsEffect.uniforms.get('uResolution')!.value as THREE.Vector2).set(w, h);
    (this.displayEffect.uniforms.get('uResolution')!.value as THREE.Vector2).set(w, h);
  }

  public render(params: PostFrameParams): void {
    const { delta } = params;
    this.diveImpulse = Math.max(0, this.diveImpulse - delta * 2.5);

    // Photosensitivity guard: clamp flash intensity & rate of change
    const targetFlash = params.reducedMotion ? 0 : Math.min(params.portalFlash, 0.35);
    const maxFlashStep = delta * 1.1;
    const flashDiff = targetFlash - this.prevFlash;
    const clampedFlash =
      this.prevFlash + THREE.MathUtils.clamp(flashDiff, -maxFlashStep, maxFlashStep);
    this.prevFlash = clampedFlash;

    // Auto-exposure with human-eye adaptation lag (1.2s bright->dark, 0.6s dark->bright)
    const desiredExposure = THREE.MathUtils.clamp(
      (0.42 / Math.max(params.sceneBrightnessHint, 0.08)) * Math.pow(2, params.exposureBiasEV),
      Math.pow(2, -1.2), // never crush snow
      Math.pow(2, 1.5) // lift dark chamber up to +1.5 EV
    );
    const goingDarker = desiredExposure > this.adaptedExposure; // scene got darker, raising exposure
    const adaptLambda = goingDarker ? 1.0 / 0.7 : 1.0 / 0.35; // ~1.2s / ~0.6s settle
    this.adaptedExposure = damp(this.adaptedExposure, desiredExposure, adaptLambda, delta);

    // Camera matrices for per-pixel motion blur
    this.camera.updateMatrixWorld();
    this.tmpMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    if (!this.hasPrevMatrix) {
      this.motionBlurEffect.prevViewProj.copy(this.tmpMat);
      this.hasPrevMatrix = true;
    }
    this.motionBlurEffect.invViewProj.copy(this.tmpMat).invert();

    const mbScale =
      this.currentConfig.motionBlur === 'full'
        ? 1.0
        : this.currentConfig.motionBlur === 'light'
          ? 0.65
          : 0.0;
    const speedGate = THREE.MathUtils.smoothstep(params.cameraSpeed, 0.45, 2.2);
    this.motionBlurEffect.uniforms.get('uStrength')!.value = params.reducedMotion
      ? 0.0
      : mbScale * speedGate;
    this.motionBlurEffect.uniforms.get('uTime')!.value = params.elapsed;

    // Physical lens focal length from 36mm full-frame sensor + vertical FOV
    const fovRad = THREE.MathUtils.degToRad(this.camera.fov);
    // 24mm vertical sensor height on 36x24mm full frame
    const focalLengthM = 0.012 / Math.tan(fovRad * 0.5);
    this.dofEffect.uniforms.get('uFocalLength')!.value = focalLengthM;
    this.dofEffect.uniforms.get('uFocusDist')!.value = params.focusDistance;
    this.dofEffect.uniforms.get('uFStop')!.value = params.fStop;
    this.dofEffect.uniforms.get('uNear')!.value = this.camera.near;
    this.dofEffect.uniforms.get('uFar')!.value = this.camera.far;

    // Restrained HDR bloom that wakes slightly for portal halo
    this.bloomEffect.intensity = 0.3 + clampedFlash * 0.55;
    this.bloomEffect.luminanceMaterial.threshold = THREE.MathUtils.lerp(1.04, 0.72, clampedFlash);

    // Pre-tonemap optics uniforms
    this.opticsEffect.uniforms.get('uExposure')!.value = this.adaptedExposure;
    (this.opticsEffect.uniforms.get('uSunScreen')!.value as THREE.Vector2).copy(params.sunScreenPos);
    this.opticsEffect.uniforms.get('uSunVis')!.value = params.sunVisibility;
    (this.opticsEffect.uniforms.get('uDoorScreen')!.value as THREE.Vector2).copy(params.doorScreenPos);
    this.opticsEffect.uniforms.get('uDoorVis')!.value = params.doorVisibility;
    (this.opticsEffect.uniforms.get('uPortalScreen')!.value as THREE.Vector2).copy(
      params.portalScreenPos
    );
    this.opticsEffect.uniforms.get('uPortalVis')!.value = params.portalVisibility;
    (this.opticsEffect.uniforms.get('uSunColor')!.value as THREE.Color).copy(params.sunColor);
    this.opticsEffect.uniforms.get('uPortalFlash')!.value = clampedFlash;
    this.opticsEffect.uniforms.get('uChamberMix')!.value = params.chamberMix;

    // 24 Hz film grain temporal step
    this.grainAccum += delta;
    if (this.grainAccum >= 1 / 24) {
      this.grainAccum %= 1 / 24;
      this.grainFrame = (this.grainFrame + 1) % 1000;
      this.displayEffect.uniforms.get('uGrainTime')!.value = this.grainFrame;
    }

    const speedAberration = params.reducedMotion
      ? 0
      : Math.min(Math.abs(params.scrollVelocity) * 0.018, 0.0028);
    const diveAberration = params.reducedMotion ? 0 : this.diveImpulse * 0.004;
    this.displayEffect.uniforms.get('uAberration')!.value =
      0.0009 + speedAberration + diveAberration;

    this.composer.render(delta);

    // Store current view-projection matrix for next frame's motion blur
    this.motionBlurEffect.prevViewProj.copy(this.tmpMat);
  }

  public dispose(): void {
    this.n8aoPass.dispose();
    this.composer.dispose();
  }
}
