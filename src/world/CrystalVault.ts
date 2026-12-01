import * as THREE from 'three';
import { ProjectItem } from '../data/portfolio';
import { LoadedAssets } from '../engine/AssetLibrary';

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
  update: (elapsed: number, delta: number, pointerX: number, pointerY: number) => void;
}

function seededRand(seed: number): () => number {
  let s = (seed + 1) * 7919 + 104729;
  return () => {
    s = (s * 48271) % 2147483647;
    return s / 2147483647;
  };
}

/**
 * High-resolution jagged fractured glacial slab geometry with crisp flat cleave planes
 * and realistic chipped edges matching igloo.inc's sculpted ice blocks.
 */
function buildSculptedIceSlabGeometry(seed: number): THREE.BufferGeometry {
  const rand = seededRand(seed);
  const geo = new THREE.BoxGeometry(2.5, 3.85, 1.55, 24, 34, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  const cleavePlanes = Array.from({ length: 9 }, () => ({
    normal: new THREE.Vector3(rand() * 2 - 1, (rand() * 2 - 1) * 0.85, rand() * 2 - 1).normalize(),
    dist: 1.28 + rand() * 0.58,
  }));

  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    // Chipped rock-ice strata & micro facets
    const coarse = Math.sin(v.y * 2.1 + v.x * 1.8 + seed) * Math.cos(v.z * 2.6 - v.y * 1.4);
    const fine = Math.sin(v.x * 7.5 + v.y * 6.2) * Math.cos(v.z * 8.1) * 0.045;
    v.x += coarse * 0.16 + fine;
    v.y += Math.sin(v.z * 2.8 + v.x * 2.1 + seed) * 0.14 + fine;
    v.z += coarse * 0.12 - fine;

    // Asymmetric taper toward jagged bottom tip
    const yNorm = v.y / 1.92;
    const tipTaper = yNorm < -0.35 ? 1.0 - (-0.35 - yNorm) * 0.35 : 1.0;
    v.x *= tipTaper;
    v.z *= tipTaper;

    for (const pl of cleavePlanes) {
      const d = v.dot(pl.normal);
      if (d > pl.dist) {
        v.addScaledVector(pl.normal, (pl.dist - d) * 0.9);
      }
    }

    pos.setXYZ(i, v.x, v.y, v.z);
  }

  geo.computeVertexNormals();
  return geo;
}

function selectInnerModel(index: number, assets: LoadedAssets): THREE.Group {
  const variant = index % 4;
  const clone =
    variant === 0
      ? assets.models.marbleBust.clone()
      : variant === 1
        ? assets.models.catStatue.clone()
        : variant === 2
          ? assets.models.gothicStatue.clone()
          : assets.models.boulder.clone();

  // Slightly unify cold moody PBR contrast inside the ice block
  clone.traverse((child) => {
    if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
      const m = child.material.clone();
      m.envMapIntensity = 1.15;
      m.roughness = Math.min(0.85, (m.roughness ?? 0.6) * 0.92);
      child.material = m;
    }
  });

  if (variant === 3) {
    clone.scale.multiplyScalar(0.58);
    const ringMat = new THREE.MeshStandardMaterial({
      color: '#aeb6c2',
      metalness: 0.85,
      roughness: 0.22,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.045, 14, 56), ringMat);
    ring.rotation.x = 0.65;
    clone.add(ring);
  }

  return clone;
}

/**
 * Sky-suspended FBO-refractive chromatic ice crystal vaults encasing
 * real photoscanned GLTF sculptures (`marble_bust_01`, `concrete_cat_statue`, etc.).
 */
export class CrystalVault {
  public readonly group = new THREE.Group();
  public readonly slabs: IceSlabInstance[] = [];
  public readonly hitMeshes: THREE.Mesh[] = [];

  constructor(scene: THREE.Scene, featuredProjects: ProjectItem[], assets: LoadedAssets) {
    const iceNormal = assets.iceNormalMap.clone();
    iceNormal.repeat.set(2.2, 2.8);
    iceNormal.needsUpdate = true;

    const iceRough = assets.iceRoughnessMap.clone();
    iceRough.repeat.set(2.2, 2.8);
    iceRough.needsUpdate = true;

    featuredProjects.forEach((project, idx) => {
      const x = (idx % 2 === 0 ? -1 : 1) * 1.25;
      const y = 20 + idx * 17;
      const z = -22 - idx * 24;

      const root = new THREE.Group();
      root.position.set(x, y, z);
      root.rotation.z = idx % 2 === 0 ? -0.15 : 0.14;

      // 1. Real Physical Multi-Pass FBO Refractive & Dispersive Ice Material
      const slabGeo = buildSculptedIceSlabGeometry(idx + 5);
      const iceMat = new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#dfe6ee'),
        transmission: 0.96,
        ior: 1.31, // Real physical ice IOR
        thickness: 2.8,
        dispersion: 5.5, // Chromatic RGB prism dispersion along bevels & fractures
        roughness: 0.25,
        roughnessMap: iceRough,
        normalMap: iceNormal,
        normalScale: new THREE.Vector2(1.05, 1.05),
        metalness: 0.0,
        attenuationColor: new THREE.Color('#8e9aa8'),
        attenuationDistance: 5.5,
        envMapIntensity: 1.7,
        clearcoat: 0.4,
        clearcoatRoughness: 0.16,
      });

      const slabMesh = new THREE.Mesh(slabGeo, iceMat);

      // 2. Real Opaque Sculpted GLTF Bust / Statue Frozen Inside the Ice
      const innerModel = selectInnerModel(idx, assets);

      // Dedicated key + rim lights illuminating the frozen specimen inside clearly
      const specimenLight = new THREE.PointLight('#ffffff', 12.0, 9.0, 1.4);
      specimenLight.position.set(1.6, 2.1, 2.4);
      const specimenRim = new THREE.PointLight('#d7e5f5', 9.0, 8.0, 1.4);
      specimenRim.position.set(-1.5, -1.2, -1.8);

      // 3. Screen-projected wireframe callout anchors
      const tlAnchor = new THREE.Object3D();
      tlAnchor.position.set(-1.35, 1.35, 0);
      const trAnchor = new THREE.Object3D();
      trAnchor.position.set(1.35, 0.85, 0);
      const brAnchor = new THREE.Object3D();
      brAnchor.position.set(1.25, -0.85, 0);

      const hitMesh = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 4.0, 2.0),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitMesh.userData = { slabIndex: idx };

      root.add(slabMesh, innerModel, specimenLight, specimenRim, tlAnchor, trAnchor, brAnchor, hitMesh);
      this.group.add(root);
      this.hitMeshes.push(hitMesh);

      const position = new THREE.Vector3(x, y, z);
      const cameraPosition = new THREE.Vector3(x, y - 0.1, z + 8.8);
      const lookTarget = new THREE.Vector3(x, y, z);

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
        update: (elapsed, delta, pointerX, pointerY) => {
          const targetHover = instance.isHovered ? 1 : 0;
          instance.hoverAmount += (targetHover - instance.hoverAmount) * Math.min(1, delta * 7);

          iceMat.envMapIntensity = 1.65 + instance.hoverAmount * 0.65;
          root.position.y = y + Math.sin(elapsed * 0.7 + idx * 1.3) * 0.18;

          const baseTiltY = Math.sin(elapsed * 0.35 + idx) * 0.16 + pointerX * 0.24;
          const baseTiltX = Math.cos(elapsed * 0.28 + idx) * 0.06 - pointerY * 0.14;
          root.rotation.y = THREE.MathUtils.lerp(root.rotation.y, baseTiltY, delta * 4);
          root.rotation.x = THREE.MathUtils.lerp(root.rotation.x, baseTiltX, delta * 4);

          innerModel.rotation.y = Math.sin(elapsed * 0.35 + idx) * 0.18;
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
    slabStops: number[]
  ): void {
    for (let i = 0; i < this.slabs.length; i++) {
      const slab = this.slabs[i];
      const stop = slabStops[i] ?? 0;
      const inRange = Math.abs(currentScroll - stop) < 0.16;
      slab.group.visible = inRange;
      if (inRange) {
        slab.update(elapsed, delta, pointerX, pointerY);
      }
    }
  }
}
