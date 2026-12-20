import * as THREE from 'three';
import { LoadedAssets, TerrainBakeResult } from '../engine/AssetLibrary';
import { TierConfig } from '../engine/QualityManager';
import {
  GLSL_HEIGHT_FOG_PARS,
  GLSL_SNOW_SHADING,
  patchMaterialWithEnvAndSnow,
  SharedEnvironmentUniforms,
} from '../utils/snowShader';

function hash2(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function ridgedFbm(x: number, z: number, octaves = 6): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(x * freq, z * freq) * 2 - 1;
    let signal = 1.0 - Math.abs(n);
    signal = signal * signal * weight;
    weight = THREE.MathUtils.clamp(signal * 1.75, 0, 1);
    sum += signal * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

/**
 * Exact analytic height sampler synchronized with terrainBake.worker.ts.
 */
export function sampleAlpineHeight(x: number, z: number): number {
  const distFromCenter = Math.hypot(x, z);
  const iglooPad = Math.exp(-(distFromCenter * distFromCenter) / 36.0);
  const ridgeMask = THREE.MathUtils.smoothstep(distFromCenter, 5.2, 28.0);
  const backMountainWall = z < -6 ? THREE.MathUtils.smoothstep(-z, 6, 44) * 14.5 : 0;

  const ridge = ridgedFbm(x * 0.042 + 12.4, z * 0.042 - 7.1, 6) * 15.0 * ridgeMask;
  const foregroundDrift =
    (valueNoise2(x * 0.14 + 3.1, z * 0.14 + 9.2) - 0.5) * 1.15 * (1 - iglooPad * 0.85);

  const leftFlank = x < -7 ? THREE.MathUtils.smoothstep(-x, 7, 36) * 8.5 : 0;
  const rightFlank = x > 8 ? THREE.MathUtils.smoothstep(x, 8, 38) * 7.2 : 0;

  const wx = x * 0.85 + z * 0.52;
  const wz = -x * 0.52 + z * 0.85;
  const sastrugi =
    (Math.sin(wz * 0.9 + valueNoise2(wx * 0.22, wz * 0.18) * 3.8) * 0.5 + 0.5) *
    0.16 *
    (1 - iglooPad * 0.65);

  const skirt = Math.exp(-Math.pow((distFromCenter - 2.95) / 0.85, 2)) * 0.22;

  return (
    (ridge + backMountainWall * 0.65 + leftFlank + rightFlank) * (1 - iglooPad) +
    foregroundDrift +
    sastrugi +
    skirt
  );
}

/**
 * Bilinear sample from the worker-baked 1024x1024 float heightmap.
 */
function sampleBakedHeight(bake: TerrainBakeResult, x: number, z: number): number {
  const half = bake.worldSize * 0.5;
  const u = THREE.MathUtils.clamp((x + half) / bake.worldSize, 0, 1);
  const v = THREE.MathUtils.clamp((z - (bake.centerZ - half)) / bake.worldSize, 0, 1);
  const maxIdx = bake.size - 1;
  const fx = u * maxIdx;
  const fy = v * maxIdx;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(x0 + 1, maxIdx);
  const y1 = Math.min(y0 + 1, maxIdx);
  const tx = fx - x0;
  const ty = fy - y0;

  const d = bake.heightData;
  const s = bake.size;
  const h00 = d[y0 * s + x0];
  const h10 = d[y0 * s + x1];
  const h01 = d[y1 * s + x0];
  const h11 = d[y1 * s + x1];
  const hx0 = h00 + (h10 - h00) * tx;
  const hx1 = h01 + (h11 - h01) * tx;
  return hx0 + (hx1 - hx0) * ty;
}

/**
 * Photorealistic Alpine Terrain:
 * - Worker-baked 1024² float heightmap + high-res Sobel normal/cavity/sastrugi map
 * - True triplanar cliff projection (no vertical UV stretching!)
 * - Dual-scale PBR breakup (1x + 0.23x noise blend) eliminating visible tiling
 * - Wrapped subsurface snow shading (cool blue shadow wrap) + world-space micro-flake sparkle
 * - Exponential height fog with Henyey-Greenstein sun forward-scatter
 * - Dynamic geometry LOD segments controlled by QualityManager
 * - Snow-capped photogrammetry boulder outcrops
 */
export class TerrainSystem {
  public readonly group = new THREE.Group();
  private readonly bake: TerrainBakeResult;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private terrainMesh!: THREE.Mesh;
  private currentSegs = 0;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    shared: SharedEnvironmentUniforms,
    initialConfig: TierConfig
  ) {
    this.bake = assets.terrainBake;

    this.terrainMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#dce6f2'),
      map: assets.snowTextures.map,
      normalMap: assets.snowTextures.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: assets.snowTextures.roughnessMap,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.85,
    });

    this.terrainMat.customProgramCacheKey = () => 'alpine-terrain-triplanar-v2';

    this.terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSnowMap = { value: assets.snowTextures.map };
      shader.uniforms.uSnowNormal = { value: assets.snowTextures.normalMap };
      shader.uniforms.uSnowRough = { value: assets.snowTextures.roughnessMap };
      shader.uniforms.uCliffMap = { value: assets.cliffTextures.map };
      shader.uniforms.uCliffNormal = { value: assets.cliffTextures.normalMap };
      shader.uniforms.uCliffRough = { value: assets.cliffTextures.roughnessMap };
      shader.uniforms.uMacroNormal = { value: this.bake.normalMap };
      shader.uniforms.uSunDir = shared.uSunDir;
      shader.uniforms.uSunColor = shared.uSunColor;
      shader.uniforms.uFogColor = shared.uFogColor;
      shader.uniforms.uFogDensity = shared.uFogDensity;
      shader.uniforms.uFogHeightFalloff = shared.uFogHeightFalloff;
      shader.uniforms.uFogBaseHeight = shared.uFogBaseHeight;
      shader.uniforms.uWindGust = shared.uWindGust;
      shader.uniforms.uChamberMix = shared.uChamberMix;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vTerrainWorld;
          varying vec3 vTerrainWorldN;
          varying vec2 vTerrainBakeUv;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec4 tw = modelMatrix * vec4(transformed, 1.0);
          vTerrainWorld = tw.xyz;
          vTerrainWorldN = normalize(mat3(modelMatrix) * objectNormal);
          vTerrainBakeUv = uv;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uSnowMap;
          uniform sampler2D uSnowNormal;
          uniform sampler2D uSnowRough;
          uniform sampler2D uCliffMap;
          uniform sampler2D uCliffNormal;
          uniform sampler2D uCliffRough;
          uniform sampler2D uMacroNormal;
          varying vec3 vTerrainWorld;
          varying vec3 vTerrainWorldN;
          varying vec2 vTerrainBakeUv;
          ${GLSL_HEIGHT_FOG_PARS}
          ${GLSL_SNOW_SHADING}

          float tNoise(vec2 p) {
            return sin(p.x * 1.37 + cos(p.y * 1.19) * 1.4) * 0.5 +
                   sin(p.y * 2.71 - p.x * 0.91) * 0.25 +
                   cos(p.x * 0.43 + p.y * 0.51) * 0.25;
          }

          vec3 triplanarColor(sampler2D tex, vec3 p, vec3 blendW, float scale) {
            vec3 cx = texture2D(tex, p.yz * scale).rgb;
            vec3 cy = texture2D(tex, p.xz * scale).rgb;
            vec3 cz = texture2D(tex, p.xy * scale).rgb;
            return cx * blendW.x + cy * blendW.y + cz * blendW.z;
          }

          vec3 triplanarNormalUDN(sampler2D tex, vec3 p, vec3 worldN, vec3 blendW, float scale) {
            vec3 tX = texture2D(tex, p.yz * scale).xyz * 2.0 - 1.0;
            vec3 tY = texture2D(tex, p.xz * scale).xyz * 2.0 - 1.0;
            vec3 tZ = texture2D(tex, p.xy * scale).xyz * 2.0 - 1.0;
            vec3 nX = vec3(0.0, tX.y, tX.x) + worldN;
            vec3 nY = vec3(tY.x, 0.0, tY.y) + worldN;
            vec3 nZ = vec3(tZ.x, tZ.y, 0.0) + worldN;
            return normalize(nX * blendW.x + nY * blendW.y + nZ * blendW.z);
          }`
        )
        .replace(
          '#include <map_fragment>',
          `// Macro 1K baked normal & cavity AO from terrain worker (sastrugi + micro-ridges)
          // Flip V so baked Z=centerZ-half aligns with PlaneGeometry rotated -PI/2 around X
          vec2 bakeUv = vec2(vTerrainBakeUv.x, 1.0 - vTerrainBakeUv.y);
          vec4 macroNC = texture2D(uMacroNormal, bakeUv);
          vec3 macroWNormal = normalize(vec3(
            (macroNC.r * 2.0 - 1.0) * 1.1,
            max(0.22, macroNC.b * 2.0 - 1.0),
            -(macroNC.g * 2.0 - 1.0) * 1.1
          ));
          float bakeCavity = macroNC.a;

          vec3 absN = abs(macroWNormal);
          vec3 triW = pow(absN, vec3(4.0));
          triW /= max(triW.x + triW.y + triW.z, 0.0001);

          // Dual-scale breakup to completely kill visible tiling
          float macroBreak = tNoise(vTerrainWorld.xz * 0.085) * 0.5 + 0.5;
          float fineBreak = tNoise(vTerrainWorld.xz * 0.34 + 5.7) * 0.5 + 0.5;

          vec3 snowA = texture2D(uSnowMap, vTerrainWorld.xz * 0.16).rgb;
          vec3 snowB = texture2D(uSnowMap, vTerrainWorld.xz * 0.037 + vec2(0.37, 0.19)).rgb;
          vec3 snowCol = mix(snowA, snowB, clamp(macroBreak * 0.72 + 0.14, 0.0, 1.0));
          // Crisp luminous alpine snow albedo with gentle macro drift variation
          snowCol = mix(snowCol, vec3(0.90, 0.94, 0.99), 0.42) * (0.94 + 0.12 * macroBreak);

          // Triplanar rock cliff projection (dual-scale)
          vec3 cliffA = triplanarColor(uCliffMap, vTerrainWorld, triW, 0.125);
          vec3 cliffB = triplanarColor(uCliffMap, vTerrainWorld + vec3(7.1, 3.2, 5.4), triW, 0.031);
          vec3 cliffRaw = mix(cliffA, cliffB, clamp(fineBreak * 0.65, 0.0, 1.0));
          float cLum = dot(cliffRaw, vec3(0.299, 0.587, 0.114));
          vec3 coldRock = mix(cliffRaw, vec3(cLum * 0.78, cLum * 0.85, cLum * 0.96), 0.88) * 0.76;

          // Slope + noise broken snow-to-cliff mask (keep flats/drifts pure snow, steep walls granite)
          float slope = 1.0 - clamp(vTerrainWorldN.y, 0.0, 1.0);
          float cliffMask = smoothstep(0.24, 0.48, slope + (macroBreak - 0.5) * 0.1);

          diffuseColor.rgb = mix(snowCol, coldRock, cliffMask) * mix(0.76, 1.0, bakeCavity);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `float roughnessFactor = roughness;
          float rSnowA = texture2D(uSnowRough, vTerrainWorld.xz * 0.16).g;
          float rSnowB = texture2D(uSnowRough, vTerrainWorld.xz * 0.037).g;
          float rSnow = mix(0.62, 0.92, mix(rSnowA, rSnowB, macroBreak) * 0.75 + fineBreak * 0.25);
          float rCliff = mix(0.55, 0.92, triplanarColor(uCliffRough, vTerrainWorld, triW, 0.125).g);
          roughnessFactor = mix(rSnow, rCliff, cliffMask);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `vec3 sNorA = texture2D(uSnowNormal, vTerrainWorld.xz * 0.16).xyz * 2.0 - 1.0;
          vec3 sNorB = texture2D(uSnowNormal, vTerrainWorld.xz * 0.037 + vec2(0.21, 0.43)).xyz * 2.0 - 1.0;
          vec3 microSnowN = normalize(vec3(
            (sNorA.x + sNorB.x * 0.65) * 0.55 + (macroNC.r * 2.0 - 1.0) * 0.85,
            1.0,
            (sNorA.y + sNorB.y * 0.65) * 0.55 - (macroNC.g * 2.0 - 1.0) * 0.85
          ));
          vec3 cliffWN = triplanarNormalUDN(uCliffNormal, vTerrainWorld, macroWNormal, triW, 0.125);
          vec3 blendedWN = normalize(mix(microSnowN, cliffWN, cliffMask));
          // Transform blended world normal into view space for PBR lighting
          normal = normalize((viewMatrix * vec4(blendedWN, 0.0)).xyz);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 sDirW = normalize(uSunDir);
          vec3 vDirW = normalize(cameraPosition - vTerrainWorld);
          float camDistT = length(cameraPosition - vTerrainWorld);
          float snowMaskInv = 1.0 - cliffMask;

          // Wrapped diffuse subsurface tint in cool shadow-to-sun transition band
          float ndl = dot(blendedWN, sDirW);
          float wrapTerm = clamp((ndl + 0.35) / 1.35, 0.0, 1.0);
          float sssBand = wrapTerm * (1.0 - smoothstep(0.0, 0.55, max(ndl, 0.0)));
          totalEmissiveRadiance += vec3(0.55, 0.75, 1.0) * sssBand * 0.14 * snowMaskInv * (1.0 - uChamberMix);

          // Procedural world-space micro-flake snow sparkle (fades gently with distance to prevent aliasing)
          float spkFade = smoothstep(38.0, 4.0, camDistT);
          float spk = snowSparkle(vTerrainWorld, vDirW, sDirW, blendedWN) * snowMaskInv * spkFade;
          totalEmissiveRadiance += uSunColor * spk * 0.55 * (1.0 - uChamberMix);`
        )
        .replace(
          '#include <fog_fragment>',
          `gl_FragColor.rgb = applyHeightFog(gl_FragColor.rgb, vTerrainWorld, cameraPosition);`
        );
    };

    this.buildTerrainGeometry(initialConfig.terrainSegments);

    // Snow-capped photogrammetry boulder outcrops grounded into the baked heightmap
    const boulderPlacements = [
      { x: -5.6, z: 2.4, scale: 0.72, ry: 0.4 },
      { x: 6.1, z: 1.8, scale: 0.78, ry: 1.9 },
      { x: -7.8, z: -4.2, scale: 1.05, ry: 2.7 },
      { x: 8.4, z: -5.4, scale: 1.15, ry: 0.8 },
      { x: -4.2, z: -8.6, scale: 0.92, ry: 4.1 },
      { x: 4.9, z: -9.4, scale: 1.05, ry: 3.3 },
      { x: -6.8, z: 6.2, scale: 0.58, ry: 2.1 },
      { x: 7.4, z: 5.8, scale: 0.55, ry: 3.8 },
      { x: -11.5, z: -13.0, scale: 1.45, ry: 1.1 },
      { x: 12.2, z: -14.5, scale: 1.6, ry: 2.5 },
    ];

    const boulderMatCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    boulderPlacements.forEach((bp) => {
      const rock = assets.models.boulder.clone();
      rock.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
          let patched = boulderMatCache.get(child.material);
          if (!patched) {
            patched = child.material.clone();
            patched.color.set('#5e6b7a');
            patched.roughness = 0.84;
            patched.metalness = 0.04;
            patchMaterialWithEnvAndSnow(patched, shared, {
              snowStrength: 0.86,
              snowThreshold: 0.45,
              desaturateRock: 0.9,
              enableSparkle: true,
              customCacheKey: 'boulder-snow-env-v1',
            });
            boulderMatCache.set(child.material, patched);
          }
          child.material = patched;
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      const groundY = sampleBakedHeight(this.bake, bp.x, bp.z);
      // Sink slightly deeper on flanks so boulder undersides never float over steep snow slopes
      const sinkDepth = Math.hypot(bp.x, bp.z) > 10 ? 0.96 : 0.74;
      rock.position.set(bp.x, groundY - sinkDepth * bp.scale, bp.z);
      rock.scale.setScalar(bp.scale);
      rock.rotation.set(0.06 * bp.ry, bp.ry, 0.04);
      this.group.add(rock);
    });

    scene.add(this.group);
  }

  private buildTerrainGeometry(segs: number): void {
    if (this.currentSegs === segs && this.terrainMesh) return;
    this.currentSegs = segs;

    const geo = new THREE.PlaneGeometry(this.bake.worldSize, this.bake.worldSize, segs, segs);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, this.bake.centerZ);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, sampleBakedHeight(this.bake, x, z));
    }
    geo.computeVertexNormals();

    if (this.terrainMesh) {
      const oldGeo = this.terrainMesh.geometry;
      this.terrainMesh.geometry = geo;
      oldGeo.dispose();
    } else {
      this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
      this.terrainMesh.receiveShadow = true;
      this.terrainMesh.castShadow = false;
      this.group.add(this.terrainMesh);
    }
  }

  public applyQuality(config: TierConfig): void {
    this.buildTerrainGeometry(config.terrainSegments);
  }

  public update(scrollProgress: number): void {
    // Keep terrain visible slightly longer so height fog fades it naturally without pop
    this.group.visible = scrollProgress < 0.56;
  }

  public dispose(): void {
    this.terrainMesh.geometry.dispose();
    this.terrainMat.dispose();
  }
}
