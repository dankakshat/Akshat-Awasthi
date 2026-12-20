import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';
import { GLSL_FBM_3D, GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';
import { Spring1D } from '../utils/math';
import { patchMaterialWithEnvAndSnow, SharedEnvironmentUniforms } from '../utils/snowShader';

/**
 * Segmented Portal Iris Gate:
 * - Beveled stone/ice ring segments with snow/rime crevices & edge-wear roughness
 * - Luminous recessed collar light casting grazing highlights
 * - Independent floating inner arc orbits with spring damping & camera parallax
 * - Voronoi caustic energy web + volumetric flare halo
 */
export class PortalGate {
  public readonly group = new THREE.Group();
  public readonly center = new THREE.Vector3(0, 122, -176);

  private readonly outerRingGroup = new THREE.Group();
  private readonly midRingGroup = new THREE.Group();
  private readonly innerRingGroup = new THREE.Group();
  private readonly midArcs: Array<{ mesh: THREE.Mesh; baseZ: number; phase: number }> = [];
  private readonly innerArcs: Array<{ mesh: THREE.Mesh; baseZ: number; phase: number }> = [];
  private readonly causticMat: THREE.ShaderMaterial;
  private readonly ringGlowMat: THREE.MeshBasicMaterial;
  private readonly innerCenterCore: THREE.Mesh;

  private readonly outerScaleSpring = new Spring1D(1);
  private readonly midScaleSpring = new Spring1D(1);
  private readonly innerScaleSpring = new Spring1D(1);

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    shared: SharedEnvironmentUniforms
  ) {
    this.group.position.copy(this.center);

    const stoneDiff = assets.cliffTextures.map.clone();
    stoneDiff.repeat.set(0.55, 0.55);
    stoneDiff.needsUpdate = true;

    const stoneNor = assets.cliffTextures.normalMap.clone();
    stoneNor.repeat.set(0.55, 0.55);
    stoneNor.needsUpdate = true;

    const stoneRough = assets.cliffTextures.roughnessMap.clone();
    stoneRough.repeat.set(0.55, 0.55);
    stoneRough.needsUpdate = true;

    const stoneMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#7f8a98'),
      map: stoneDiff,
      normalMap: stoneNor,
      normalScale: new THREE.Vector2(1.55, 1.55),
      roughnessMap: stoneRough,
      roughness: 0.56,
      metalness: 0.16,
      envMapIntensity: 1.45,
    });
    patchMaterialWithEnvAndSnow(stoneMat, shared, {
      snowStrength: 0.62,
      snowThreshold: 0.5,
      desaturateRock: 0.88,
      enableSparkle: false,
      customCacheKey: 'portal-stone-snow-v2',
    });

    const iceOverlayMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#a4b2c4'),
      normalMap: assets.iceNormalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: assets.iceRoughnessMap,
      roughness: 0.42,
      metalness: 0.24,
      envMapIntensity: 1.65,
    });
    patchMaterialWithEnvAndSnow(iceOverlayMat, shared, {
      snowStrength: 0.45,
      snowThreshold: 0.55,
      desaturateRock: 0.35,
      enableSparkle: false,
      customCacheKey: 'portal-ice-rime-v2',
    });

    // 1. Outer Ring (8 chamfered stone/ice segments)
    const outerCount = 8;
    const outerStep = (Math.PI * 2) / outerCount;
    for (let i = 0; i < outerCount; i++) {
      const seg = this.createBeveledArc(3.18, 4.45, 0.9, outerStep * 0.91, stoneMat);
      seg.rotation.z = i * outerStep + 0.18;
      this.outerRingGroup.add(seg);
    }

    this.ringGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color('#e9f2ff') });
    const innerGlowRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.16, 0.08, 18, 128),
      this.ringGlowMat
    );
    this.outerRingGroup.add(innerGlowRing);

    // 2. Mid Floating Arc Chunks
    const midSpecs = [
      { a0: 1.15, span: 0.82, r0: 1.88, r1: 2.48, z: 0.35 },
      { a0: 0.12, span: 0.72, r0: 1.75, r1: 2.38, z: -0.22 },
      { a0: -0.78, span: 0.35, r0: 1.62, r1: 2.15, z: 0.18 },
    ];
    midSpecs.forEach((spec, idx) => {
      const seg = this.createBeveledArc(spec.r0, spec.r1, 0.56, spec.span, iceOverlayMat);
      seg.rotation.z = spec.a0;
      seg.position.z = spec.z;
      this.midRingGroup.add(seg);
      this.midArcs.push({ mesh: seg, baseZ: spec.z, phase: idx * 2.1 });
    });

    // 3. Inner Stepped Floating Arcs
    const innerSpecs = [
      { a0: 2.25, span: 1.85, r0: 1.05, r1: 1.56, z: 0.55 },
      { a0: -1.15, span: 1.35, r0: 0.92, r1: 1.42, z: -0.15 },
      { a0: 0.88, span: 0.65, r0: 0.96, r1: 1.38, z: 0.35 },
      { a0: -0.25, span: 0.32, r0: 0.98, r1: 1.32, z: 0.42 },
    ];
    innerSpecs.forEach((spec, idx) => {
      const seg = this.createBeveledArc(spec.r0, spec.r1, 0.48, spec.span, stoneMat);
      seg.rotation.z = spec.a0;
      seg.position.z = spec.z;
      this.innerRingGroup.add(seg);
      this.innerArcs.push({ mesh: seg, baseZ: spec.z, phase: idx * 1.4 + 0.5 });
    });

    this.innerCenterCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 32, 32),
      new THREE.MeshStandardMaterial({
        color: '#5c6675',
        roughness: 0.38,
        metalness: 0.42,
        normalMap: assets.iceNormalMap,
        envMapIntensity: 1.25,
      })
    );
    this.innerCenterCore.position.z = -0.35;

    // 4. Voronoi Caustic Filament Web
    this.causticMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uProximity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uProximity;
        varying vec2 vUv;
        ${GLSL_SIMPLEX_NOISE_3D}
        ${GLSL_FBM_3D}

        vec2 hash22(vec2 p) {
          p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
          return fract(sin(p) * 43758.5453);
        }

        float voronoiEdge(vec2 x, float t) {
          vec2 n = floor(x);
          vec2 f = fract(x);
          float md1 = 8.0;
          float md2 = 8.0;
          for (int j = -1; j <= 1; j++) {
            for (int i = -1; i <= 1; i++) {
              vec2 g = vec2(float(i), float(j));
              vec2 o = hash22(n + g);
              o = 0.5 + 0.45 * sin(t + 6.2831 * o);
              vec2 r = g + o - f;
              float d = dot(r, r);
              if (d < md1) {
                md2 = md1;
                md1 = d;
              } else if (d < md2) {
                md2 = d;
              }
            }
          }
          return sqrt(md2) - sqrt(md1);
        }

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r = length(p);
          if (r > 1.0) discard;

          float ang = atan(p.y, p.x);
          float swirl = fbm3(vec3(p * 3.8, uTime * 0.22));
          float vEdge = voronoiEdge(p * 6.5 + vec2(swirl * 1.5), uTime * 0.45);
          float softWisps = smoothstep(0.22, 0.01, vEdge) * (0.45 + 0.55 * swirl);

          float rimBand = exp(-pow((r - 0.87) * 9.5, 2.0));
          float flareRays = pow(0.5 + 0.5 * sin(ang * 3.0 + swirl * 2.8 - uTime * 0.35), 4.0) * rimBand;

          float radialMask = smoothstep(0.16, 0.46, r) * smoothstep(0.98, 0.78, r);
          float intensity =
            softWisps * radialMask * (0.28 + 0.25 * uProximity) +
            rimBand * (0.58 + 0.45 * uProximity) +
            flareRays * 0.55;

          vec3 col = mix(vec3(0.76, 0.84, 0.94), vec3(1.0), clamp(rimBand + flareRays, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(intensity, 0.0, 0.88));
        }
      `,
    });

    const causticDisc = new THREE.Mesh(new THREE.PlaneGeometry(7.35, 7.35), this.causticMat);
    causticDisc.position.z = -0.1;

    const rimLightA = new THREE.PointLight('#fff8ef', 16, 12, 1.4);
    rimLightA.position.set(2.4, 2.2, 1.8);
    const rimLightB = new THREE.PointLight('#c7dcf5', 14, 12, 1.4);
    rimLightB.position.set(-2.5, -2.0, 1.5);

    this.group.add(
      this.outerRingGroup,
      this.midRingGroup,
      this.innerRingGroup,
      this.innerCenterCore,
      causticDisc,
      rimLightA,
      rimLightB
    );
    scene.add(this.group);
  }

  private createBeveledArc(
    innerR: number,
    outerR: number,
    depth: number,
    angle: number,
    mat: THREE.Material
  ): THREE.Mesh {
    const shape = new THREE.Shape();
    shape.absarc(0, 0, outerR, -angle * 0.5, angle * 0.5, false);
    shape.absarc(0, 0, innerR, angle * 0.5, -angle * 0.5, true);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.14,
      bevelSize: 0.11,
      bevelSegments: 4,
      curveSegments: 24,
    });
    geo.translate(0, 0, -depth * 0.5);
    return new THREE.Mesh(geo, mat);
  }

  public update(
    elapsed: number,
    delta: number,
    cameraPos: THREE.Vector3,
    reducedMotion: boolean
  ): void {
    const dt = Math.min(delta, 0.033);
    const dist = Math.abs(cameraPos.z - this.center.z);
    const proximity = THREE.MathUtils.smoothstep(16 - dist, 0, 15);
    const rate = reducedMotion ? 0.25 : 1.0;

    this.outerRingGroup.rotation.z = (elapsed * 0.065 + proximity * 0.42) * rate;
    this.midRingGroup.rotation.z = (-elapsed * 0.13 - proximity * 0.8) * rate;
    this.innerRingGroup.rotation.z = (elapsed * 0.18 + proximity * 1.05) * rate;

    // Spring-damped iris dilation
    this.outerRingGroup.scale.setScalar(
      this.outerScaleSpring.step(1 + proximity * 0.14, 5.2, 0.78, dt)
    );
    this.midRingGroup.scale.setScalar(
      this.midScaleSpring.step(1 + proximity * 0.22, 4.6, 0.74, dt)
    );
    this.innerRingGroup.scale.setScalar(
      this.innerScaleSpring.step(1 + proximity * 0.3, 4.2, 0.7, dt)
    );

    // Subtle independent Z breathing on floating inner arcs
    for (let i = 0; i < this.midArcs.length; i++) {
      const a = this.midArcs[i];
      a.mesh.position.z = a.baseZ + Math.sin(elapsed * 0.75 + a.phase) * 0.11 * rate;
    }
    for (let i = 0; i < this.innerArcs.length; i++) {
      const a = this.innerArcs[i];
      a.mesh.position.z = a.baseZ + Math.cos(elapsed * 0.92 + a.phase) * 0.14 * rate;
    }

    this.causticMat.uniforms.uTime.value = elapsed;
    this.causticMat.uniforms.uProximity.value = proximity;
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
