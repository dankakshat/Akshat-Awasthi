import * as THREE from 'three';
import { MeshSurfaceSampler } from 'three/examples/jsm/math/MeshSurfaceSampler.js';
import { GPUComputationRenderer, Variable } from 'three/examples/jsm/misc/GPUComputationRenderer.js';
import { SculptureMode } from '../data/portfolio';
import { LoadedAssets } from '../engine/AssetLibrary';
import { GLSL_CURL_NOISE, GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';

const SIM_W = 200;
const SIM_H = 180; // 36,000 live GPGPU-simulated sand particles
const COUNT = SIM_W * SIM_H;

const MODE_ORDER: SculptureMode[] = ['mascot', 'knot', 'helix', 'monolith'];

function sampleGroupSurfaces(
  sourceGroup: THREE.Group,
  scaleMultiplier: number,
  yOffset: number
): { posTex: THREE.DataTexture; normTex: THREE.DataTexture } {
  const meshes: Array<{ mesh: THREE.Mesh; matrix: THREE.Matrix4; normalMat: THREE.Matrix3 }> = [];
  sourceGroup.updateMatrixWorld(true);

  sourceGroup.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const m = obj.matrixWorld.clone();
      const nm = new THREE.Matrix3().getNormalMatrix(m);
      meshes.push({ mesh: obj, matrix: m, normalMat: nm });
    }
  });

  const samplers = meshes.map((entry) => ({
    sampler: new MeshSurfaceSampler(entry.mesh).build(),
    matrix: entry.matrix,
    normalMat: entry.normalMat,
  }));

  const posData = new Float32Array(COUNT * 4);
  const normData = new Float32Array(COUNT * 4);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i < COUNT; i++) {
    const pick = samplers[i % samplers.length];
    pick.sampler.sample(p, n);
    p.applyMatrix4(pick.matrix);
    n.applyMatrix3(pick.normalMat).normalize();

    const i4 = i * 4;
    posData[i4] = p.x * scaleMultiplier;
    posData[i4 + 1] = p.y * scaleMultiplier + yOffset;
    posData[i4 + 2] = p.z * scaleMultiplier;
    posData[i4 + 3] = Math.random(); // Unique phase seed per grain

    normData[i4] = n.x;
    normData[i4 + 1] = n.y;
    normData[i4 + 2] = n.z;
    normData[i4 + 3] = 1.0;
  }

  const posTex = new THREE.DataTexture(posData, SIM_W, SIM_H, THREE.RGBAFormat, THREE.FloatType);
  posTex.needsUpdate = true;
  const normTex = new THREE.DataTexture(normData, SIM_W, SIM_H, THREE.RGBAFormat, THREE.FloatType);
  normTex.needsUpdate = true;
  return { posTex, normTex };
}

/**
 * Pedestal Chamber with real PBR stepped stone plinths, overhead luminous halo ring light,
 * and 36,000 ping-pong GPGPU FBO sand particles sampled directly from real GLTF sculptures.
 */
export class ParticleMatrix {
  public readonly group = new THREE.Group();
  public readonly center = new THREE.Vector3(0, 122, -204);

  private readonly gpuCompute: GPUComputationRenderer;
  private readonly posVar: Variable;
  private readonly velVar: Variable;
  private readonly renderUniforms: {
    uPosTex: { value: THREE.Texture | null };
    uVelTex: { value: THREE.Texture | null };
    uNormA: { value: THREE.Texture };
    uNormB: { value: THREE.Texture };
    uBlend: { value: number };
    uPixelRatio: { value: number };
    uTime: { value: number };
  };

  private readonly targets: Array<{ posTex: THREE.DataTexture; normTex: THREE.DataTexture }>;
  private currentIdx = 0;
  private targetIdx = 0;
  private blendVal = 1;
  private morphBurst = 0;
  private readonly points: THREE.Points;
  private spinSpeedBoost = 0;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, assets: LoadedAssets) {
    this.group.position.copy(this.center);

    // 1. PBR Dark Slate Studio Floor & 3 Stepped Circular Plinths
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
      color: new THREE.Color('#272b32'),
      normalMap: plinthNor,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: plinthRough,
      roughness: 0.78,
      metalness: 0.14,
      envMapIntensity: 0.85,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(48, 72), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.45;
    floor.receiveShadow = true;

    const plinthMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#474e59'),
      map: plinthDiff,
      normalMap: plinthNor,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: plinthRough,
      roughness: 0.5,
      metalness: 0.25,
      envMapIntensity: 1.3,
    });
    plinthMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float pLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(pLum * 0.92, pLum * 0.95, pLum * 1.02), 0.92);`
      );
    };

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
        new THREE.MeshBasicMaterial({ color: '#d6dde6', transparent: true, opacity: 0.34 })
      );
      edge.rotation.x = Math.PI / 2;
      edge.position.y = p.y + p.h * 0.5;
      this.group.add(disc, edge);
    });
    this.group.add(floor);

    // 2. Overhead Halo Ring Light + Volumetric Downlight Shaft
    const haloRing = new THREE.Mesh(
      new THREE.TorusGeometry(2.55, 0.095, 18, 96),
      new THREE.MeshBasicMaterial({ color: '#ffffff' })
    );
    haloRing.rotation.x = Math.PI / 2;
    haloRing.position.y = 4.05;

    const haloLight = new THREE.PointLight('#ffffff', 22, 24, 1.5);
    haloLight.position.set(0, 3.7, 0);

    const beamGeo = new THREE.CylinderGeometry(2.45, 3.85, 6.4, 64, 1, true);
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
          // Smooth radial edge fade so cone never shows sharp geometric side seams
          float edgeFade = pow(abs(dot(N, V)), 2.6);
          float fadeY = smoothstep(0.0, 0.45, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
          float alpha = fadeY * edgeFade * 0.085;
          gl_FragColor = vec4(vec3(0.88, 0.92, 0.98), alpha);
        }
      `,
    });
    const lightCone = new THREE.Mesh(beamGeo, beamMat);
    lightCone.position.y = 0.85;

    this.group.add(haloRing, haloLight, lightCone);

    // 3. Sample 36,000 Surface Points from Real Scanned GLTF Sculptures + Braided Knot
    const knotGroup = new THREE.Group();
    const knotMesh = new THREE.Mesh(new THREE.TorusKnotGeometry(1.15, 0.36, 140, 24, 2, 3));
    knotGroup.add(knotMesh);

    this.targets = [
      sampleGroupSurfaces(assets.models.marbleBust, 1.55, 0.12),
      sampleGroupSurfaces(assets.models.catStatue, 1.5, 0.05),
      sampleGroupSurfaces(assets.models.gothicStatue, 1.52, 0.12),
      sampleGroupSurfaces(knotGroup, 1.0, 0.12),
    ];

    // 4. Initialize Ping-Pong GPUComputationRenderer
    this.gpuCompute = new GPUComputationRenderer(SIM_W, SIM_H, renderer);
    const canFloat =
      renderer.capabilities.isWebGL2 && Boolean(renderer.extensions.get('EXT_color_buffer_float'));
    this.gpuCompute.setDataType(canFloat ? THREE.FloatType : THREE.HalfFloatType);

    const dtPos = this.gpuCompute.createTexture();
    const dtVel = this.gpuCompute.createTexture();
    const initPos = this.targets[0].posTex.image.data as Float32Array;
    const dtPosArr = dtPos.image.data as Float32Array;
    const dtVelArr = dtVel.image.data as Float32Array;
    for (let i = 0; i < COUNT * 4; i++) {
      dtPosArr[i] = initPos[i];
      dtVelArr[i] = 0;
    }

    const posShader = /* glsl */ `
      uniform float uDelta;
      uniform float uTime;
      uniform sampler2D uTargetA;
      uniform sampler2D uTargetB;
      uniform float uBlend;

      void main() {
        vec2 uv = gl_FragCoord.xy / resolution.xy;
        vec4 posData = texture2D(texturePosition, uv);
        vec4 velData = texture2D(textureVelocity, uv);

        vec3 nextPos = posData.xyz + velData.xyz * uDelta;
        // Soft floor bounce above top plinth
        if (nextPos.y < -1.72) {
          nextPos.y = -1.72;
        }

        // Advance grain erosion life cycle cleanly
        float life = posData.w + uDelta * 0.24;
        if (life > 1.0) {
          life -= 1.0;
          // Respawn drifted sand grain cleanly near target surface
          vec3 tA = texture2D(uTargetA, uv).xyz;
          vec3 tB = texture2D(uTargetB, uv).xyz;
          vec3 tPos = mix(tA, tB, uBlend);
          if (velData.w > 0.55) {
            nextPos = tPos + vec3(0.08, 0.04, 0.08) * (life - 0.5);
          }
        }

        gl_FragColor = vec4(nextPos, life);
      }
    `;

    const velShader = /* glsl */ `
      uniform float uDelta;
      uniform float uTime;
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
        vec3 vel = velData.xyz;

        vec3 tA = texture2D(uTargetA, uv).xyz;
        vec3 tB = texture2D(uTargetB, uv).xyz;
        vec3 target = mix(tA, tB, uBlend);

        // ~22% of grains continuously catch a sweeping breeze and stream like flowing sand
        float windZone = smoothstep(0.35, -1.4, target.y) * 0.65 + 0.35;
        float windMask = smoothstep(0.76, 0.96, fract(seed + sin(target.x * 1.4 + uTime * 0.32) * 0.5 + 0.5)) * windZone;
        float isStreaming = clamp(windMask + uBurst, 0.0, 1.0);

        vec3 curl = curlNoise(pos * 0.72 + vec3(uTime * 0.28, uTime * 0.14, 0.0));
        vec3 windStream = curl * 1.9 + vec3(-1.35, 0.25, 0.35);

        // Anchored sand grains lock briskly to sculpted surface; streaming grains ride wind currents
        vec3 toTarget = (target - pos) * mix(11.5, 1.6, isStreaming);
        vel += (toTarget + windStream * (0.14 + isStreaming * 1.8)) * uDelta;

        // Interactive cursor wind repulsion
        vec3 fromCursor = pos - uCursor;
        float cDist = length(fromCursor);
        if (cDist < 1.85) {
          float push = (1.0 - cDist / 1.85);
          vel += normalize(fromCursor + vec3(0.001)) * push * 14.0 * uDelta;
        }

        vel *= exp(-uDelta * mix(7.2, 2.4, isStreaming));
        gl_FragColor = vec4(vel, isStreaming);
      }
    `;

    this.posVar = this.gpuCompute.addVariable('texturePosition', posShader, dtPos);
    this.velVar = this.gpuCompute.addVariable('textureVelocity', velShader, dtVel);
    this.gpuCompute.setVariableDependencies(this.posVar, [this.posVar, this.velVar]);
    this.gpuCompute.setVariableDependencies(this.velVar, [this.posVar, this.velVar]);

    this.posVar.material.uniforms.uDelta = { value: 0.016 };
    this.posVar.material.uniforms.uTime = { value: 0 };
    this.posVar.material.uniforms.uTargetA = { value: this.targets[0].posTex };
    this.posVar.material.uniforms.uTargetB = { value: this.targets[0].posTex };
    this.posVar.material.uniforms.uBlend = { value: 1 };

    this.velVar.material.uniforms.uDelta = { value: 0.016 };
    this.velVar.material.uniforms.uTime = { value: 0 };
    this.velVar.material.uniforms.uTargetA = { value: this.targets[0].posTex };
    this.velVar.material.uniforms.uTargetB = { value: this.targets[0].posTex };
    this.velVar.material.uniforms.uBlend = { value: 1 };
    this.velVar.material.uniforms.uBurst = { value: 0 };
    this.velVar.material.uniforms.uCursor = { value: new THREE.Vector3(999, 999, 999) };

    const initErr = this.gpuCompute.init();
    if (initErr) {
      console.warn('GPUComputationRenderer init warning:', initErr);
    }

    // 5. Render BufferGeometry referencing simulation UVs
    const refUvs = new Float32Array(COUNT * 2);
    const dummyPos = new Float32Array(COUNT * 3);
    const randSeeds = new Float32Array(COUNT);

    let ptr = 0;
    for (let y = 0; y < SIM_H; y++) {
      for (let x = 0; x < SIM_W; x++) {
        const idx = y * SIM_W + x;
        refUvs[ptr] = (x + 0.5) / SIM_W;
        refUvs[ptr + 1] = (y + 0.5) / SIM_H;
        randSeeds[idx] = Math.random();
        ptr += 2;
      }
    }

    const renderGeo = new THREE.BufferGeometry();
    renderGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
    renderGeo.setAttribute('aSimUv', new THREE.BufferAttribute(refUvs, 2));
    renderGeo.setAttribute('aSeed', new THREE.BufferAttribute(randSeeds, 1));

    this.renderUniforms = {
      uPosTex: { value: null },
      uVelTex: { value: null },
      uNormA: { value: this.targets[0].normTex },
      uNormB: { value: this.targets[0].normTex },
      uBlend: { value: 1 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uTime: { value: 0 },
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

        varying float vShade;
        varying float vStream;

        void main() {
          vec4 simPos = texture2D(uPosTex, aSimUv);
          vec4 simVel = texture2D(uVelTex, aSimUv);
          vec3 nA = texture2D(uNormA, aSimUv).xyz;
          vec3 nB = texture2D(uNormB, aSimUv).xyz;
          vec3 n = normalize(mix(nA, nB, uBlend));

          vec3 worldNorm = normalize(mat3(modelMatrix) * n);
          float haloDot = clamp(worldNorm.y * 0.62 + 0.38, 0.0, 1.0);
          float rim = pow(1.0 - abs(worldNorm.z), 1.8) * 0.32;

          vShade = clamp(haloDot * 0.82 + rim + aSeed * 0.14, 0.14, 1.0);
          vStream = clamp(simVel.w + length(simVel.xyz) * 0.18, 0.0, 1.0);

          vec4 mv = modelViewMatrix * vec4(simPos.xyz, 1.0);
          float dist = max(-mv.z, 1.0);
          gl_PointSize = (1.75 + aSeed * 1.65 + vStream * 0.9) * (15.0 * uPixelRatio / dist);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vShade;
        varying float vStream;

        void main() {
          vec2 uv = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(uv, uv);
          if (r2 > 1.0) discard;

          float z = sqrt(1.0 - r2);
          vec3 sphereN = normalize(vec3(uv.x, -uv.y, z));
          float grainLit = clamp(dot(sphereN, normalize(vec3(0.2, 0.88, 0.44))), 0.18, 1.0);

          vec3 shadowSlate = vec3(0.16, 0.18, 0.22);
          vec3 frostedSand = vec3(0.93, 0.95, 0.98);
          vec3 col = mix(shadowSlate, frostedSand, vShade * grainLit);
          col = mix(col, vec3(1.0), vStream * 0.38);

          float alpha = smoothstep(1.0, 0.45, r2) * (1.0 - vStream * 0.42);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.points = new THREE.Points(renderGeo, renderMat);
    this.points.frustumCulled = false;
    this.group.add(this.points);

    scene.add(this.group);
  }

  public setSculpture(mode: SculptureMode): void {
    const next = MODE_ORDER.indexOf(mode);
    if (next === -1 || next === this.targetIdx) return;

    this.currentIdx = this.targetIdx;
    this.targetIdx = next;
    this.blendVal = 0;
    this.morphBurst = 1.0;
    this.spinSpeedBoost = 1.6;

    this.posVar.material.uniforms.uTargetA.value = this.targets[this.currentIdx].posTex;
    this.posVar.material.uniforms.uTargetB.value = this.targets[this.targetIdx].posTex;
    this.velVar.material.uniforms.uTargetA.value = this.targets[this.currentIdx].posTex;
    this.velVar.material.uniforms.uTargetB.value = this.targets[this.targetIdx].posTex;
    this.renderUniforms.uNormA.value = this.targets[this.currentIdx].normTex;
    this.renderUniforms.uNormB.value = this.targets[this.targetIdx].normTex;
  }

  public setPixelRatio(dpr: number): void {
    this.renderUniforms.uPixelRatio.value = dpr;
  }

  public update(elapsed: number, delta: number, cursorWorld: THREE.Vector3 | null): void {
    const dt = Math.min(delta, 0.033);
    this.blendVal = Math.min(1, this.blendVal + dt * 1.85);
    this.morphBurst = Math.max(0, this.morphBurst - dt * 1.2);
    this.spinSpeedBoost = Math.max(0, this.spinSpeedBoost - dt * 1.9);

    this.posVar.material.uniforms.uDelta.value = dt;
    this.posVar.material.uniforms.uTime.value = elapsed;
    this.posVar.material.uniforms.uBlend.value = this.blendVal;

    this.velVar.material.uniforms.uDelta.value = dt;
    this.velVar.material.uniforms.uTime.value = elapsed;
    this.velVar.material.uniforms.uBlend.value = this.blendVal;
    this.velVar.material.uniforms.uBurst.value = this.morphBurst;

    if (cursorWorld) {
      const local = this.points.worldToLocal(cursorWorld.clone());
      this.velVar.material.uniforms.uCursor.value.lerp(local, Math.min(1, dt * 12));
    } else {
      this.velVar.material.uniforms.uCursor.value.set(999, 999, 999);
    }

    this.gpuCompute.compute();

    this.renderUniforms.uPosTex.value = this.gpuCompute.getCurrentRenderTarget(this.posVar).texture;
    this.renderUniforms.uVelTex.value = this.gpuCompute.getCurrentRenderTarget(this.velVar).texture;
    this.renderUniforms.uBlend.value = this.blendVal;
    this.renderUniforms.uTime.value = elapsed;

    this.points.rotation.y += dt * (0.24 + this.spinSpeedBoost * 1.25);
  }
}
