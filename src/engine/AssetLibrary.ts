import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { createBlueNoiseBytes } from '../utils/math';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

export interface SunExtraction {
  /** Sun direction in unrotated equirectangular HDRI coordinates */
  rawDir: THREE.Vector3;
  /** Warm-neutral RGB color sampled from the HDRI solar hotspot */
  color: THREE.Color;
  /** Average scene irradiance luminance (for initial exposure estimate) */
  avgLuminance: number;
}

export interface TerrainBakeResult {
  size: number;
  worldSize: number;
  centerZ: number;
  heightData: Float32Array;
  normalMap: THREE.DataTexture;
}

export interface LoadedAssets {
  envMap: THREE.Texture;
  /** Raw equirectangular HDR texture kept for sky background blending */
  equirectHdr: THREE.DataTexture;
  sun: SunExtraction;
  snowTextures: PbrTextureSet;
  cliffTextures: PbrTextureSet;
  iceNormalMap: THREE.DataTexture;
  iceRoughnessMap: THREE.DataTexture;
  iceFrostMap: THREE.DataTexture;
  blueNoiseTex: THREE.DataTexture;
  lensDirtTex: THREE.CanvasTexture;
  mistSprite: THREE.CanvasTexture;
  terrainBake: TerrainBakeResult;
  models: {
    marbleBust: THREE.Group;
    catStatue: THREE.Group;
    gothicStatue: THREE.Group;
    boulder: THREE.Group;
  };
  dispose: () => void;
}

function configureTexture(
  tex: THREE.Texture,
  isColor: boolean,
  repeat = 1,
  maxAnisotropy = 16
): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Downsamples equirectangular Float32/Uint16 HDR data to locate the brightest
 * solar hotspot and compute its luminance-weighted direction & tint color.
 */
function extractSunFromHdr(hdr: THREE.DataTexture): SunExtraction {
  const w = hdr.image.width;
  const h = hdr.image.height;
  const data = hdr.image.data as Float32Array | Uint16Array;
  const isHalf = data instanceof Uint16Array;

  const readVal = (idx: number): number => {
    const v = data[idx];
    return isHalf ? THREE.DataUtils.fromHalfFloat(v) : v;
  };

  // Sample grid across upper hemisphere (every 8th pixel for speed)
  const stride = Math.max(4, Math.floor(w / 128));
  let maxLum = 0;
  let lumSum = 0;
  let lumCount = 0;

  for (let py = 0; py < h; py += stride) {
    const v = (py + 0.5) / h;
    const phi = (1 - v) * Math.PI; // 0 = top (+Y), PI = bottom (-Y)
    const sinPhi = Math.sin(phi);
    if (sinPhi < 0.05) continue;

    for (let px = 0; px < w; px += stride) {
      const idx = (py * w + px) * 4;
      const r = readVal(idx);
      const g = readVal(idx + 1);
      const b = readVal(idx + 2);
      const lum = Math.max(0, r * 0.2126 + g * 0.7152 + b * 0.0722);
      lumSum += lum * sinPhi;
      lumCount += sinPhi;
      if (v > 0.35 && lum > maxLum) {
        maxLum = lum;
      }
    }
  }

  const threshold = Math.max(maxLum * 0.55, 0.5);
  let dirX = 0;
  let dirY = 0;
  let dirZ = 0;
  let colR = 0;
  let colG = 0;
  let colB = 0;
  let weightSum = 0;

  // Match Three.js EquirectangularReflectionMapping spherical convention:
  // u = 0..1 -> longitude phi around Y, v = 0..1 -> bottom..top (flipY=true by default on RGBELoader)
  for (let py = 0; py < h; py += stride) {
    const v = (py + 0.5) / h;
    if (v < 0.42) continue; // upper hemisphere only
    const theta = (1 - v) * Math.PI; // 0 at zenith (+Y), PI/2 at horizon
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let px = 0; px < w; px += stride) {
      const idx = (py * w + px) * 4;
      const r = readVal(idx);
      const g = readVal(idx + 1);
      const b = readVal(idx + 2);
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      if (lum < threshold) continue;

      const u = (px + 0.5) / w;
      const phi = u * Math.PI * 2 - Math.PI;
      const x = -sinTheta * Math.cos(phi);
      const y = cosTheta;
      const z = -sinTheta * Math.sin(phi);

      const wt = lum * sinTheta;
      dirX += x * wt;
      dirY += y * wt;
      dirZ += z * wt;
      colR += r * wt;
      colG += g * wt;
      colB += b * wt;
      weightSum += wt;
    }
  }

  const rawDir =
    weightSum > 0
      ? new THREE.Vector3(dirX, Math.max(0.18, dirY), dirZ).normalize()
      : new THREE.Vector3(-0.55, 0.45, -0.7).normalize();

  const color = new THREE.Color('#fff2de');
  if (weightSum > 0) {
    const cr = colR / weightSum;
    const cg = colG / weightSum;
    const cb = colB / weightSum;
    const peak = Math.max(cr, cg, cb, 0.001);
    // Keep warm-neutral daylight character (avoid extreme tint shifts on snow)
    color.setRGB(
      THREE.MathUtils.lerp(1.0, cr / peak, 0.45),
      THREE.MathUtils.lerp(0.96, cg / peak, 0.45),
      THREE.MathUtils.lerp(0.89, cb / peak, 0.45)
    );
  }

  return {
    rawDir,
    color,
    avgLuminance: lumCount > 0 ? lumSum / lumCount : 0.45,
  };
}

function bakeIceMapsViaWorker(size = 512): Promise<{
  iceNormalMap: THREE.DataTexture;
  iceRoughnessMap: THREE.DataTexture;
  iceFrostMap: THREE.DataTexture;
}> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/iceBake.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent<{
      size: number;
      normalData: Uint8Array;
      roughData: Uint8Array;
      frostData: Uint8Array;
    }>) => {
      const { size: s, normalData, roughData, frostData } = e.data;
      const makeTex = (buf: Uint8Array) => {
        const tex = new THREE.DataTexture(buf, s, s, THREE.RGBAFormat);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.colorSpace = THREE.NoColorSpace;
        tex.needsUpdate = true;
        return tex;
      };
      worker.terminate();
      resolve({
        iceNormalMap: makeTex(normalData),
        iceRoughnessMap: makeTex(roughData),
        iceFrostMap: makeTex(frostData),
      });
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(err);
    };
    worker.postMessage({ size, seed: 1337 });
  });
}

function bakeTerrainViaWorker(size = 1024, worldSize = 190, centerZ = -24): Promise<TerrainBakeResult> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/terrainBake.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (e: MessageEvent<{
      size: number;
      worldSize: number;
      centerZ: number;
      heightData: Float32Array;
      normalData: Uint8Array;
    }>) => {
      const { size: s, worldSize: ws, centerZ: cz, heightData, normalData } = e.data;
      const normalMap = new THREE.DataTexture(normalData, s, s, THREE.RGBAFormat);
      normalMap.wrapS = THREE.ClampToEdgeWrapping;
      normalMap.wrapT = THREE.ClampToEdgeWrapping;
      normalMap.generateMipmaps = true;
      normalMap.minFilter = THREE.LinearMipmapLinearFilter;
      normalMap.magFilter = THREE.LinearFilter;
      normalMap.colorSpace = THREE.NoColorSpace;
      normalMap.needsUpdate = true;
      worker.terminate();
      resolve({ size: s, worldSize: ws, centerZ: cz, heightData, normalMap });
    };
    worker.onerror = (err) => {
      worker.terminate();
      reject(err);
    };
    worker.postMessage({ size, worldSize, centerZ });
  });
}

function createSoftMistTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 128, 10, 128, 128, 122);
  grad.addColorStop(0, 'rgba(232, 239, 248, 0.36)');
  grad.addColorStop(0.4, 'rgba(205, 216, 230, 0.16)');
  grad.addColorStop(0.75, 'rgba(186, 198, 214, 0.05)');
  grad.addColorStop(1, 'rgba(180, 195, 210, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural subtle lens-dirt & micro-dust texture (only visible around strong highlights).
 */
function createLensDirtTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);

  let s = 4207;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let i = 0; i < 68; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 28;
    const a = 0.04 + rand() * 0.14;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(255,248,238,${a.toFixed(3)})`);
    g.addColorStop(0.6, `rgba(220,232,248,${(a * 0.35).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function createBlueNoiseTexture(): THREE.DataTexture {
  const size = 64;
  const bytes = createBlueNoiseBytes(size);
  const tex = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function normalizeModel(group: THREE.Group, targetSize = 2.0, desaturate = 0.45): THREE.Group {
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
        obj.material.color.lerp(new THREE.Color('#7f8b9a'), desaturate);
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
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy());
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const rgbeLoader = new RGBELoader();
  rgbeLoader.setDataType(THREE.FloatType);
  const texLoader = new THREE.TextureLoader();
  const gltfLoader = new GLTFLoader();
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  let done = 0;
  const total = 13;
  const bump = (label: string) => {
    done++;
    onProgress(Math.min(0.96, done / total), label);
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

  const loadGlb = (url: string, targetSize: number, desaturate = 0.45) =>
    new Promise<THREE.Group>((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => {
          bump(`MESHOPT DECODE ${url.split('/').pop()?.toUpperCase() ?? 'GLB'}`);
          resolve(normalizeModel(gltf.scene, targetSize, desaturate));
        },
        undefined,
        reject
      );
    });

  const envPromise = new Promise<{ envMap: THREE.Texture; equirectHdr: THREE.DataTexture; sun: SunExtraction }>(
    (resolve, reject) => {
      rgbeLoader.load(
        '/assets/hdri/horn-koppe_snow_2k.hdr',
        (hdr) => {
          bump('ANALYZING HDRI SOLAR DIRECTION');
          const sun = extractSunFromHdr(hdr);
          hdr.mapping = THREE.EquirectangularReflectionMapping;
          hdr.colorSpace = THREE.LinearSRGBColorSpace;
          hdr.needsUpdate = true;
          const envMap = pmrem.fromEquirectangular(hdr).texture;
          pmrem.dispose();
          resolve({ envMap, equirectHdr: hdr, sun });
        },
        undefined,
        reject
      );
    }
  );

  const iceWorkerPromise = bakeIceMapsViaWorker(512).then((res) => {
    bump('WORKER: BAKED VORONOI ICE MAPS');
    return res;
  });

  const terrainWorkerPromise = bakeTerrainViaWorker(1024, 190, -24).then((res) => {
    bump('WORKER: BAKED 1K HEIGHT & SASTRUGI');
    return res;
  });

  const [
    envResult,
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
    iceMaps,
    terrainBake,
  ] = await Promise.all([
    envPromise,
    loadTex('/assets/textures/snow_02/diff.jpg', true, 1),
    loadTex('/assets/textures/snow_02/nor_gl.jpg', false, 1),
    loadTex('/assets/textures/snow_02/rough.jpg', false, 1),
    loadTex('/assets/textures/cliff_side/diff.jpg', true, 1),
    loadTex('/assets/textures/cliff_side/nor_gl.jpg', false, 1),
    loadTex('/assets/textures/cliff_side/rough.jpg', false, 1),
    loadGlb('/assets/models/marble_bust_01.glb', 2.0, 0.35),
    loadGlb('/assets/models/concrete_cat_statue.glb', 1.72, 0.4), // scaled slightly tighter so ears stay inside slab
    loadGlb('/assets/models/gothic_statue.glb', 2.08, 0.38),
    loadGlb('/assets/models/boulder_01.glb', 3.4, 0.72), // stronger cool alpine slate grading
    iceWorkerPromise,
    terrainWorkerPromise,
  ]);

  const blueNoiseTex = createBlueNoiseTexture();
  const lensDirtTex = createLensDirtTexture();
  const mistSprite = createSoftMistTexture();

  const dispose = () => {
    envResult.envMap.dispose();
    envResult.equirectHdr.dispose();
    snowDiff.dispose();
    snowNor.dispose();
    snowRough.dispose();
    cliffDiff.dispose();
    cliffNor.dispose();
    cliffRough.dispose();
    iceMaps.iceNormalMap.dispose();
    iceMaps.iceRoughnessMap.dispose();
    iceMaps.iceFrostMap.dispose();
    blueNoiseTex.dispose();
    lensDirtTex.dispose();
    mistSprite.dispose();
    terrainBake.normalMap.dispose();
  };

  return {
    envMap: envResult.envMap,
    equirectHdr: envResult.equirectHdr,
    sun: envResult.sun,
    snowTextures: { map: snowDiff, normalMap: snowNor, roughnessMap: snowRough },
    cliffTextures: { map: cliffDiff, normalMap: cliffNor, roughnessMap: cliffRough },
    iceNormalMap: iceMaps.iceNormalMap,
    iceRoughnessMap: iceMaps.iceRoughnessMap,
    iceFrostMap: iceMaps.iceFrostMap,
    blueNoiseTex,
    lensDirtTex,
    mistSprite,
    terrainBake,
    models: { marbleBust, catStatue, gothicStatue, boulder },
    dispose,
  };
}
