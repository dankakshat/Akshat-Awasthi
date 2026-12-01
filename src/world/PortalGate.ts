import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';
import { GLSL_FBM_3D, GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';

/**
 * Photorealistic Segmented Portal Iris Gate matching the user's Image 1:
 * - Outer heavy beveled stone/ice ring segments with real cliff_side PBR normal/roughness maps
 * - Luminous recessed inner ring light casting grazing highlights across stone crevices
 * - Multi-depth floating inner arc chunks
 * - GLSL Voronoi caustic filament web & volumetric flare halo
 */
export class PortalGate {
  public readonly group = new THREE.Group();
  public readonly center = new THREE.Vector3(0, 122, -176);

  private readonly outerRingGroup = new THREE.Group();
  private readonly midRingGroup = new THREE.Group();
  private readonly innerRingGroup = new THREE.Group();
  private readonly causticMat: THREE.ShaderMaterial;
  private readonly ringGlowMat: THREE.MeshBasicMaterial;
  private readonly innerCenterCore: THREE.Mesh;

  constructor(scene: THREE.Scene, assets: LoadedAssets) {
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
      color: new THREE.Color('#848c97'),
      map: stoneDiff,
      normalMap: stoneNor,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: stoneRough,
      roughness: 0.56,
      metalness: 0.18,
      envMapIntensity: 1.5,
    });
    stoneMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float sLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(sLum * 0.92, sLum * 0.96, sLum * 1.04), 0.9);`
      );
    };

    const iceOverlayMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#a4aeb9'),
      normalMap: assets.iceNormalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: assets.iceRoughnessMap,
      roughness: 0.44,
      metalness: 0.22,
      envMapIntensity: 1.6,
    });

    // 1. Outer Ring (8 heavy chamfered stone/ice segments)
    const outerCount = 8;
    const outerStep = (Math.PI * 2) / outerCount;
    for (let i = 0; i < outerCount; i++) {
      const seg = this.createBeveledArc(3.18, 4.45, 0.88, outerStep * 0.91, stoneMat);
      seg.rotation.z = i * outerStep + 0.18;
      this.outerRingGroup.add(seg);
    }

    // Inner bright luminous rim collar nestled inside outer ring
    this.ringGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#f4f8ff'),
    });
    const innerGlowRing = new THREE.Mesh(
      new THREE.TorusGeometry(3.16, 0.085, 18, 128),
      this.ringGlowMat
    );
    this.outerRingGroup.add(innerGlowRing);

    // 2. Mid Floating Arc Chunks (varied Z depths & angles like Image 1)
    const midSpecs = [
      { a0: 1.15, span: 0.82, r0: 1.88, r1: 2.48, z: 0.35 },
      { a0: 0.12, span: 0.72, r0: 1.75, r1: 2.38, z: -0.22 },
      { a0: -0.78, span: 0.35, r0: 1.62, r1: 2.15, z: 0.18 },
    ];
    midSpecs.forEach((spec) => {
      const seg = this.createBeveledArc(spec.r0, spec.r1, 0.56, spec.span, iceOverlayMat);
      seg.rotation.z = spec.a0;
      seg.position.z = spec.z;
      this.midRingGroup.add(seg);
    });

    // 3. Inner Stepped Floating Arcs
    const innerSpecs = [
      { a0: 2.25, span: 1.85, r0: 1.05, r1: 1.56, z: 0.55 },
      { a0: -1.15, span: 1.35, r0: 0.92, r1: 1.42, z: -0.15 },
      { a0: 0.88, span: 0.65, r0: 0.96, r1: 1.38, z: 0.35 },
      { a0: -0.25, span: 0.32, r0: 0.98, r1: 1.32, z: 0.42 },
    ];
    innerSpecs.forEach((spec) => {
      const seg = this.createBeveledArc(spec.r0, spec.r1, 0.48, spec.span, stoneMat);
      seg.rotation.z = spec.a0;
      seg.position.z = spec.z;
      this.innerRingGroup.add(seg);
    });

    // Subtle recessed center dark-chrome core sphere inside the ring
    this.innerCenterCore = new THREE.Mesh(
      new THREE.SphereGeometry(0.68, 32, 32),
      new THREE.MeshStandardMaterial({
        color: '#636b76',
        roughness: 0.42,
        metalness: 0.35,
        normalMap: assets.iceNormalMap,
        envMapIntensity: 1.2,
      })
    );
    this.innerCenterCore.position.z = -0.35;

    // 4. Voronoi Caustic Energy Web & Radiant Halo Ring Shader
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

        // Fast 2D cellular Voronoi edge distance for realistic ice/light caustic filaments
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

          // Intense bright rim band at outer edge (r ~ 0.87) + organic radial mist flares
          float rimBand = exp(-pow((r - 0.87) * 9.5, 2.0));
          float flareRays = pow(0.5 + 0.5 * sin(ang * 3.0 + swirl * 2.8 - uTime * 0.35), 4.0) * rimBand;

          float radialMask = smoothstep(0.16, 0.46, r) * smoothstep(0.98, 0.78, r);
          float intensity =
            softWisps * radialMask * (0.28 + 0.25 * uProximity) +
            rimBand * (0.58 + 0.45 * uProximity) +
            flareRays * 0.65;

          vec3 col = mix(vec3(0.76, 0.82, 0.9), vec3(1.0), clamp(rimBand + flareRays, 0.0, 1.0));
          gl_FragColor = vec4(col, clamp(intensity, 0.0, 0.88));
        }
      `,
    });

    const causticDisc = new THREE.Mesh(new THREE.PlaneGeometry(7.35, 7.35), this.causticMat);
    causticDisc.position.z = -0.1;

    // Dedicated grazing point lights casting crisp highlights across the bevelled inner segments
    const rimLightA = new THREE.PointLight('#ffffff', 16, 12, 1.4);
    rimLightA.position.set(2.4, 2.2, 1.8);
    const rimLightB = new THREE.PointLight('#dbe7f5', 14, 12, 1.4);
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

  public update(elapsed: number, cameraPos: THREE.Vector3): void {
    const dist = Math.abs(cameraPos.z - this.center.z);
    const proximity = THREE.MathUtils.smoothstep(16 - dist, 0, 15);

    this.outerRingGroup.rotation.z = elapsed * 0.07 + proximity * 0.45;
    this.midRingGroup.rotation.z = -elapsed * 0.14 - proximity * 0.85;
    this.innerRingGroup.rotation.z = elapsed * 0.19 + proximity * 1.1;

    this.outerRingGroup.scale.setScalar(1 + proximity * 0.14);
    this.midRingGroup.scale.setScalar(1 + proximity * 0.22);
    this.innerRingGroup.scale.setScalar(1 + proximity * 0.3);

    this.causticMat.uniforms.uTime.value = elapsed;
    this.causticMat.uniforms.uProximity.value = proximity;
  }
}
