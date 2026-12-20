import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';
import { patchMaterialWithEnvAndSnow, SharedEnvironmentUniforms } from '../utils/snowShader';
import { sampleAlpineHeight } from './TerrainSystem';

export interface TelemetryPoint {
  x: number;
  y: number;
  code: string;
}

interface BrickState {
  basePos: THREE.Vector3;
  baseQuat: THREE.Quaternion;
  baseScale: THREE.Vector3;
  normal: THREE.Vector3;
  code: string;
  mass: number;
  push: number;
  vel: number;
  wobble: number;
  wobbleVel: number;
  prevPush: number;
  neighbors: number[]; // precomputed 4 nearest brick indices (zero-alloc hover!)
  shade: number;
}

interface DustPuff {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
}

const MAX_DUST_PARTICLES = 120;
const GROUND_FOG_COUNT = 22;

/**
 * Shared chiseled snow/stone brick geometry with baked vertex ambient occlusion
 * (darker at contact seams, bottom faces, and rear corners).
 */
function createUnitChiseledBrickGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 5, 4, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const az = Math.abs(z);

    // Subtle chamfer along corners for natural chipped ice-slate silhouette
    const edgeFactor =
      (ax > 0.36 ? 1 : 0) + (ay > 0.36 ? 1 : 0) + (az > 0.36 ? 1 : 0);
    if (edgeFactor >= 2) {
      x *= 0.94;
      y *= 0.92;
      z *= 0.95;
    }

    const chip =
      Math.sin(x * 11.4 + y * 7.1) * Math.cos(z * 12.7 - x * 6.3) * 0.022;
    pos.setXYZ(i, x + chip, y + chip * 0.65, z + chip * 0.75);

    // Baked vertex AO: bottom & inner seam edges darker so blocks interlock visually
    const bottomAo = THREE.MathUtils.lerp(0.58, 1.0, THREE.MathUtils.clamp(y + 0.5, 0, 1));
    const seamAo = edgeFactor >= 2 ? 0.82 : 1.0;
    const innerAo = z < -0.25 ? 0.78 : 1.0;
    const ao = bottomAo * seamAo * innerAo;
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao * 1.03; // faint cool shadow tint in crevices
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Photorealistic PBR Igloo Hero Monument:
 * - Merged single InstancedMesh draw call (~75 interlocking blocks)
 * - Mass-spring-damper brick physics (stiffness ~140, damping ~14, varied mass, wobble on release)
 * - Snow dust particle shower when displaced bricks settle
 * - Baked vertex AO + world-normal snow/frost accumulation on top & north faces
 * - Photometric warm-neutral recessed interior core glow with subtle 2-octave flicker
 * - Low-lying sun- & core-lit ground fog volume hugging the snow base (no upper-dome washout)
 */
export class IglooHero {
  public readonly group = new THREE.Group();
  public readonly hitMeshes: THREE.Mesh[] = [];
  public readonly center = new THREE.Vector3(0, 0, 0);
  public readonly doorWorldPos = new THREE.Vector3();

  private readonly bricks: BrickState[] = [];
  private readonly instancedBricks: THREE.InstancedMesh;
  private readonly instanceGlowAttr: THREE.InstancedBufferAttribute;
  private readonly glowData: Float32Array;

  private readonly coreUniforms = { uTime: { value: 0 }, uFlicker: { value: 1.0 } };
  private readonly innerLight: THREE.PointLight;
  private readonly doorwayLight: THREE.PointLight;
  private readonly portalAngle = 0.54;

  // Low-lying wind-driven ground fog hugging the base & doorway
  private readonly groundFogMeshes: Array<{
    sprite: THREE.Sprite;
    baseX: number;
    baseY: number;
    baseZ: number;
    phase: number;
    baseOpacity: number;
  }> = [];

  // Settling snow dust puffs
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly dustPositions: Float32Array;
  private readonly dustAlphas: Float32Array;
  private readonly dustPool: DustPuff[] = [];
  private dustCursor = 0;

  // Zero-allocation scratch objects
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpWobble = new THREE.Quaternion();
  private readonly tmpAxis = new THREE.Vector3(0, 1, 0);
  private readonly tmpWorld = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly telemetryOut: TelemetryPoint[] = [];
  private hoveredBrickIdx = -1;
  private activeNeighborFlags = new Uint8Array(0);
  private reducedMotion = false;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    shared: SharedEnvironmentUniforms
  ) {
    const baseY = sampleAlpineHeight(0, 0) - 0.06;
    this.center.set(0, baseY, 0);
    this.group.position.copy(this.center);

    const domeRadius = 2.68;

    this.doorWorldPos.set(
      Math.sin(this.portalAngle) * 3.55,
      baseY + 0.92,
      Math.cos(this.portalAngle) * 3.55
    );

    // 1. Recessed Photometric Warm-Neutral Interior Glow Core (no harsh flat floor oval!)
    const coreGeo = new THREE.SphereGeometry(domeRadius * 0.78, 32, 20, 0, Math.PI * 2, 0.08, Math.PI * 0.44);
    const coreMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: true,
      side: THREE.BackSide,
      uniforms: this.coreUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vPos;
        void main() {
          vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFlicker;
        varying vec3 vPos;
        void main() {
          float h = clamp(vPos.y / 2.1, 0.0, 1.0);
          // Warm-neutral refuge light inside cool arctic exterior
          vec3 warmBase = vec3(1.18, 0.96, 0.76);
          vec3 coolCrown = vec3(0.95, 0.94, 0.92);
          float falloff = smoothstep(0.0, 0.28, h);
          vec3 glow = mix(warmBase * 0.45, mix(warmBase, coolCrown, h), falloff) * uFlicker;
          gl_FragColor = vec4(glow, 0.92);
        }
      `,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = 0.08;
    this.group.add(coreMesh);

    // Dark recessed packed-snow floor inside dome so doorway never exposes bright flat oval
    const innerFloor = new THREE.Mesh(
      new THREE.CircleGeometry(domeRadius * 0.86, 32),
      new THREE.MeshStandardMaterial({
        color: '#2e3540',
        roughness: 0.95,
        metalness: 0.0,
      })
    );
    innerFloor.rotation.x = -Math.PI / 2;
    innerFloor.position.y = 0.14;
    innerFloor.receiveShadow = true;
    this.group.add(innerFloor);

    // Soft photometric interior & threshold lights (flicker driven in update)
    this.innerLight = new THREE.PointLight('#ffdfbf', 7.5, 11.0, 1.9);
    this.innerLight.position.set(0, 1.25, 0);
    this.group.add(this.innerLight);

    this.doorwayLight = new THREE.PointLight('#ffe8cf', 3.8, 8.5, 1.8);
    this.doorwayLight.position.set(
      Math.sin(this.portalAngle) * 3.1,
      0.88,
      Math.cos(this.portalAngle) * 3.1
    );
    this.group.add(this.doorwayLight);

    // 2. Interlocking Brick Layout (dome courses + capstone + grounded arched tunnel)
    const brickSpecs: Array<{
      pos: THREE.Vector3;
      normal: THREE.Vector3;
      quat: THREE.Quaternion;
      scale: THREE.Vector3;
      seed: number;
    }> = [];

    const lookHelper = new THREE.Object3D();

    const courses = [
      { lat: 0.09, count: 18, h: 0.62, d: 0.58 },
      { lat: 0.34, count: 16, h: 0.58, d: 0.56 },
      { lat: 0.59, count: 14, h: 0.55, d: 0.52 },
      { lat: 0.85, count: 11, h: 0.51, d: 0.48 },
      { lat: 1.12, count: 8, h: 0.48, d: 0.44 },
    ];

    let seedIdx = 1;
    courses.forEach((course, rowIdx) => {
      const r = domeRadius * Math.cos(course.lat);
      const arcStep = (Math.PI * 2) / course.count;
      // Slightly wider bricks (0.985) eliminate harsh wide gaps while preserving glowing mortar seams
      const brickWidth = r * arcStep * 0.985;

      for (let i = 0; i < course.count; i++) {
        const theta = i * arcStep + (rowIdx % 2) * (arcStep * 0.5);
        const diff = Math.atan2(
          Math.sin(theta - this.portalAngle),
          Math.cos(theta - this.portalAngle)
        );
        if (rowIdx <= 1 && Math.abs(diff) < 0.38) continue;

        const seed = ((seedIdx++ * 0.371) % 1);
        const normal = new THREE.Vector3(
          Math.sin(theta) * Math.cos(course.lat),
          Math.sin(course.lat),
          Math.cos(theta) * Math.cos(course.lat)
        ).normalize();

        const basePos = normal.clone().multiplyScalar(domeRadius + (seed - 0.5) * 0.032);
        basePos.y -= 0.05; // sink slightly into snow skirt for solid contact
        lookHelper.position.copy(basePos);
        lookHelper.lookAt(basePos.x + normal.x, basePos.y + normal.y, basePos.z + normal.z);

        brickSpecs.push({
          pos: basePos,
          normal,
          quat: lookHelper.quaternion.clone(),
          scale: new THREE.Vector3(brickWidth, course.h, course.d),
          seed,
        });
      }
    });

    // Capstone block
    brickSpecs.push({
      pos: new THREE.Vector3(0, domeRadius - 0.02, 0),
      normal: new THREE.Vector3(0, 1, 0),
      quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.3, 0)),
      scale: new THREE.Vector3(1.18, 0.42, 1.18),
      seed: 0.52,
    });

    // Grounded Arched Entrance Tunnel (angles span all the way down into snow)
    const tunnelDir = new THREE.Vector3(Math.sin(this.portalAngle), 0, Math.cos(this.portalAngle));
    const tunnelRight = new THREE.Vector3(tunnelDir.z, 0, -tunnelDir.x);
    const archDepths = [2.42, 2.98, 3.54];
    const archAngles = [-1.22, -0.82, -0.41, 0, 0.41, 0.82, 1.22];

    archDepths.forEach((distForward, ringIdx) => {
      archAngles.forEach((ang, archIdx) => {
        const seed = (((ringIdx * 7 + archIdx + 3) * 0.29) % 1);
        const archR = 1.04;
        const localSide = Math.sin(ang) * archR;
        const localUp = Math.cos(ang) * archR + 0.14;

        const basePos = tunnelDir
          .clone()
          .multiplyScalar(distForward)
          .addScaledVector(tunnelRight, localSide)
          .add(new THREE.Vector3(0, localUp, 0));

        const outward = tunnelRight
          .clone()
          .multiplyScalar(Math.sin(ang))
          .add(new THREE.Vector3(0, Math.cos(ang), 0))
          .normalize();

        lookHelper.position.copy(basePos);
        lookHelper.lookAt(basePos.x + tunnelDir.x, basePos.y + tunnelDir.y, basePos.z + tunnelDir.z);
        lookHelper.rotateZ(-ang);

        brickSpecs.push({
          pos: basePos,
          normal: outward,
          quat: lookHelper.quaternion.clone(),
          scale: new THREE.Vector3(0.49, 0.48, 0.56),
          seed,
        });
      });
    });

    // 3. Build single shared InstancedMesh + shared PBR snow-accumulated material (1 draw call!)
    const unitGeo = createUnitChiseledBrickGeometry();
    this.glowData = new Float32Array(brickSpecs.length);
    this.instanceGlowAttr = new THREE.InstancedBufferAttribute(this.glowData, 1);
    unitGeo.setAttribute('aPushGlow', this.instanceGlowAttr);

    const brickDiff = assets.cliffTextures.map.clone();
    brickDiff.repeat.set(0.55, 0.55);
    brickDiff.needsUpdate = true;
    const brickNor = assets.cliffTextures.normalMap.clone();
    brickNor.repeat.set(0.55, 0.55);
    brickNor.needsUpdate = true;
    const brickRough = assets.cliffTextures.roughnessMap.clone();
    brickRough.repeat.set(0.55, 0.55);
    brickRough.needsUpdate = true;

    const brickMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#748294'),
      map: brickDiff,
      normalMap: brickNor,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: brickRough,
      roughness: 0.78,
      metalness: 0.06,
      vertexColors: true,
      envMapIntensity: 1.05,
    });

    patchMaterialWithEnvAndSnow(brickMat, shared, {
      snowStrength: 0.88,
      snowThreshold: 0.36,
      desaturateRock: 0.9,
      enableSparkle: true,
      customCacheKey: 'igloo-instanced-brick-v2',
      extraVertexCommon: `
        attribute float aPushGlow;
        varying float vPushGlow;
      `,
      extraVertexBegin: `
        vPushGlow = aPushGlow;
      `,
      extraFragmentCommon: `
        varying float vPushGlow;
        uniform float uIglooFlicker;
      `,
      extraEmissive: `
        float _distCenter = length(vEnvWorldPos.xz);
        float _seamLeak = smoothstep(2.95, 1.75, _distCenter) * 0.24 * uIglooFlicker;
        totalEmissiveRadiance += vec3(1.0, 0.88, 0.74) * _seamLeak;
        totalEmissiveRadiance += vec3(0.86, 0.94, 1.0) * vPushGlow * 0.55;
      `,
      extraUniforms: {
        uIglooFlicker: { value: 1.0 },
      },
    });

    // Save uniform ref safely after first compile? Better: bind uniform directly via coreUniforms.uFlicker
    const flickerRef = this.coreUniforms.uFlicker;
    const origOnBefore = brickMat.onBeforeCompile;
    brickMat.onBeforeCompile = (shader, renderer) => {
      origOnBefore(shader, renderer);
      shader.uniforms.uIglooFlicker = flickerRef;
    };

    this.instancedBricks = new THREE.InstancedMesh(unitGeo, brickMat, brickSpecs.length);
    this.instancedBricks.castShadow = true;
    this.instancedBricks.receiveShadow = true;

    const proxyGeo = new THREE.BoxGeometry(1, 1, 1);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });

    brickSpecs.forEach((spec, idx) => {
      const shade = 0.78 + spec.seed * 0.26;
      const mass = 0.82 + spec.seed * 0.42;

      this.bricks.push({
        basePos: spec.pos,
        baseQuat: spec.quat,
        baseScale: spec.scale,
        normal: spec.normal,
        code: String(idx + 1).padStart(2, '0'),
        mass,
        push: 0,
        vel: 0,
        wobble: 0,
        wobbleVel: 0,
        prevPush: 0,
        neighbors: [],
        shade,
      });

      this.tmpMat.compose(spec.pos, spec.quat, spec.scale);
      this.instancedBricks.setMatrixAt(idx, this.tmpMat);
      this.tmpColor.setRGB(shade * 0.9, shade * 0.95, shade * 1.02);
      this.instancedBricks.setColorAt(idx, this.tmpColor);

      // Lightweight proxy collider box for 30 Hz raycasting
      const proxy = new THREE.Mesh(proxyGeo, proxyMat);
      proxy.position.copy(spec.pos);
      proxy.quaternion.copy(spec.quat);
      proxy.scale.copy(spec.scale);
      proxy.userData.brickIndex = idx;
      this.group.add(proxy);
      this.hitMeshes.push(proxy);
    });

    this.instancedBricks.instanceMatrix.needsUpdate = true;
    if (this.instancedBricks.instanceColor) this.instancedBricks.instanceColor.needsUpdate = true;
    this.group.add(this.instancedBricks);

    // Precompute each brick's 4 nearest neighbors ONCE (zero-allocation hover lookup!)
    this.activeNeighborFlags = new Uint8Array(this.bricks.length);
    const distArr: Array<{ i: number; d: number }> = new Array(this.bricks.length);
    for (let i = 0; i < this.bricks.length; i++) {
      const bi = this.bricks[i].basePos;
      for (let j = 0; j < this.bricks.length; j++) {
        distArr[j] = { i: j, d: bi.distanceToSquared(this.bricks[j].basePos) };
      }
      distArr.sort((a, b) => a.d - b.d);
      this.bricks[i].neighbors = [
        distArr[0].i,
        distArr[1].i,
        distArr[2].i,
        distArr[3].i,
      ];
    }

    // 4. Low-lying wind-driven ground fog volume hugging snow & doorway (never washing out upper dome!)
    for (let i = 0; i < GROUND_FOG_COUNT; i++) {
      const spMat = new THREE.SpriteMaterial({
        map: assets.mistSprite,
        color: i % 3 === 0 ? '#ffe9d2' : '#c6d6e8',
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(spMat);
      const angle = (i / GROUND_FOG_COUNT) * Math.PI * 2;
      const dist = 3.1 + (i % 4) * 0.72;
      const sx = Math.cos(angle) * dist;
      const sz = Math.sin(angle) * dist;
      const sy = 0.24 + (i % 3) * 0.14;
      sprite.position.set(sx, sy, sz);
      const scaleW = 2.8 + (i % 3) * 1.15;
      sprite.scale.set(scaleW, scaleW * 0.34, 1);
      this.group.add(sprite);
      this.groundFogMeshes.push({
        sprite,
        baseX: sx,
        baseY: sy,
        baseZ: sz,
        phase: i * 0.91,
        baseOpacity: 0.08 + (i % 3) * 0.03,
      });
    }

    // 5. Settling snow dust particle shower (triggered when hovered bricks fall back)
    this.dustPositions = new Float32Array(MAX_DUST_PARTICLES * 3);
    this.dustAlphas = new Float32Array(MAX_DUST_PARTICLES);
    for (let i = 0; i < MAX_DUST_PARTICLES; i++) {
      this.dustPool.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, maxLife: 1 });
      this.dustPositions[i * 3 + 1] = -999;
    }

    this.dustGeo = new THREE.BufferGeometry();
    this.dustGeo.setAttribute('position', new THREE.BufferAttribute(this.dustPositions, 3));
    this.dustGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.dustAlphas, 1));

    const dustMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(24.0 / max(-mv.z, 1.0), 1.5, 10.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float s = smoothstep(0.5, 0.08, d) * vAlpha;
          if (s < 0.01) discard;
          gl_FragColor = vec4(vec3(0.92, 0.96, 1.0), s * 0.72);
        }
      `,
    });
    this.group.add(new THREE.Points(this.dustGeo, dustMat));

    scene.add(this.group);
  }

  public setHoveredBrick(index: number): void {
    this.hoveredBrickIdx = index;
  }

  public setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  private spawnDustFromBrick(b: BrickState): void {
    for (let k = 0; k < 3; k++) {
      const p = this.dustPool[this.dustCursor];
      this.dustCursor = (this.dustCursor + 1) % MAX_DUST_PARTICLES;
      p.x = b.basePos.x + (Math.random() - 0.5) * b.baseScale.x * 0.85;
      p.y = b.basePos.y - b.baseScale.y * 0.35;
      p.z = b.basePos.z + (Math.random() - 0.5) * b.baseScale.z * 0.85;
      p.vx = b.normal.x * (0.2 + Math.random() * 0.35) + (Math.random() - 0.5) * 0.25;
      p.vy = -0.15 + Math.random() * 0.35;
      p.vz = b.normal.z * (0.2 + Math.random() * 0.35) + (Math.random() - 0.5) * 0.25;
      p.life = 0;
      p.maxLife = 0.65 + Math.random() * 0.55;
    }
  }

  public update(
    elapsed: number,
    delta: number,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
    windDir: THREE.Vector3,
    windGust: number
  ): TelemetryPoint[] {
    const dt = Math.min(delta, 0.033);
    this.coreUniforms.uTime.value = elapsed;

    // Two-octave photometric refuge flicker (~2-6 Hz, ±3%)
    const flick = this.reducedMotion
      ? 1.0
      : 1.0 + Math.sin(elapsed * 14.3) * 0.018 + Math.sin(elapsed * 31.7 + 1.1) * 0.012;
    this.coreUniforms.uFlicker.value = flick;
    this.innerLight.intensity = 7.5 * flick;
    this.doorwayLight.intensity = 3.8 * flick;

    // Ground fog drifts smoothly along shared wind direction & gust envelope
    const fogWind = 0.4 + windGust * 0.9;
    for (let i = 0; i < this.groundFogMeshes.length; i++) {
      const m = this.groundFogMeshes[i];
      const wave = Math.sin(elapsed * 0.38 * fogWind + m.phase);
      m.sprite.position.x = m.baseX + windDir.x * wave * 0.72;
      m.sprite.position.z = m.baseZ + windDir.z * wave * 0.72;
      m.sprite.position.y = m.baseY + Math.cos(elapsed * 0.28 + m.phase) * 0.08;
      (m.sprite.material as THREE.SpriteMaterial).opacity =
        m.baseOpacity * (0.75 + windGust * 0.45);
    }

    // Reset neighbor flags without allocating
    this.activeNeighborFlags.fill(0);
    if (this.hoveredBrickIdx >= 0 && this.hoveredBrickIdx < this.bricks.length) {
      const nbs = this.bricks[this.hoveredBrickIdx].neighbors;
      for (let k = 0; k < nbs.length; k++) {
        this.activeNeighborFlags[nbs[k]] = nbs[k] === this.hoveredBrickIdx ? 2 : 1;
      }
    }

    this.telemetryOut.length = 0;
    let matrixDirty = false;
    let glowDirty = false;

    const kStiff = 140.0;
    const cDamp = 14.0;

    for (let i = 0; i < this.bricks.length; i++) {
      const b = this.bricks[i];
      const flag = this.activeNeighborFlags[i];
      const target = flag === 2 ? 1.0 : flag === 1 ? 0.62 : 0.0;

      // Second-order mass-spring-damper per brick
      const force = kStiff * (target - b.push) - cDamp * b.vel;
      b.vel += (force / b.mass) * dt;
      b.push += b.vel * dt;
      if (Math.abs(b.push) < 0.0005 && Math.abs(b.vel) < 0.0005 && target === 0) {
        b.push = 0;
        b.vel = 0;
      }

      // Rotational wobble on release/settle
      const wobbleTarget = target > 0 ? 0.035 * (flag === 2 ? 1 : 0.5) : 0;
      const wForce = 95.0 * (wobbleTarget - b.wobble) - 9.0 * b.wobbleVel;
      b.wobbleVel += wForce * dt;
      b.wobble += b.wobbleVel * dt;

      // Spawn snow dust puff when brick crosses settling threshold downward
      if (b.prevPush > 0.14 && b.push <= 0.14 && target === 0) {
        this.spawnDustFromBrick(b);
      }
      b.prevPush = b.push;

      if (b.push > 0.0001 || Math.abs(b.wobble) > 0.0001 || this.glowData[i] !== 0) {
        this.tmpPos.copy(b.basePos).addScaledVector(b.normal, b.push * 0.36);
        this.tmpWobble.setFromAxisAngle(this.tmpAxis, b.wobble);
        this.tmpQuat.copy(b.baseQuat).multiply(this.tmpWobble);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, b.baseScale);
        this.instancedBricks.setMatrixAt(i, this.tmpMat);
        matrixDirty = true;

        const gVal = THREE.MathUtils.clamp(b.push, 0, 1);
        if (Math.abs(this.glowData[i] - gVal) > 0.002) {
          this.glowData[i] = gVal;
          glowDirty = true;
        }
      }

      if (flag > 0 && b.push > 0.12) {
        this.tmpWorld.copy(b.basePos).addScaledVector(b.normal, b.push * 0.36).add(this.center);
        this.tmpWorld.project(camera);
        this.telemetryOut.push({
          x: (this.tmpWorld.x * 0.5 + 0.5) * viewportW,
          y: (-this.tmpWorld.y * 0.5 + 0.5) * viewportH,
          code: b.code,
        });
      }
    }

    if (matrixDirty) this.instancedBricks.instanceMatrix.needsUpdate = true;
    if (glowDirty) this.instanceGlowAttr.needsUpdate = true;

    // Update settling dust particles
    let dustDirty = false;
    for (let i = 0; i < MAX_DUST_PARTICLES; i++) {
      const p = this.dustPool[i];
      if (p.life < p.maxLife && p.y > -500) {
        p.life += dt;
        p.vy -= 1.8 * dt; // gravity
        p.vx += windDir.x * windGust * 0.35 * dt;
        p.vz += windDir.z * windGust * 0.35 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const norm = p.life / p.maxLife;
        this.dustPositions[i * 3] = p.x;
        this.dustPositions[i * 3 + 1] = p.y;
        this.dustPositions[i * 3 + 2] = p.z;
        this.dustAlphas[i] = Math.sin(norm * Math.PI) * (1 - norm * 0.4);
        dustDirty = true;
      } else if (this.dustAlphas[i] !== 0) {
        this.dustAlphas[i] = 0;
        this.dustPositions[i * 3 + 1] = -999;
        dustDirty = true;
      }
    }
    if (dustDirty) {
      (this.dustGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.dustGeo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    }

    return this.telemetryOut;
  }

  public dispose(): void {
    this.instancedBricks.geometry.dispose();
    (this.instancedBricks.material as THREE.Material).dispose();
    this.dustGeo.dispose();
    this.groundFogMeshes.forEach((m) => (m.sprite.material as THREE.Material).dispose());
  }
}
