import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import { GPUComputationRenderer, Variable } from 'three/examples/jsm/misc/GPUComputationRenderer.js';
import { SculptureMode } from '../data/portfolio';
import { LoadedAssets } from '../engine/AssetLibrary';
import { TierConfig } from '../engine/QualityManager';
import { GLSL_CURL_NOISE, GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';
import { patchMaterialWithEnvAndSnow, SharedEnvironmentUniforms } from '../utils/snowShader';

const MODE_ORDER: SculptureMode[] = ['mascot', 'knot', 'helix', 'monolith'];

interface CachedSamplerEntry {
  sampler: MeshSurfaceSampler;
  matrix: THREE.Matrix4;
  normalMat: THREE.Matrix3;
}

interface BuiltModelSamplers {
  entries: CachedSamplerEntry[];
  scaleMultiplier: number;
  yOffset: number;
}

function buildSamplerList(
  sourceGroup: THREE.Group,
  scaleMultiplier: number,
  yOffset: number
): BuiltModelSamplers {
  const entries: CachedSamplerEntry[] = [];
  sourceGroup.updateMatrixWorld(true);
  sourceGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const m = obj.matrixWorld.clone();
      const nm = new THREE.Matrix3().getNormalMatrix(m);
      entries.push({
        sampler: new MeshSurfaceSampler(obj).build(),
        matrix: m,
        normalMat: nm,
      });
    }
  });
  return { entries, scaleMultiplier, yOffset };
}

function bakeTargetTextures(
  built: BuiltModelSamplers,
  simSize: number
): { posTex: THREE.DataTexture; normTex: THREE.DataTexture } {
  const count = simSize * simSize;
  const posData = new Float32Array(count * 4);
  const normData = new Float32Array(count * 4);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const entryLen = built.entries.length;

  let seed = 31337 + simSize;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < count; i++) {
    const pick = built.entries[i % entryLen];
    pick.sampler.sample(p, n);
    p.applyMatrix4(pick.matrix);
    n.applyMatrix3(pick.normalMat).normalize();

    const i4 = i * 4;
    posData[i4] = p.x * built.scaleMultiplier;
    posData[i4 + 1] = p.y * built.scaleMultiplier + built.yOffset;
    posData[i4 + 2] = p.z * built.scaleMultiplier;
    posData[i4 + 3] = rand(); // unique phase & mass seed

    normData[i4] = n.x;
    normData[i4 + 1] = n.y;
    normData[i4 + 2] = n.z;
    normData[i4 + 3] = 1.0;
  }

  const posTex = new THREE.DataTexture(posData, simSize, simSize, THREE.RGBAFormat, THREE.FloatType);
  posTex.minFilter = THREE.NearestFilter;
  posTex.magFilter = THREE.NearestFilter;
  posTex.needsUpdate = true;

  const normTex = new THREE.DataTexture(normData, simSize, simSize, THREE.RGBAFormat, THREE.FloatType);
  normTex.minFilter = THREE.NearestFilter;
  normTex.magFilter = THREE.NearestFilter;
  normTex.needsUpdate = true;

  return { posTex, normTex };
}

/**
 * Pedestal Chamber with stepped slate plinths, framed overhead halo ring light,
 * volumetric light cone, and live tier-scalable GPGPU flowing sand particles:
 * - ultra: 512x512 (262,144 grains)
 * - high:  384x384 (147,456 grains)
 * - medium:256x256 (65,536 grains)
 * - low:   192x192 (36,864 grains, HalfFloat)
 */
export class ParticleMatrix {
  public readonly group = new THREE.Group();
  public readonly center = new THREE.Vector3(0, 122, -204);

  private readonly renderer: THREE.WebGLRenderer;
  private readonly modelSamplers: BuiltModelSamplers[];
  private readonly haloRing: THREE.Mesh;

  private gpuCompute!: GPUComputationRenderer;
  private posVar!: Variable;
  private velVar!: Variable;
  private targets: Array<{ posTex: THREE.DataTexture; normTex: THREE.DataTexture }> = [];
  private points!: THREE.Points;
  private renderUniforms!: {
    uPosTex: { value: THREE.Texture | null };
    uVelTex: { value: THREE.Texture | null };
    uNormA: { value: THREE.Texture };
    uNormB: { value: THREE.Texture };
    uBlend: { value: number };
    uPixelRatio: { value: number };
    uTime: { value: number };
    uFocusDist: { value: number };
    uCocScale: { value: number };
    uDofEnabled: { value: number };
    uBurst: { value: number };
  };

  private currentSimSize = 0;
  private currentHalfFloat = false;
  private currentIdx = 0;
  private targetIdx = 0;
  private blendVal = 1;
  private morphBurst = 0;
  private spinSpeedBoost = 0;
  private readonly tmpLocalCursor = new THREE.Vector3();

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    assets: LoadedAssets,
    shared: SharedEnvironmentUniforms,
    initialConfig: TierConfig
  ) {
    this.renderer = renderer;
    this.group.position.copy(this.center);

    // 1. PBR Dark Slate Chamber Floor & 3 Stepped Circular Plinths
    const plinthDiff = assets.cliffTextures.map.clone();
    plinthDiff.repeat.set(3, 3);
    plinthDiff.needsUpdate = true;
    const plinthNor = assets.cliffTextures.normalMap.clone();
    plinthNor.repeat.set(3, 3);
    plinthNor.needsUpdate = true;
    const plinthRough = assets.cliffTextures.roughnessMap.clone();
    plinthRough.repeat.set(3, 3);
    plinthRough.needsUpdate = true;

    const floorMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#20252c'),
      normalMap: plinthNor,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: plinthRough,
      roughness: 0.78,
      metalness: 0.14,
      envMapIntensity: 0.85,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(50, 72), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.45;
    floor.receiveShadow = true;

    const plinthMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#424a56'),
      map: plinthDiff,
      normalMap: plinthNor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: plinthRough,
      roughness: 0.48,
      metalness: 0.28,
      envMapIntensity: 1.35,
    });
    patchMaterialWithEnvAndSnow(plinthMat, shared, {
      snowStrength: 0.0,
      desaturateRock: 0.92,
      enableSparkle: false,
      customCacheKey: 'pedestal-plinth-v2',
    });

    const plinthRings = [
      { r: 4.95, h: 0.22, y: -2.34 },
      { r: 3.35, h: 0.26, y: -2.14 },
      { r: 1.98, h: 0.28, y: -1.92 },
    ];
    plinthRings.forEach((p) => {
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(p.r, p.r + 0.08, p.h, 72), plinthMat);
      disc.position.y = p.y;
      disc.receiveShadow = true;
      const edge = new THREE.Mesh(
        new THREE.TorusGeometry(p.r, 0.014, 8, 96),
        new THREE.MeshBasicMaterial({ color: '#d8e3f0', transparent: true, opacity: 0.36 })
      );
      edge.rotation.x = Math.PI / 2;
      edge.position.y = p.y + p.h * 0.5;
      this.group.add(disc, edge);
    });
    this.group.add(floor);

    // 2. Overhead Halo Ring Light (lowered slightly so it never clips at 862x740 viewports!)
    this.haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.35, 0.085, 18, 96),
      new THREE.MeshBasicMaterial({ color: '#f2f7ff' })
    );
    this.haloRing.rotation.x = Math.PI / 2;
    this.haloRing.position.y = 3.25;

    const haloLight = new THREE.PointLight('#f5f8ff', 24, 24, 1.5);
    haloLight.position.set(0, 3.0, 0);

    const rimFill = new THREE.PointLight('#6a89b0', 8, 18, 1.6);
    rimFill.position.set(-4.5, 0.6, 3.5);

    const beamGeo = new THREE.CylinderGeometry(2.25, 3.7, 5.6, 64, 1, true);
    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vWorldPos;
        varying vec3 vNormal;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float edgeFade = pow(abs(dot(N, V)), 2.6);
          float fadeY = smoothstep(0.0, 0.45, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
          float alpha = fadeY * edgeFade * 0.095;
          gl_FragColor = vec4(vec3(0.88, 0.93, 1.0), alpha);
        }
      `,
    });
    const lightCone = new THREE.Mesh(beamGeo, beamMat);
    lightCone.position.y = 0.45;

    this.group.add(this.haloRing, haloLight, rimFill, lightCone);

    // 3. Cache MeshSurfaceSamplers once across all 4 sculptures (fast live re-baking on tier switch)
    const knotGroup = new THREE.Group();
    const knotMesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1.08, 0.34, 128, 22, 2, 3));
    knotGroup.add(knotMesh);

    this.modelSamplers = [
      buildSamplerList(assets.models.marbleBust, 1.48, 0.08),
      buildSamplerList(assets.models.catStatue, 1.48, 0.02),
      buildSamplerList(assets.models.gothicStatue, 1.44, 0.06),
      buildSamplerList(knotGroup, 0.98, 0.08),
    ];

    this.buildSimulation(initialConfig);
    scene.add(this.group);
  }

  private buildSimulation(config: TierConfig): void {
    const simSize = config.sandSimSize;
    const useHalf = config.useHalfFloatParticles;
    if (this.currentSimSize === simSize && this.currentHalfFloat === useHalf && this.points) {
      this.renderUniforms.uPixelRatio.value = config.dpr;
      this.renderUniforms.uDofEnabled.value = config.dof ? 1.0 : 0.0;
      return;
    }

    this.disposeSimulation();
    this.currentSimSize = simSize;
    this.currentHalfFloat = useHalf;
    const count = simSize * simSize;

    this.targets = this.modelSamplers.map((ms) => bakeTargetTextures(ms, simSize));

    this.gpuCompute = new GPUComputationRenderer(simSize, simSize, this.renderer);
    const canFloat =
      !useHalf &&
      this.renderer.capabilities.isWebGL2 &&
      Boolean(this.renderer.extensions.get('EXT_color_buffer_float'));
    this.gpuCompute.setDataType(canFloat ? THREE.FloatType : THREE.HalfFloatType);

    const dtPos = this.gpuCompute.createTexture();
    const dtVel = this.gpuCompute.createTexture();
    const initPos = this.targets[this.targetIdx].posTex.image.data as Float32Array;
    const dtPosArr = dtPos.image.data as Float32Array;
    const dtVelArr = dtVel.image.data as Float32Array;
    for (let i = 0; i < count * 4; i++) {
      dtPosArr[i] = initPos[i];
      dtVelArr[i] = 0;
    }

    // Position shader: gravity-settled dune plane collision at y = -1.78 with restitution 0.15
    const posShader = /* glsl */ `
      uniform float uDelta;
      uniform sampler2D uTargetA;
      uniform sampler2D uTargetB;
      uniform float uBlend;

      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 posData = texture2D(texturePosition, uv);
        vec4 velData = texture2D(textureVelocity, uv);

        vec3 nextPos = posData.xyz + velData.xyz * uDelta;

        // Plinth top plane collision so grains settle into a subtle dune instead of clipping
        if (nextPos.y < -1.76) {
          nextPos.y = -1.76;
        }

        // Erosion cycle returns drifted wind grains softly back to sculpture surface
        float life = posData.w + uDelta * 0.22;
        if (life > 1.0) {
          life -= 1.0;
          vec3 tA = texture2D(uTargetA, uv).xyz;
          vec3 tB = texture2D(uTargetB, uv).xyz;
          vec3 tPos = mix(tA, tB, uBlend);
          if (velData.w > 0.58) {
            nextPos = tPos + vec3(0.06, 0.03, 0.06) * (life - 0.5);
          }
        }

        gl_FragColor = vec4(nextPos, life);
      }
    `;

    // Velocity shader: gravity, curl-noise wind gusts, per-grain mass, linear + quadratic drag,
    // cursor force field, bounce restitution 0.15 at plinth, and spring-back to sculpture
    const velShader = /* glsl */ `
      uniform float uDelta;
      uniform float uTime;
      uniform float uWindGust;
      uniform sampler2D uTargetA;
      uniform sampler2D uTargetB;
      uniform float uBlend;
      uniform float uBurst;
      uniform vec3 uCursor;
      ${GLSL_SIMPLEX_NOISE_3D}
      ${GLSL_CURL_NOISE}

      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 posData = texture2D(texturePosition, uv);
        vec4 velData = texture2D(textureVelocity, uv);

        vec3 pos = posData.xyz;
        float seed = posData.w;
        float mass = 0.72 + fract(seed * 17.31) * 0.76;
        vec3 vel = velData.xyz;

        vec3 tA = texture2D(uTargetA, uv).xyz;
        vec3 tB = texture2D(uTargetB, uv).xyz;
        vec3 target = mix(tA, tB, uBlend);

        float windZone = smoothstep(0.45, -1.4, target.y) * 0.65 + 0.35;
        float windMask = smoothstep(0.75, 0.96, fract(seed + sin(target.x * 1.45 + uTime * 0.3) * 0.5 + 0.5)) * windZone;
        float isStreaming = clamp(windMask * (0.75 + uWindGust * 0.55) + uBurst, 0.0, 1.0);

        vec3 curl = curlNoise(pos * 0.72 + vec3(uTime * 0.24, uTime * 0.12, 0.0));
        vec3 windForce = (curl * (1.6 + uWindGust * 0.9) + vec3(-1.25 * (0.7 + uWindGust * 0.6), 0.12, 0.28));

        // Gravity pulls airborne grains gently downward
        vec3 gravity = vec3(0.0, -1.35 * isStreaming, 0.0);

        // Restoring spring back to sculpture surface when idle
        vec3 springBack = (target - pos) * mix(12.5, 1.45, isStreaming);

        // Morph swirl impulse for believable flowing sand transition
        vec3 tangSwirl = normalize(vec3(-pos.z, 0.18, pos.x) + vec3(0.0001)) * uBurst * 3.8;

        vec3 totalForce = springBack + (windForce * (0.12 + isStreaming * 1.65)) + gravity + tangSwirl;

        // Interactive cursor force field
        vec3 fromCursor = pos - uCursor;
        float cDist = length(fromCursor);
        if (cDist < 1.95) {
          float push = 1.0 - cDist / 1.95;
          totalForce += normalize(fromCursor + vec3(0.001)) * push * push * 22.0;
        }

        // Integrate acceleration (F / m)
        vel += (totalForce / mass) * uDelta;

        // Restitution 0.15 on plinth plane contact
        if (pos.y <= -1.755 && vel.y < 0.0) {
          vel.y = -vel.y * 0.15;
          vel.xz *= 0.82; // friction on slate plinth
        }

        // Linear + quadratic aerodynamic drag
        float speed = length(vel);
        float dragLin = mix(6.8, 1.9, isStreaming);
        float dragQuad = 0.28 * speed;
        vel *= exp(-uDelta * (dragLin + dragQuad));

        gl_FragColor = vec4(vel, isStreaming);
      }
    `;

    this.posVar = this.gpuCompute.addVariable('texturePosition', posShader, dtPos);
    this.velVar = this.gpuCompute.addVariable('textureVelocity', velShader, dtVel);
    this.gpuCompute.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    this.gpuCompute.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);

    this.posVar.material.uniforms.uDelta = { value: 0.016 };
    this.posVar.material.uniforms.uTargetA = { value: this.targets[this.currentIdx].posTex };
    this.posVar.material.uniforms.uTargetB = { value: this.targets[this.targetIdx].posTex };
    this.posVar.material.uniforms.uBlend = { value: this.blendVal };

    this.velVar.material.uniforms.uDelta = { value: 0.016 };
    this.velVar.material.uniforms.uTime = { value: 0 };
    this.velVar.material.uniforms.uWindGust = { value: 0.5 };
    this.velVar.material.uniforms.uTargetA = { value: this.targets[this.currentIdx].posTex };
    this.velVar.material.uniforms.uTargetB = { value: this.targets[this.targetIdx].posTex };
    this.velVar.material.uniforms.uBlend = { value: this.blendVal };
    this.velVar.material.uniforms.uBurst = { value: this.morphBurst };
    this.velVar.material.uniforms.uCursor = { value: new THREE.Vector3(999, 999, 999) };

    const initErr = this.gpuCompute.init();
    if (initErr) {
      console.warn('GPUComputationRenderer init warning:', initErr);
    }

    const refUvs = new Float32Array(count * 2);
    const dummyPos = new Float32Array(count * 3);
    const randSeeds = new Float32Array(count);

    let seed = 8821;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    let ptr = 0;
    for (let y = 0; y < simSize; y++) {
      for (let x = 0; x < simSize; x++) {
        const idx = y * simSize + x;
        refUvs[ptr] = (x + 0.5) / simSize;
        refUvs[ptr + 1] = (y + 0.5) / simSize;
        randSeeds[idx] = rand();
        ptr += 2;
      }
    }

    const renderGeo = new THREE.BufferGeometry();
    renderGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
    renderGeo.setAttribute('aSimUv', new THREE.BufferAttribute(refUvs, 2));
    renderGeo.setAttribute('aSeed', new THREE.BufferAttribute(randSeeds, 1));

    // Scale grain size down gently as particle density goes up so 262k grains read ultra-fine!
    const densityScale = 200 / simSize;

    this.renderUniforms = {
      uPosTex: { value: null },
      uVelTex: { value: null },
      uNormA: { value: this.targets[this.currentIdx].normTex },
      uNormB: { value: this.targets[this.targetIdx].normTex },
      uBlend: { value: this.blendVal },
      uPixelRatio: { value: config.dpr },
      uTime: { value: 0 },
      uFocusDist: { value: 10.5 },
      uCocScale: { value: 0.14 },
      uDofEnabled: { value: config.dof ? 1.0 : 0.0 },
      uBurst: { value: 0 },
    };

    const renderMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      uniforms: this.renderUniforms,
      vertexShader: /* glsl */ `
        attribute vec2 aSimUv;
        attribute float aSeed;

        uniform sampler2D uPosTex;
        uniform sampler2D uVelTex;
        uniform sampler2D uNormA;
        uniform sampler2D uNormB;
        uniform float uBlend;
        uniform float uPixelRatio;
        uniform float uFocusDist;
        uniform float uCocScale;
        uniform float uDofEnabled;
        uniform float uBurst;

        varying float vShade;
        varying float vStream;
        varying float vBlur;

        void main() {
          vec4 simPos = texture2D(uPosTex, aSimUv);
          vec4 simVel = texture2D(uVelTex, aSimUv);
          vec3 nA = texture2D(uNormA, aSimUv).xyz;
          vec3 nB = texture2D(uNormB, aSimUv).xyz;
          vec3 n = normalize(mix(nA, nB, uBlend) + vec3(0.0001));

          vec3 worldNorm = normalize(mat3(modelMatrix) * n);
          float haloDot = clamp(worldNorm.y * 0.65 + 0.35, 0.0, 1.0);
          float rim = pow(1.0 - abs(worldNorm.z), 1.8) * 0.3;

          vShade = clamp(haloDot * 0.8 + rim + aSeed * 0.14, 0.12, 1.0);
          vStream = clamp(simVel.w + length(simVel.xyz) * 0.16 + uBurst * 0.25, 0.0, 1.0);

          vec4 mv = modelViewMatrix * vec4(simPos.xyz, 1.0);
          float dist = max(-mv.z, 1.0);

          // Match camera DOF focus plane: out-of-focus grains blossom into soft bokeh discs
          float coc = uDofEnabled > 0.5 ? clamp(abs(dist - uFocusDist) * uCocScale, 0.0, 1.0) : 0.0;
          vBlur = coc;

          float basePx = (1.55 + aSeed * 1.45 + vStream * 0.75) * ${densityScale.toFixed(3)};
          gl_PointSize = max(1.15, (basePx + coc * 4.2) * (15.5 * uPixelRatio / dist));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vShade;
        varying float vStream;
        varying float vBlur;

        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(uv, uv);
          if (r2 > 1.0) discard;

          float z = sqrt(1.0 - r2);
          vec3 sphereN = normalize(vec3(uv.x, -uv.y, z));
          // Overhead halo Lambert + subtle cool side fill
          float grainLit = clamp(dot(sphereN, normalize(vec3(0.18, 0.9, 0.4))), 0.16, 1.0);

          vec3 shadowSlate = vec3(0.14, 0.17, 0.22);
          vec3 frostedSand = vec3(0.93, 0.95, 0.99);
          vec3 col = mix(shadowSlate, frostedSand, vShade * grainLit);
          col = mix(col, vec3(0.98, 0.99, 1.0), vStream * 0.34);

          float edgeSoft = mix(0.45, 0.05, vBlur);
          float alpha = smoothstep(1.0, edgeSoft, r2) * (1.0 - vStream * 0.42) * (1.0 - vBlur * 0.48);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.points = new THREE.Points(renderGeo, renderMat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
  }

  public applyQuality(config: TierConfig): void {
    this.buildSimulation(config);
  }

  public setSculpture(mode: SculptureMode): void {
    const next = MODE_ORDER.indexOf(mode);
    if (next === -1 || next === this.targetIdx) return;

    this.currentIdx = this.targetIdx;
    this.targetIdx = next;
    this.blendVal = 0;
    this.morphBurst = 1.0;
    this.spinSpeedBoost = 1.65;

    this.posVar.material.uniforms.uTargetA.value = this.targets[this.currentIdx].posTex;
    this.posVar.material.uniforms.uTargetB.value = this.targets[this.targetIdx].posTex;
    this.velVar.material.uniforms.uTargetA.value = this.targets[this.currentIdx].posTex;
    this.velVar.material.uniforms.uTargetB.value = this.targets[this.targetIdx].posTex;
    this.renderUniforms.uNormA.value = this.targets[this.currentIdx].normTex;
    this.renderUniforms.uNormB.value = this.targets[this.targetIdx].normTex;
  }

  public update(
    elapsed: number,
    delta: number,
    cursorWorld: THREE.Vector3 | null,
    windGust: number,
    focusDistance: number
  ): void {
    if (!this.points) return;
    const dt = Math.min(delta, 0.033);
    this.blendVal = Math.min(1, this.blendVal + dt * 1.75);
    this.morphBurst = Math.max(0, this.morphBurst - dt * 1.1);
    this.spinSpeedBoost = Math.max(0, this.spinSpeedBoost - dt * 1.85);

    this.posVar.material.uniforms.uDelta.value = dt;
    this.posVar.material.uniforms.uBlend.value = this.blendVal;

    this.velVar.material.uniforms.uDelta.value = dt;
    this.velVar.material.uniforms.uTime.value = elapsed;
    this.velVar.material.uniforms.uWindGust.value = windGust;
    this.velVar.material.uniforms.uBlend.value = this.blendVal;
    this.velVar.material.uniforms.uBurst.value = this.morphBurst;

    if (cursorWorld) {
      this.tmpLocalCursor.copy(cursorWorld);
      this.points.worldToLocal(this.tmpLocalCursor);
      (this.velVar.material.uniforms.uCursor.value as THREE.Vector3).lerp(
        this.tmpLocalCursor,
        1 - Math.exp(-12 * dt)
      );
    } else {
      (this.velVar.material.uniforms.uCursor.value as THREE.Vector3).set(999, 999, 999);
    }

    this.gpuCompute.compute();

    this.renderUniforms.uPosTex.value = this.gpuCompute.getCurrentRenderTarget(this.posVar).texture;
    this.renderUniforms.uVelTex.value = this.gpuCompute.getCurrentRenderTarget(this.velVar).texture;
    this.renderUniforms.uBlend.value = this.blendVal;
    this.renderUniforms.uTime.value = elapsed;
    this.renderUniforms.uFocusDist.value = focusDistance;
    this.renderUniforms.uBurst.value = this.morphBurst;

    this.points.rotation.y += dt * (0.22 + this.spinSpeedBoost * 1.2);
  }

  private disposeSimulation(): void {
    if (this.points) {
      this.group.remove(this.points);
      this.points.geometry.dispose();
      (this.points.material as THREE.Material).dispose();
    }
    this.targets.forEach((t) => {
      t.posTex.dispose();
      t.normTex.dispose();
    });
    this.targets = [];
    if (this.gpuCompute) {
      this.gpuCompute.dispose();
    }
  }

  public dispose(): void {
    this.disposeSimulation();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
