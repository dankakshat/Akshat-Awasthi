import * as THREE from 'three';

/**
 * Shared atmospheric & surface shader uniforms updated once per frame
 * by AtmosphereSystem so every PBR material, terrain, boulder, brick,
 * portal ring, and custom shader stays physically consistent.
 */
export interface SharedEnvironmentUniforms {
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSkyScatterColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogDensity: { value: number };
  uFogHeightFalloff: { value: number };
  uFogBaseHeight: { value: number };
  uWindDir: { value: THREE.Vector3 };
  uWindGust: { value: number };
  uTime: { value: number };
  uCameraWorldPos: { value: THREE.Vector3 };
  uChamberMix: { value: number };
}

export function createSharedEnvironmentUniforms(): SharedEnvironmentUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(-0.62, 0.42, -0.66).normalize() },
    uSunColor: { value: new THREE.Color('#fff2de') },
    uSkyScatterColor: { value: new THREE.Color('#c2cfe0') },
    uFogColor: { value: new THREE.Color('#9fb0c4') },
    uFogDensity: { value: 0.022 },
    uFogHeightFalloff: { value: 0.11 },
    uFogBaseHeight: { value: 0.0 },
    uWindDir: { value: new THREE.Vector3(0.85, 0.0, 0.52).normalize() },
    uWindGust: { value: 0.5 },
    uTime: { value: 0 },
    uCameraWorldPos: { value: new THREE.Vector3() },
    uChamberMix: { value: 0 },
  };
}

/**
 * GLSL snippet: analytic exponential height fog with Henyey-Greenstein
 * sun forward-scattering (aerial perspective).
 */
export const GLSL_HEIGHT_FOG_PARS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uFogHeightFalloff;
uniform float uFogBaseHeight;
uniform float uWindGust;
uniform float uChamberMix;

vec3 applyHeightFog(vec3 baseColor, vec3 worldPos, vec3 camPos) {
  vec3 toFrag = worldPos - camPos;
  float dist = length(toFrag);
  vec3 rayDir = toFrag / max(dist, 0.0001);

  float density = uFogDensity * (1.0 + (uWindGust - 0.5) * 0.14);
  float camH = camPos.y - uFogBaseHeight;
  float dy = rayDir.y;

  // Analytic integral of density * exp(-falloff * y) along ray segment [0, dist]
  float fogAmount = 0.0;
  float b = uFogHeightFalloff;
  if (abs(dy) > 0.001) {
    float c0 = exp(-clamp(b * camH, -12.0, 20.0));
    float c1 = exp(-clamp(b * (camH + dy * dist), -12.0, 20.0));
    fogAmount = density * (c0 - c1) / (b * dy);
  } else {
    fogAmount = density * exp(-clamp(b * camH, -12.0, 20.0)) * dist;
  }

  // Blend in slight uniform chamber haze when descending into Act III
  float chamberFog = dist * density * 0.72 * uChamberMix;
  float fogFactor = 1.0 - exp(-max(0.0, fogAmount + chamberFog));
  fogFactor = clamp(fogFactor, 0.0, 0.96);

  // Henyey-Greenstein forward scattering (g = 0.55)
  float cosTheta = dot(rayDir, normalize(uSunDir));
  float g = 0.55;
  float g2 = g * g;
  float hg = (1.0 - g2) / pow(max(1.0 + g2 - 2.0 * g * cosTheta, 0.001), 1.5);
  float sunScatter = clamp(hg * 0.18, 0.0, 0.85) * (1.0 - uChamberMix);

  vec3 fogTint = mix(uFogColor, uSunColor, sunScatter * 0.52);
  return mix(baseColor, fogTint, fogFactor);
}
`;

/**
 * GLSL snippet: micro-flake snow sparkle + cool subsurface wrapped diffuse.
 */
export const GLSL_SNOW_SHADING = /* glsl */ `
float snowHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float snowSparkle(vec3 worldPos, vec3 viewDir, vec3 sunDir, vec3 macroN) {
  vec3 grid = floor(worldPos * 62.0);
  float h = snowHash(grid);
  if (h < 0.72) return 0.0;
  // Randomize micro-flake normal around macro normal
  vec3 r = vec3(
    snowHash(grid + vec3(1.7, 0.0, 0.0)) - 0.5,
    snowHash(grid + vec3(0.0, 2.3, 0.0)) - 0.5,
    snowHash(grid + vec3(0.0, 0.0, 3.1)) - 0.5
  );
  vec3 flakeN = normalize(macroN + r * 0.95);
  vec3 halfV = normalize(sunDir + viewDir);
  float spec = pow(max(dot(flakeN, halfV), 0.0), 140.0);
  // Subtle fade with distance so distant ridges never shimmer violently
  return spec * 1.45;
}
`;

/**
 * Patches any MeshStandardMaterial / MeshPhysicalMaterial with:
 * - World-normal-driven snow accumulation (noise-broken mask, cooler sparkle albedo, rougher frost)
 * - Exponential height fog replacing built-in FogExp2
 */
export function patchMaterialWithEnvAndSnow(
  mat: THREE.MeshStandardMaterial,
  shared: SharedEnvironmentUniforms,
  options: {
    snowStrength?: number;
    snowThreshold?: number;
    desaturateRock?: number;
    enableSparkle?: boolean;
    customCacheKey: string;
    extraVertexCommon?: string;
    extraVertexBegin?: string;
    extraFragmentCommon?: string;
    extraEmissive?: string;
    extraUniforms?: Record<string, { value: unknown }>;
  }
): void {
  const snowStrength = options.snowStrength ?? 0.72;
  const snowThreshold = options.snowThreshold ?? 0.42;
  const desat = options.desaturateRock ?? 0.85;
  const enableSparkle = options.enableSparkle ?? true;

  mat.customProgramCacheKey = () => options.customCacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uSunColor = shared.uSunColor;
    shader.uniforms.uFogColor = shared.uFogColor;
    shader.uniforms.uFogDensity = shared.uFogDensity;
    shader.uniforms.uFogHeightFalloff = shared.uFogHeightFalloff;
    shader.uniforms.uFogBaseHeight = shared.uFogBaseHeight;
    shader.uniforms.uWindGust = shared.uWindGust;
    shader.uniforms.uChamberMix = shared.uChamberMix;

    if (options.extraUniforms) {
      for (const [k, v] of Object.entries(options.extraUniforms)) {
        shader.uniforms[k] = v;
      }
    }

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEnvWorldPos;
        varying vec3 vEnvWorldNormal;
        ${options.extraVertexCommon ?? ''}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec4 envWp = vec4(transformed, 1.0);
        vec3 envWn = objectNormal;
        #ifdef USE_INSTANCING
          envWp = instanceMatrix * envWp;
          envWn = mat3(instanceMatrix) * envWn;
        #endif
        vEnvWorldPos = (modelMatrix * envWp).xyz;
        vEnvWorldNormal = normalize(mat3(modelMatrix) * envWn);
        ${options.extraVertexBegin ?? ''}`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vEnvWorldPos;
        varying vec3 vEnvWorldNormal;
        ${GLSL_HEIGHT_FOG_PARS}
        ${enableSparkle ? GLSL_SNOW_SHADING : ''}
        float accNoise(vec3 p) {
          return sin(p.x * 2.7 + cos(p.z * 2.1) * 1.6) * 0.5 +
                 sin(p.z * 5.3 - p.y * 3.1) * 0.25 +
                 cos(p.x * 8.1 + p.z * 7.4) * 0.15;
        }
        ${options.extraFragmentCommon ?? ''}`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float _rockLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(_rockLum * 0.88, _rockLum * 0.93, _rockLum * 1.02), ${desat.toFixed(3)});
        float _nEdge = accNoise(vEnvWorldPos * 1.4) * 0.22;
        float _snowMask = smoothstep(${(snowThreshold - 0.18).toFixed(3)}, ${(snowThreshold + 0.16).toFixed(3)}, vEnvWorldNormal.y + _nEdge) * ${snowStrength.toFixed(3)} * (1.0 - uChamberMix * 0.85);
        vec3 _snowTint = vec3(0.84, 0.89, 0.95);
        diffuseColor.rgb = mix(diffuseColor.rgb, _snowTint, _snowMask);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.88, _snowMask * 0.8);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        ${
          enableSparkle
            ? `vec3 _viewW = normalize(cameraPosition - vEnvWorldPos);
               float _distFade = smoothstep(42.0, 6.0, length(cameraPosition - vEnvWorldPos));
               float _spk = snowSparkle(vEnvWorldPos, _viewW, normalize(uSunDir), normalize(vEnvWorldNormal)) * _snowMask * _distFade;
               totalEmissiveRadiance += uSunColor * _spk * 0.45;`
            : ''
        }
        ${options.extraEmissive ?? ''}`
      )
      .replace(
        '#include <fog_fragment>',
        `gl_FragColor.rgb = applyHeightFog(gl_FragColor.rgb, vEnvWorldPos, cameraPosition);`
      );
  };
}
