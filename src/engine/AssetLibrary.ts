import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  snowTextures: PbrTextureSet;
  cliffTextures: PbrTextureSet;
  iceNormalMap: THREE.DataTexture;
  iceRoughnessMap: THREE.DataTexture;
  mistSprite: THREE.CanvasTexture;
  models: {
    marbleBust: THREE.Group;
    catStatue: THREE.Group;
    gothicStatue: THREE.Group;
    boulder: THREE.Group;
  };
}

function configureTexture(
  tex: THREE.Texture,
  isColor: boolean,
  repeat = 1,
  maxAnisotropy = 8
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a tileable 512px procedural Voronoi crystal-fracture heightfield
 * and derives both a sharp tangent-space NormalMap and Frost RoughnessMap
 * for realistic glacier ice refraction and scratched stone facets.
 */
function bakeIceFractureMaps(size = 512): {
  iceNormalMap: THREE.DataTexture;
  iceRoughnessMap: THREE.DataTexture;
} {
  const cellCount = 36;
  const pts: Array<{ x: number; y: number }> = [];
  let s = 1337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < cellCount; i++) {
    pts.push({ x: rand(), y: rand() });
  }

  const height = new Float32Array(size * size);
  const roughData = new Uint8Array(size * size * 4);

  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;

      // Nearest two Voronoi cells (wrap-around for seamless tiling)
      let d1 = 999;
      let d2 = 999;
      for (let c = 0; c < cellCount; c++) {
        let dx = Math.abs(u - pts[c].x);
        let dy = Math.abs(v - pts[c].y);
        if (dx > 0.5) dx = 1 - dx;
        if (dy > 0.5) dy = 1 - dy;
        const d = Math.hypot(dx, dy);
        if (d < d1) {
          d2 = d1;
          d1 = d;
        } else if (d < d2) {
          d2 = d;
        }
      }

      const edge = d2 - d1;
      const crackMask = Math.max(0, 1 - edge / 0.025);
      const microNoise =
        Math.sin(u * 94.0 + Math.cos(v * 73.0) * 3.0) *
        Math.cos(v * 112.0 - Math.sin(u * 81.0) * 2.5);
      const scratch = Math.pow(Math.abs(Math.sin(u * 48.0 + v * 62.0 + microNoise)), 14.0);

      const hVal = edge * 2.1 - crackMask * 0.45 + microNoise * 0.035 - scratch * 0.14;
      const idx = py * size + px;
      height[idx] = hVal;

      // Frosted ridges along cracks & scratches; glassy smooth inside crystal planes
      const rVal = Math.min(255, Math.max(18, Math.round((0.06 + crackMask * 0.52 + scratch * 0.28) * 255)));
      const p4 = idx * 4;
      roughData[p4] = rVal;
      roughData[p4 + 1] = rVal;
      roughData[p4 + 2] = rVal;
      roughData[p4 + 3] = 255;
    }
  }

  // Sobel gradient to tangent-space NormalMap
  const normalData = new Uint8Array(size * size * 4);
  const strength = 3.2;
  const sampleH = (x: number, y: number) => {
    const wx = (x + size) % size;
    const wy = (y + size) % size;
    return height[wy * size + wx];
  };

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const dx = (sampleH(px + 1, py) - sampleH(px - 1, py)) * strength;
      const dy = (sampleH(px, py + 1) - sampleH(px, py - 1)) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      const p4 = (py * size + px) * 4;
      normalData[p4] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      normalData[p4 + 3] = 255;
    }
  }

  const iceNormalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  iceNormalMap.wrapS = THREE.RepeatWrapping;
  iceNormalMap.wrapT = THREE.RepeatWrapping;
  iceNormalMap.needsUpdate = true;

  const iceRoughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  iceRoughnessMap.wrapS = THREE.RepeatWrapping;
  iceRoughnessMap.wrapT = THREE.RepeatWrapping;
  iceRoughnessMap.needsUpdate = true;

  return { iceNormalMap, iceRoughnessMap };
}

function createSoftMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
  grad.addColorStop(0, 'rgba(235, 240, 246, 0.42)');
  grad.addColorStop(0.45, 'rgba(210, 218, 228, 0.16)');
  grad.addColorStop(1, 'rgba(200, 210, 220, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function normalizeModel(group: THREE.Group, targetSize = 2.0): THREE.Group {
  const box = new THREE.Box3().setFromObject(group);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  const scale = targetSize / maxDim;

  const wrapper = new THREE.Group();
  group.position.sub(center);
  group.scale.setScalar(scale);
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        // Cool monochrome alpine grading so warm brown rocks match sub-zero slate aesthetic
        obj.material.color.lerp(new THREE.Color('#7f8996'), 0.45);
      }
    }
  });
  wrapper.add(group);
  return wrapper;
}

export async function loadAllAssets(
  renderer: THREE.WebGLRenderer,
  onProgress: (fraction: number, status: string) => void
): Promise<LoadedAssets> {
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const rgbeLoader = new RGBELoader();
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();

  let done = 0;
  const total = 11;
  const bump = (label: string) => {
    done++;
    onProgress(Math.min(0.95, done / total), label);
  };

  const loadTex = (url: string, isColor: boolean, repeat: number) =>
    new Promise<THREE.Texture>((resolve, reject) => {
      texLoader.load(
        url,
        (tex) => {
          bump(`LOADING ${url.split('/').slice(-2).join('/').toUpperCase()}`);
          resolve(configureTexture(tex, isColor, repeat, maxAniso));
        },
        undefined,
        reject
      );
    });

  const loadGltf = (url: string, targetSize: number) =>
    new Promise<THREE.Group>((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => {
          bump(`PREPARING ${url.split('/').pop()?.toUpperCase() ?? 'MESH'}`);
          resolve(normalizeModel(gltf.scene, targetSize));
        },
        undefined,
        reject
      );
    });

  const envPromise = new Promise<THREE.Texture>((resolve, reject) => {
    rgbeLoader.load(
      '/assets/hdri/horn-koppe_snow_1k.hdr',
      (hdr) => {
        const envMap = pmrem.fromEquirectangular(hdr).texture;
        hdr.dispose();
        pmrem.dispose();
        bump('COMPILING ALPINE HDRI ENVIRONMENT');
        resolve(envMap);
      },
      undefined,
      reject
    );
  });

  const [
    envMap,
    snowDiff,
    snowNor,
    snowRough,
    cliffDiff,
    cliffNor,
    cliffRough,
    marbleBust,
    catStatue,
    gothicStatue,
    boulder,
  ] = await Promise.all([
    envPromise,
    loadTex('/assets/textures/snow_02/diff.jpg', true, 16),
    loadTex('/assets/textures/snow_02/nor_gl.jpg', false, 16),
    loadTex('/assets/textures/snow_02/rough.jpg', false, 16),
    loadTex('/assets/textures/cliff_side/diff.jpg', true, 14),
    loadTex('/assets/textures/cliff_side/nor_gl.jpg', false, 14),
    loadTex('/assets/textures/cliff_side/rough.jpg', false, 14),
    loadGltf('/assets/models/marble_bust_01/marble_bust_01.gltf', 2.2),
    loadGltf('/assets/models/concrete_cat_statue/concrete_cat_statue.gltf', 2.1),
    loadGltf('/assets/models/gothic_statue/gothic_statue.gltf', 2.4),
    loadGltf('/assets/models/boulder_01/boulder_01.gltf', 3.4),
  ]);

  onProgress(0.98, 'BAKING VORONOI ICE FRACTURE MAPS');
  const { iceNormalMap, iceRoughnessMap } = bakeIceFractureMaps(512);
  const mistSprite = createSoftMistTexture();

  return {
    envMap,
    snowTextures: { map: snowDiff, normalMap: snowNor, roughnessMap: snowRough },
    cliffTextures: { map: cliffDiff, normalMap: cliffNor, roughnessMap: cliffRough },
    iceNormalMap,
    iceRoughnessMap,
    mistSprite,
    models: {
      marbleBust,
      catStatue,
      gothicStatue,
      boulder,
    },
  };
}
