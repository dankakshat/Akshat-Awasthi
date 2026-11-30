import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

const CompositePostShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberration: { value: 0.0014 },
    uFlash: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAberration;
    uniform float uFlash;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3  = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 dir = vUv - vec2(0.5);
      float dist = length(dir);
      vec2 offset = dir * dist * uAberration;

      float r = texture2D(tDiffuse, vUv + offset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - offset).b;
      vec3 col = vec3(r, g, b);

      // Subtle portal transition bloom flash & soft atmospheric corner darkening
      col += vec3(0.95, 0.97, 1.0) * uFlash * 0.28;
      float vig = smoothstep(0.98, 0.28, dist);
      col *= mix(0.76, 1.0, vig);

      float grain = (hash12(vUv * 850.0 + fract(uTime * 19.1)) - 0.5) * 0.022;
      col += grain;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Monochrome cinematic post-processing:
 * restrained bloom for Igloo seam glow, Portal Gate flash & Halo ring light,
 * paired with velocity-reactive chromatic aberration and subtle analog grain.
 */
export class PostProcessPipeline {
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly compositePass: ShaderPass;
  private diveImpulse = 0;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.addPass(new RenderPass(scene, camera));

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.42,
      0.65,
      0.86
    );
    this.composer.addPass(this.bloomPass);

    this.compositePass = new ShaderPass(CompositePostShader);
    this.composer.addPass(this.compositePass);
    this.composer.addPass(new OutputPass());
  }

  public triggerDive(strength = 1.0): void {
    this.diveImpulse = Math.max(this.diveImpulse, strength);
  }

  public setSize(width: number, height: number): void {
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  }

  public setPixelRatio(dpr: number): void {
    this.composer.setPixelRatio(dpr);
  }

  public render(
    elapsed: number,
    delta: number,
    scrollVelocity: number,
    portalFlash: number
  ): void {
    this.diveImpulse = Math.max(0, this.diveImpulse - delta * 2.5);

    this.bloomPass.strength = 0.36 + portalFlash * 0.95;
    this.bloomPass.threshold = THREE.MathUtils.lerp(0.86, 0.55, portalFlash);

    const speedAberration = Math.min(Math.abs(scrollVelocity) * 0.035, 0.009);
    this.compositePass.uniforms.uTime.value = elapsed;
    this.compositePass.uniforms.uAberration.value =
      0.0012 + speedAberration + this.diveImpulse * 0.015;
    this.compositePass.uniforms.uFlash.value = portalFlash;

    this.composer.render();
  }
}
