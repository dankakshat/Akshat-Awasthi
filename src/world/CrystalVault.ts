import * as THREE from 'three';
import { ProjectItem } from '../data/portfolio';
import { LoadedAssets } from '../engine/AssetLibrary';
import { Spring1D } from '../utils/math';
import { patchMaterialWithEnvAndSnow, SharedEnvironmentUniforms } from '../utils/snowShader';

export interface IceSlabInstance {
  project: ProjectItem;
  index: number;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  position: THREE.Vector3;
  cameraPosition: THREE.Vector3;
  lookTarget: THREE.Vector3;
  tlAnchor: THREE.Object3D;
  trAnchor: THREE.Object3D;
  brAnchor: THREE.Object3D;
  isHovered: boolean;
  hoverAmount: number;
  update: (
    elapsed: number,
    delta: number,
    pointerX: number,
    pointerY: number,
    windGust: number,
    sunDir: THREE.Vector3
  ) => void;
}

function seededRand(seed: number): () => number {
  let s = (seed + 1) * 7919 + 104729;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

/**
 * High-resolution jagged fractured glacial slab geometry + derived analytic
 * thickness texture (thick core absorbs Beer-Lambert light; thin cleaved edges transmit clearly).
 */
function buildSculptedIceSlabGeometry(seed: number): THREE.BufferGeometry {
  const rand = seededRand(seed);
  const geo = new THREE.BoxGeometry(2.65, 4.05, 1.72, 22, 30, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  const cleavePlanes = Array.from({ length: 9 }, () => ({
    normal: new THREE.Vector3(rand() * 2 - 1, (rand() * 2 - 1) * 0.85, rand() * 2 - 1).normalize(),
    dist: 1.38 + rand() * 0.62,
  }));

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    const coarse = Math.sin(v.y * 2.1 + v.x * 1.8 + seed) * Math.cos(v.z * 2.6 - v.y * 1.4);
    const fine = Math.sin(v.x * 7.5 + v.y * 6.2) * Math.cos(v.z * 8.1) * 0.04;
    v.x += coarse * 0.15 + fine;
    v.y += Math.sin(v.z * 2.8 + v.x * 2.1 + seed) * 0.13 + fine;
    v.z += coarse * 0.11 - fine;

    const yNorm = v.y / 2.02;
    const tipTaper = yNorm < -0.38 ? 1.0 - (-0.38 - yNorm) * 0.3 : 1.0;
    v.x *= tipTaper;
    v.z *= tipTaper;

    for (const pl of cleavePlanes) {
      const d = v.dot(pl.normal);
      if (d > pl.dist) {
        v.addScaledVector(pl.normal, (pl.dist - d) * 0.88);
      }
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates an analytic edge-to-core Beer-Lambert thickness DataTexture:
 * thin at cleaved edges (bright transmission), thicker in central core.
 */
function createSlabThicknessMap(size = 128): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = (y / (size - 1)) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = (x / (size - 1)) * 2 - 1;
      const radial = Math.hypot(nx * 1.05, ny * 0.92);
      const thickness = THREE.MathUtils.clamp(1.0 - Math.pow(radial, 1.55) * 0.72, 0.18, 1.0);
      const val = Math.round(thickness * 255);
      const i4 = (y * size + x) * 4;
      data[i4] = val;
      data[i4 + 1] = val;
      data[i4 + 2] = val;
      data[i4 + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function selectInnerModel(
  index: number,
  assets: LoadedAssets,
  shared: SharedEnvironmentUniforms
): THREE.Group {
  const variant = index % 4;
  const clone =
    variant === 0
      ? assets.models.marbleBust.clone()
      : variant === 1
        ? assets.models.catStatue.clone()
        : variant === 2
          ? assets.models.gothicStatue.clone()
          : assets.models.boulder.clone();

  // Safety margin so ears/crowns never poke through top rim of glacial slab
  clone.scale.multiplyScalar(variant === 3 ? 0.52 : variant === 1 ? 0.88 : 0.92);

  clone.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
      const m = child.material.clone();
      m.envMapIntensity = 1.15;
      m.roughness = Math.min(0.84, (m.roughness ?? 0.6) * 0.92);
      patchMaterialWithEnvAndSnow(m, shared, {
        snowStrength: 0.16,
        snowThreshold: 0.68,
        desaturateRock: 0.42,
        enableSparkle: false,
        customCacheKey: `slab-specimen-v2-${variant}`,
      });
      child.material = m;
    }
  });

  if (variant === 3) {
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#b4c2d2',
      metalness: 0.88,
      roughness: 0.2,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.045, 14, 56), ringMat);
    ring.rotation.x = 0.65;
    clone.add(ring);
  }

  return clone;
}

/**
 * Adds suspended micro-bubbles and hairline internal fracture planes inside the ice
 * so slabs read unmistakably as glacial ice rather than clean synthetic glass.
 */
function createInternalIceLife(seed: number): THREE.Group {
  const rand = seededRand(seed + 101);
  const g = new THREE.Group();

  // 1. Trapped micro-bubbles (single InstancedMesh draw call)
  const bubbleCount = 85;
  const bGeo = new THREE.IcosahedronGeometry(0.025, 0);
  const bMat = new THREE.MeshBasicMaterial({
    color: '#eef6ff',
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const bubbles = new THREE.InstancedMesh(bGeo, bMat, bubbleCount);
  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();

  for (let i = 0; i < bubbleCount; i++) {
    // Cluster bubbles near outer perimeter and trapped air streaks
    const angle = rand() * Math.PI * 2;
    const rad = 0.48 + rand() * 0.52;
    pos.set(
      Math.cos(angle) * rad * 0.92,
      (rand() - 0.5) * 3.1,
      Math.sin(angle) * rad * 0.52
    );
    const s = 0.45 + rand() * 1.4;
    scl.set(s, s * (1 + rand() * 1.1), s); // slightly elongated trapped air columns
    mat.compose(pos, quat, scl);
    bubbles.setMatrixAt(i, mat);
  }
  bubbles.instanceMatrix.needsUpdate = true;
  g.add(bubbles);

  // 2. Subtle internal hairline fracture planes catching raking highlights
  const fracGeo = new THREE.PlaneGeometry(1.1, 1.5);
  const fracMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNorm;
      void main() {
        vUv = uv;
        vNorm = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNorm;
      void main() {
        vec2 p = vUv * 2.0 - 1.0;
        float r = length(p);
        if (r > 1.0) discard;
        float crack = smoothstep(0.06, 0.0, abs(sin(p.x * 4.5 + p.y * 3.2) * 0.5)) * (1.0 - r);
        float sheen = (0.35 + 0.65 * abs(vNorm.z)) * smoothstep(1.0, 0.3, r);
        gl_FragColor = vec4(vec3(0.76, 0.88, 1.0), (crack * 0.14 + sheen * 0.045));
      }
    `,
  });
  for (let i = 0; i < 3; i++) {
    const plane = new THREE.Mesh(fracGeo, fracMat);
    plane.position.set((rand() - 0.5) * 0.6, (rand() - 0.5) * 1.5, (rand() - 0.5) * 0.35);
    plane.rotation.set(rand() * 1.2, rand() * 3.14, rand() * 1.4);
    plane.scale.setScalar(0.55 + rand() * 0.5);
    g.add(plane);
  }

  return g;
}

/**
 * Sky-suspended refractive glacial crystal vaults with:
 * - Beer-Lambert analytic thicknessMap (thin edges transmit, thick cores absorb cold slate-cyan)
 * - Frost/rime edge roughness + internal micro-bubbles & hairline fractures
 * - Animated Voronoi caustic halo reacting to the solar direction
 * - Spring-based buoyancy hover & tilt physics (zero sine stiffness!)
 * - Zero-allocation persistent visibleHitMeshes array
 */
export class CrystalVault {
  public readonly group = new THREE.Group();
  public readonly slabs: IceSlabInstance[] = [];
  public readonly hitMeshes: THREE.Mesh[] = [];
  public readonly visibleHitMeshes: THREE.Mesh[] = [];

  private readonly thicknessMap: THREE.DataTexture;
  private readonly iceNormal: THREE.DataTexture;
  private readonly iceRough: THREE.DataTexture;

  constructor(
    scene: THREE.Scene,
    featuredProjects: ProjectItem[],
    assets: LoadedAssets,
    shared: SharedEnvironmentUniforms
  ) {
    this.thicknessMap = createSlabThicknessMap(128);

    this.iceNormal = assets.iceNormalMap.clone();
    this.iceNormal.repeat.set(2.2, 2.8);
    this.iceNormal.needsUpdate = true;

    this.iceRough = assets.iceRoughnessMap.clone();
    this.iceRough.repeat.set(2.2, 2.8);
    this.iceRough.needsUpdate = true;

    const causticGeo = new THREE.PlaneGeometry(5.6, 5.6);

    featuredProjects.forEach((project, idx) => {
      const x = (idx % 2 === 0 ? -1 : 1) * 1.25;
      const y = 20 + idx * 17;
      const z = -22 - idx * 24;

      const root = new THREE.Group();
      root.position.set(x, y, z);
      root.rotation.z = idx % 2 === 0 ? -0.14 : 0.13;

      // 1. Physical Glacial Ice Material (Beer-Lambert thicknessMap + IOR 1.31 + prism dispersion + frost clearcoat)
      const slabGeo = buildSculptedIceSlabGeometry(idx + 5);
      const iceMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#dce8f4'),
        transmission: 0.95,
        ior: 1.31,
        thickness: 2.9,
        thicknessMap: this.thicknessMap,
        dispersion: 4.8,
        roughness: 0.24,
        roughnessMap: this.iceRough,
        normalMap: this.iceNormal,
        normalScale: new THREE.Vector2(1.05, 1.05),
        metalness: 0.0,
        attenuationColor: new THREE.Color('#6f8aa8'),
        attenuationDistance: 3.4,
        envMapIntensity: 1.6,
        clearcoat: 0.55,
        clearcoatRoughness: 0.18,
        clearcoatRoughnessMap: this.iceRough,
      });

      const slabMesh = new THREE.Mesh(slabGeo, iceMat);

      // 2. Real Opaque Sculpted GLTF Specimen Frozen Inside + Internal Bubbles/Fractures
      const innerModel = selectInnerModel(idx, assets, shared);
      const internalLife = createInternalIceLife(idx + 17);

      // 3. Soft Animated Voronoi Caustic Glow projected softly behind the slab (reacting to sunDir)
      const causticMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uSunShift: { value: new THREE.Vector2(0, 0) },
          uHover: { value: 0 },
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
          uniform vec2 uSunShift;
          uniform float uHover;
          varying vec2 vUv;
          void main() {
            vec2 p = vUv * 2.0 - 1.0 - uSunShift * 0.22;
            float r = length(p);
            if (r > 1.0) discard;
            float w1 = sin(p.x * 7.5 + sin(p.y * 6.2 + uTime * 0.65) * 1.4);
            float w2 = cos(p.y * 8.1 - cos(p.x * 5.8 - uTime * 0.52) * 1.3);
            float web = smoothstep(0.62, 1.0, abs(w1 * w2));
            float mask = smoothstep(1.0, 0.28, r);
            float alpha = (web * 0.12 + mask * 0.04) * mask * (0.75 + uHover * 0.65);
            gl_FragColor = vec4(vec3(0.72, 0.86, 1.0), alpha);
          }
        `,
      });
      const causticPlane = new THREE.Mesh(causticGeo, causticMat);
      causticPlane.position.set(0, -0.4, -1.65);

      const specimenLight = new THREE.PointLight('#fff6eb', 14.0, 10.0, 1.5);
      specimenLight.position.set(1.8, 2.2, 2.5);
      const specimenRim = new THREE.PointLight('#b8d4f4', 10.5, 9.0, 1.4);
      specimenRim.position.set(-1.6, -1.2, -1.8);

      const tlAnchor = new THREE.Object3D();
      tlAnchor.position.set(-1.42, 1.42, 0);
      const trAnchor = new THREE.Object3D();
      trAnchor.position.set(1.42, 0.9, 0);
      const brAnchor = new THREE.Object3D();
      brAnchor.position.set(1.32, -0.9, 0);

      const hitMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2.9, 4.15, 2.0),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.userData = { slabIndex: idx };

      root.add(
        slabMesh,
        innerModel,
        internalLife,
        causticPlane,
        specimenLight,
        specimenRim,
        tlAnchor,
        trAnchor,
        brAnchor,
        hitMesh
      );
      this.group.add(root);
      this.hitMeshes.push(hitMesh);

      const position = new THREE.Vector3(x, y, z);
      const cameraPosition = new THREE.Vector3(x, y - 0.1, z + 9.1);
      const lookTarget = new THREE.Vector3(x, y, z);

      // Spring-based buoyancy physics (hangs in wind with believable inertia!)
      const bobSpring = new Spring1D(0);
      const tiltYSpring = new Spring1D(0);
      const tiltXSpring = new Spring1D(0);
      let impulseTimer = 0.8 + idx * 0.43;
      let bobTarget = 0;

      const instance: IceSlabInstance = {
        project,
        index: idx,
        group: root,
        hitMesh,
        position,
        cameraPosition,
        lookTarget,
        tlAnchor,
        trAnchor,
        brAnchor,
        isHovered: false,
        hoverAmount: 0,
        update: (elapsed, delta, pointerX, pointerY, windGust, sunDir) => {
          const dt = Math.min(delta, 0.033);
          const targetHover = instance.isHovered ? 1 : 0;
          instance.hoverAmount += (targetHover - instance.hoverAmount) * (1 - Math.exp(-7 * dt));

          iceMat.envMapIntensity = 1.55 + instance.hoverAmount * 0.65;

          // Occasional subtle wind buoyancy impulse
          impulseTimer -= dt;
          if (impulseTimer <= 0) {
            impulseTimer = 1.4 + (idx % 3) * 0.55;
            bobTarget = (Math.sin(elapsed * 0.9 + idx * 2.1) * 0.16) * (0.7 + windGust * 0.8);
            bobSpring.velocity += (Math.sin(elapsed * 3.1 + idx) * 0.08) * windGust;
          }
          const bob = bobSpring.step(bobTarget, 2.2, 0.62, dt);
          root.position.y = y + bob;

          const tgtTiltY =
            Math.sin(elapsed * 0.28 + idx) * 0.13 +
            pointerX * 0.22 +
            (windGust - 0.5) * 0.08;
          const tgtTiltX = Math.cos(elapsed * 0.24 + idx) * 0.05 - pointerY * 0.13;
          root.rotation.y = tiltYSpring.step(tgtTiltY, 3.8, 0.78, dt);
          root.rotation.x = tiltXSpring.step(tgtTiltX, 3.8, 0.78, dt);

          innerModel.rotation.y = Math.sin(elapsed * 0.3 + idx) * 0.16;

          causticMat.uniforms.uTime.value = elapsed;
          causticMat.uniforms.uHover.value = instance.hoverAmount;
          (causticMat.uniforms.uSunShift.value as THREE.Vector2).set(-sunDir.x, -sunDir.y);
        },
      };

      this.slabs.push(instance);
    });

    scene.add(this.group);
  }

  public update(
    elapsed: number,
    delta: number,
    pointerX: number,
    pointerY: number,
    currentScroll: number,
    slabStops: number[],
    windGust: number,
    sunDir: THREE.Vector3
  ): void {
    let visibilityChanged = false;
    for (let i = 0; i < this.slabs.length; i++) {
      const slab = this.slabs[i];
      const stop = slabStops[i] ?? 0;
      const inRange = Math.abs(currentScroll - stop) < 0.17;
      if (slab.group.visible !== inRange) {
        slab.group.visible = inRange;
        visibilityChanged = true;
      }
      if (inRange) {
        slab.update(elapsed, delta, pointerX, pointerY, windGust, sunDir);
      }
    }

    // Update persistent hit array ONLY when visibility actually flips (zero per-frame allocations!)
    if (visibilityChanged) {
      this.visibleHitMeshes.length = 0;
      for (let i = 0; i < this.slabs.length; i++) {
        if (this.slabs[i].group.visible) {
          this.visibleHitMeshes.push(this.slabs[i].hitMesh);
        }
      }
    }
  }

  public dispose(): void {
    this.thicknessMap.dispose();
    this.iceNormal.dispose();
    this.iceRough.dispose();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
