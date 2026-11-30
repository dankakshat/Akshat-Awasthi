import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';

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

function ridgedFbm(x: number, z: number): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  for (let i = 0; i < 5; i++) {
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

export function sampleAlpineHeight(x: number, z: number): number {
  const distFromCenter = Math.hypot(x, z);
  const iglooPad = Math.exp(-(distFromCenter * distFromCenter) / 36.0);

  const ridgeMask = THREE.MathUtils.smoothstep(distFromCenter, 5.2, 28.0);
  const backMountainWall = z < -6 ? THREE.MathUtils.smoothstep(-z, 6, 44) * 14.5 : 0;

  const ridge = ridgedFbm(x * 0.042 + 12.4, z * 0.042 - 7.1) * 15.0 * ridgeMask;
  const foregroundDrift =
    (valueNoise2(x * 0.14 + 3.1, z * 0.14 + 9.2) - 0.5) * 1.15 * (1 - iglooPad * 0.85);

  const leftFlank = x < -7 ? THREE.MathUtils.smoothstep(-x, 7, 36) * 8.5 : 0;
  const rightFlank = x > 8 ? THREE.MathUtils.smoothstep(x, 8, 38) * 7.2 : 0;

  return (ridge + backMountainWall * 0.65 + leftFlank + rightFlank) * (1 - iglooPad) + foregroundDrift;
}

/**
 * Photorealistic alpine mountain terrain blending real 1K snow_02 and cliff_side
 * PBR maps + HDRI lighting + real cast shadows + photogrammetry boulder_01 outcrops.
 */
export class TerrainSystem {
  public readonly group = new THREE.Group();

  constructor(scene: THREE.Scene, assets: LoadedAssets) {
    const size = 190;
    const segs = 230;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -24);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, sampleAlpineHeight(x, z));
    }
    geo.computeVertexNormals();

    // Compute slope-driven vertex color weights for smooth snow vs exposed cliff blending
    const norm = geo.attributes.normal as THREE.BufferAttribute;
    const slopes = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      slopes[i] = 1.0 - THREE.MathUtils.clamp(norm.getY(i), 0, 1);
    }
    geo.setAttribute('aSlope', new THREE.BufferAttribute(slopes, 1));

    const terrainMat = new THREE.MeshStandardMaterial({
      map: assets.snowTextures.map,
      normalMap: assets.snowTextures.normalMap,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: assets.snowTextures.roughnessMap,
      roughness: 0.78,
      metalness: 0.04,
      envMapIntensity: 0.9,
    });

    terrainMat.onBeforeCompile = (shader) => {
      shader.uniforms.uCliffMap = { value: assets.cliffTextures.map };
      shader.uniforms.uCliffNormal = { value: assets.cliffTextures.normalMap };

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          attribute float aSlope;
          varying float vSlope;
          varying vec3 vTerrainWorld;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vSlope = aSlope;
          vTerrainWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uCliffMap;
          uniform sampler2D uCliffNormal;
          varying float vSlope;
          varying vec3 vTerrainWorld;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec2 rockUv = vTerrainWorld.xz * 0.095;
          vec4 rockDiff = texture2D(uCliffMap, rockUv);
          float rockMask = smoothstep(0.14, 0.42, vSlope);
          // Desaturate cliff slightly into cold alpine slate & blend cleanly with real snow texture
          float lum = dot(rockDiff.rgb, vec3(0.299, 0.587, 0.114));
          vec3 coldRock = mix(rockDiff.rgb, vec3(lum * 0.82, lum * 0.86, lum * 0.92), 0.94);
          diffuseColor.rgb = mix(diffuseColor.rgb * 1.05, coldRock * 0.82, rockMask);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          vec3 cliffN = texture2D(uCliffNormal, vTerrainWorld.xz * 0.095).xyz * 2.0 - 1.0;
          float nMask = smoothstep(0.14, 0.42, vSlope);
          normal = normalize(mix(normal, normalize(normal + cliffN * 0.55), nMask));`
        );
    };

    const terrainMesh = new THREE.Mesh(geo, terrainMat);
    terrainMesh.receiveShadow = true;
    this.group.add(terrainMesh);

    // Scatter real photogrammetry boulders anchored into the valley floor & mid-ridges
    const boulderPlacements = [
      { x: -5.6, z: 2.4, scale: 0.72, ry: 0.4 },
      { x: 6.1, z: 1.8, scale: 0.78, ry: 1.9 },
      { x: -7.8, z: -4.2, scale: 1.05, ry: 2.7 },
      { x: 8.4, z: -5.4, scale: 1.15, ry: 0.8 },
      { x: -4.2, z: -8.6, scale: 0.92, ry: 4.1 },
      { x: 4.9, z: -9.4, scale: 1.05, ry: 3.3 },
      { x: -6.8, z: 6.2, scale: 0.58, ry: 2.1 },
      { x: 7.4, z: 5.8, scale: 0.55, ry: 3.8 },
    ];

    boulderPlacements.forEach((bp) => {
      const rock = assets.models.boulder.clone();
      rock.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material instanceof THREE.MeshStandardMaterial) {
          const m = child.material.clone();
          m.color.set('#6b737d');
          m.roughness = 0.78;
          child.material = m;
        }
      });
      const groundY = sampleAlpineHeight(bp.x, bp.z);
      rock.position.set(bp.x, groundY - 0.58 * bp.scale, bp.z);
      rock.scale.setScalar(bp.scale);
      rock.rotation.set(0.06 * bp.ry, bp.ry, 0.04);
      this.group.add(rock);
    });

    scene.add(this.group);
  }

  public update(scrollProgress: number): void {
    this.group.visible = scrollProgress < 0.44;
  }
}
