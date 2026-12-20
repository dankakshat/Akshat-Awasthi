import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';
import { TierConfig } from '../engine/QualityManager';
import { GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';
import { createSharedEnvironmentUniforms, SharedEnvironmentUniforms } from '../utils/snowShader';
import { damp, smoothstep } from '../utils/math';

const MAX_SNOW_FLAKES = 3600;
const MAX_SPINDRIFT = 1400;

/**
 * Physically grounded alpine atmosphere & lighting system:
 * - Sun direction & color synchronized with the 2K Poly Haven HDRI via environmentRotation
 * - Blended HDRI + Rayleigh/Mie sky dome with sun disk & drifting cirrus
 * - Exponential height fog uniforms + 3 distant mountain silhouette ridges (aerial perspective)
 * - Slow 0.05-0.15 Hz wind gust envelope shared by fog, spindrift, flakes, and ground mist
 * - 3-class sun-lit instanced snow flakes (with camera-velocity streak) + ridgeline spindrift
 */
export class AtmosphereSystem {
  public readonly group = new THREE.Group();
  public readonly shared: SharedEnvironmentUniforms;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly keyLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;
  public readonly sunDir = new THREE.Vector3();
  public readonly sunWorldFar = new THREE.Vector3();

  private readonly skyMesh: THREE.Mesh;
  private readonly skyUniforms: {
    uTime: { value: number };
    uEnvMap: { value: THREE.Texture };
    uEnvRotY: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uTopColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uChamberMix: { value: number };
    uWindGust: { value: number };
  };

  private readonly ridgeMeshes: THREE.Mesh[] = [];
  private readonly ridgeMats: THREE.ShaderMaterial[] = [];

  private readonly snowMesh: THREE.Mesh;
  private readonly snowUniforms: {
    uTime: { value: number };
    uWindDir: { value: THREE.Vector3 };
    uWindGust: { value: number };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSkyColor: { value: THREE.Color };
    uCamVel: { value: THREE.Vector3 };
    uChamberMix: { value: number };
  };

  private readonly spindriftMesh: THREE.Mesh;
  private readonly spindriftUniforms: {
    uTime: { value: number };
    uWindDir: { value: THREE.Vector3 };
    uWindGust: { value: number };
    uSunColor: { value: THREE.Color };
    uFogColor: { value: THREE.Color };
    uChamberMix: { value: number };
  };

  private readonly mistColorValley = new THREE.Color('#a9bdd2');
  private readonly mistColorSky = new THREE.Color('#c0d2e6');
  private readonly mistColorChamber = new THREE.Color('#141920');
  private readonly skyTopValley = new THREE.Color('#345278');
  private readonly skyTopChamber = new THREE.Color('#090c11');
  private readonly coolShadowTint = new THREE.Color('#6b8fbe');
  private readonly chamberFill = new THREE.Color('#324054');

  private readonly envRotY: number;
  private currentShadowSize = 2048;
  private readonly tmpCamDelta = new THREE.Vector3();
  private readonly prevCamPos = new THREE.Vector3();
  private hasPrevCam = false;
  private smoothWindGust = 0.5;

  constructor(
    scene: THREE.Scene,
    assets: LoadedAssets,
    initialConfig: TierConfig
  ) {
    this.shared = createSharedEnvironmentUniforms();

    // Rotate the HDRI so its bright solar hotspot sits at a dramatic low-raking angle
    // front-left-behind the igloo (casting long shadows across the snow + rim lighting bricks)
    const raw = assets.sun.rawDir;
    const targetAzimuth = Math.atan2(-0.72, -0.64); // left-back raking
    const rawAzimuth = Math.atan2(raw.x, raw.z);
    this.envRotY = targetAzimuth - rawAzimuth;

    // Rotate raw sun vector by envRotY and clamp elevation to 18-30 deg for golden-raking light
    this.sunDir.copy(raw).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.envRotY);
    const horizLen = Math.hypot(this.sunDir.x, this.sunDir.z) || 1;
    const clampedElev = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(this.sunDir.y, -1, 1)), 0.31, 0.52); // 18°..30°
    this.sunDir.set(
      (this.sunDir.x / horizLen) * Math.cos(clampedElev),
      Math.sin(clampedElev),
      (this.sunDir.z / horizLen) * Math.cos(clampedElev)
    ).normalize();

    this.shared.uSunDir.value.copy(this.sunDir);
    this.shared.uSunColor.value.copy(assets.sun.color);

    // Sync scene environment & background rotation with the directional sun light
    scene.environmentRotation.set(0, this.envRotY, 0);
    scene.backgroundRotation.set(0, this.envRotY, 0);
    // Disable built-in FogExp2 — our patched exponential height fog replaces it cleanly
    scene.fog = null;
    scene.background = this.mistColorValley.clone();

    // Sky/ground hemisphere fill gives crisp cool alpine blue shadows on snow
    this.hemiLight = new THREE.HemisphereLight('#83b2e8', '#4f6076', 1.05);
    this.group.add(this.hemiLight);

    // Primary sun light matching HDRI solar direction & color
    this.keyLight = new THREE.DirectionalLight(assets.sun.color, 3.25);
    this.keyLight.position.copy(this.sunDir).multiplyScalar(42);
    this.keyLight.castShadow = true;
    this.currentShadowSize = initialConfig.shadowMapSize;
    this.keyLight.shadow.mapSize.set(this.currentShadowSize, this.currentShadowSize);
    this.keyLight.shadow.camera.near = 4;
    this.keyLight.shadow.camera.far = 110;
    const frustum = 28;
    this.keyLight.shadow.camera.left = -frustum;
    this.keyLight.shadow.camera.right = frustum;
    this.keyLight.shadow.camera.top = frustum;
    this.keyLight.shadow.camera.bottom = -frustum;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.085;
    this.keyLight.shadow.radius = 3.6;
    this.group.add(this.keyLight, this.keyLight.target);

    // Subtle cool sky bounce opposite the sun (no flat ambient wash)
    this.fillLight = new THREE.DirectionalLight('#8ca8ca', 0.55);
    this.fillLight.position.set(-this.sunDir.x * 28, 12, -this.sunDir.z * 28);
    this.group.add(this.fillLight);

    // 1. Blended 2K HDRI + Rayleigh/Mie Physically Inspired Sky Dome
    this.skyUniforms = {
      uTime: { value: 0 },
      uEnvMap: { value: assets.equirectHdr },
      uEnvRotY: { value: this.envRotY },
      uSunDir: { value: this.sunDir.clone() },
      uSunColor: { value: assets.sun.color.clone() },
      uTopColor: { value: this.skyTopValley.clone() },
      uHorizonColor: { value: this.mistColorSky.clone() },
      uChamberMix: { value: 0 },
      uWindGust: { value: 0.5 },
    };

    const skyGeo = new THREE.SphereGeometry(360, 48, 32);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = wp.xyz - cameraPosition;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform sampler2D uEnvMap;
        uniform float uEnvRotY;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uTopColor;
        uniform vec3 uHorizonColor;
        uniform float uChamberMix;
        uniform float uWindGust;
        varying vec3 vWorldDir;
        ${GLSL_SIMPLEX_NOISE_3D}

        const float INV_TWO_PI = 0.15915494;
        const float INV_PI = 0.31830988;

        vec2 dirToEquirectUv(vec3 d) {
          float cs = cos(-uEnvRotY);
          float sn = sin(-uEnvRotY);
          vec3 rd = vec3(d.x * cs + d.z * sn, d.y, -d.x * sn + d.z * cs);
          float u = atan(rd.z, rd.x) * INV_TWO_PI + 0.5;
          float v = asin(clamp(rd.y, -1.0, 1.0)) * INV_PI + 0.5;
          return vec2(u, v);
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y, 0.0, 1.0);

          // Sample real 2K HDRI cloud structure + blend with Rayleigh/Mie horizon gradient
          vec3 hdriCol = texture2D(uEnvMap, dirToEquirectUv(dir)).rgb;
          vec3 rayleigh = mix(uHorizonColor, uTopColor, pow(h, 0.52));

          // Animated high-altitude drifting cirrus veil
          vec2 cUv = dir.xz / max(dir.y + 0.22, 0.18);
          float cirrus = snoise(vec3(cUv * 0.72 + vec2(uTime * 0.012, uTime * 0.005), uTime * 0.004));
          float cirrusMask = smoothstep(0.12, 0.78, cirrus) * smoothstep(0.02, 0.28, h);

          vec3 sky = mix(rayleigh, min(hdriCol * 0.78, vec3(3.5)), 0.58 * (1.0 - uChamberMix));
          sky = mix(sky, mix(uHorizonColor, uSunColor, 0.25), cirrusMask * 0.18 * (1.0 - uChamberMix));

          // Mie solar halo + crisp HDR solar disk
          float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
          float mieHalo = pow(sunDot, 12.0) * 0.34 + pow(sunDot, 120.0) * 0.85;
          float sunDisk = smoothstep(0.99945, 0.99982, sunDot) * 8.5;
          sky += uSunColor * (mieHalo + sunDisk) * (1.0 - uChamberMix);

          // Soft horizon aerial band
          float horizonBand = exp(-abs(dir.y) * 7.5);
          sky = mix(sky, uHorizonColor * (1.0 + mieHalo * 0.45), horizonBand * 0.42 * (1.0 - uChamberMix));

          // Fade smoothly into dark stone chamber backdrop
          vec3 chamberBg = mix(vec3(0.05, 0.06, 0.08), vec3(0.02, 0.025, 0.035), h);
          sky = mix(sky, chamberBg, uChamberMix);

          gl_FragColor = vec4(sky, 1.0);
        }
      `,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    this.group.add(this.skyMesh);

    // 2. Layered Distant Alpine Mountain Silhouette Ridges (aerial perspective depth planes)
    const ridgeSpecs = [
      { z: -72, y: -4, width: 220, height: 34, haze: 0.42, seed: 1.7 },
      { z: -108, y: -2, width: 280, height: 48, haze: 0.62, seed: 4.3 },
      { z: -152, y: 2, width: 340, height: 64, haze: 0.78, seed: 8.9 },
    ];
    ridgeSpecs.forEach((spec) => {
      const geo = new THREE.PlaneGeometry(spec.width, spec.height, 96, 1);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y > 0) {
          const x = pos.getX(i);
          const normX = x / (spec.width * 0.5);
          const edgeDrop = 1 - Math.pow(Math.abs(normX), 2.8) * 0.55;
          const p1 = Math.abs(Math.sin(x * 0.035 + spec.seed) * 0.55);
          const p2 = Math.abs(Math.cos(x * 0.082 - spec.seed * 1.7) * 0.3);
          const p3 = Math.sin(x * 0.19 + spec.seed * 3.1) * 0.12;
          const peak = Math.max(0.15, (1.0 - p1 * 0.7 + p2 + p3) * edgeDrop);
          pos.setY(i, spec.height * (0.28 + peak * 0.72));
        } else {
          pos.setY(i, -spec.height * 0.65);
        }
      }
      geo.computeVertexNormals();

      const mat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: true,
        uniforms: {
          uRockColor: { value: new THREE.Color('#475567') },
          uHazeColor: { value: this.mistColorSky.clone() },
          uSunColor: { value: assets.sun.color.clone() },
          uHaze: { value: spec.haze },
          uChamberMix: { value: 0 },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying float vHeight;
          void main() {
            vUv = uv;
            vHeight = position.y;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uRockColor;
          uniform vec3 uHazeColor;
          uniform vec3 uSunColor;
          uniform float uHaze;
          uniform float uChamberMix;
          varying vec2 vUv;
          varying float vHeight;
          void main() {
            float ridgeSnow = smoothstep(0.55, 0.92, vUv.y);
            vec3 base = mix(uRockColor, vec3(0.76, 0.83, 0.91), ridgeSnow * 0.55);
            vec3 misted = mix(base, mix(uHazeColor, uSunColor, 0.08), uHaze);
            float alpha = (1.0 - uChamberMix) * smoothstep(0.0, 0.18, vUv.y);
            if (alpha < 0.02) discard;
            gl_FragColor = vec4(misted, alpha);
          }
        `,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, spec.y, spec.z);
      this.group.add(mesh);
      this.ridgeMeshes.push(mesh);
      this.ridgeMats.push(mat);
    });

    // 3. Three-Class Lit Instanced Snow Flakes (soft quads with velocity streak on near flakes)
    const flakeQuad = new THREE.PlaneGeometry(1, 1);
    const flakeGeo = new THREE.InstancedBufferGeometry();
    flakeGeo.index = flakeQuad.index;
    flakeGeo.attributes.position = flakeQuad.attributes.position;
    flakeGeo.attributes.uv = flakeQuad.attributes.uv;

    const offsets = new Float32Array(MAX_SNOW_FLAKES * 3);
    const attrs = new Float32Array(MAX_SNOW_FLAKES * 3); // x: size class, y: phase, z: fall speed
    let seed = 9187;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < MAX_SNOW_FLAKES; i++) {
      offsets[i * 3] = (rand() - 0.5) * 90;
      offsets[i * 3 + 1] = rand() * 58 - 22;
      offsets[i * 3 + 2] = rand() * 190 - 165;

      // 3 size classes: 60% fine far motes, 30% medium flakes, 10% close macro flakes
      const clsRoll = rand();
      const size = clsRoll < 0.6 ? 0.032 + rand() * 0.025 : clsRoll < 0.9 ? 0.068 + rand() * 0.038 : 0.12 + rand() * 0.05;
      // Terminal-velocity model roughly proportional to sqrt(size)
      const fallSpeed = 0.55 + Math.sqrt(size) * 2.1 + rand() * 0.25;

      attrs[i * 3] = size;
      attrs[i * 3 + 1] = rand() * Math.PI * 2;
      attrs[i * 3 + 2] = fallSpeed;
    }

    flakeGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
    flakeGeo.setAttribute('aAttr', new THREE.InstancedBufferAttribute(attrs, 3));
    flakeGeo.instanceCount = initialConfig.snowCount;

    this.snowUniforms = {
      uTime: { value: 0 },
      uWindDir: { value: this.shared.uWindDir.value },
      uWindGust: { value: 0.5 },
      uSunDir: { value: this.sunDir },
      uSunColor: { value: this.shared.uSunColor.value },
      uSkyColor: { value: this.coolShadowTint },
      uCamVel: { value: new THREE.Vector3() },
      uChamberMix: { value: 0 },
    };

    const snowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.snowUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aOffset;
        attribute vec3 aAttr;
        uniform float uTime;
        uniform vec3 uWindDir;
        uniform float uWindGust;
        uniform vec3 uCamVel;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vLit;

        void main() {
          vUv = uv;
          float size = aAttr.x;
          float phase = aAttr.y;
          float fallSpeed = aAttr.z;

          float gustForce = 0.65 + uWindGust * 1.45;
          vec3 p = aOffset;
          // Wrap volume horizontally/vertically around camera so flakes stay dense everywhere
          vec3 rel = p - cameraPosition;
          rel.x = mod(rel.x + uTime * uWindDir.x * gustForce * 1.4 + 45.0, 90.0) - 45.0;
          rel.y = mod(rel.y - uTime * fallSpeed + 22.0, 48.0) - 22.0;
          rel.z = mod(rel.z + uTime * uWindDir.z * gustForce * 1.2 + 42.0, 84.0) - 42.0;

          // Turbulent wobble
          rel.x += sin(uTime * 0.9 + phase + rel.y * 0.25) * 0.65;
          rel.z += cos(uTime * 0.72 + phase * 1.3) * 0.45;

          vec3 worldCenter = cameraPosition + rel;
          float dist = length(rel);

          // Billboard quad stretched slightly along wind + camera-relative velocity for near flakes
          vec3 viewDir = normalize(-rel + vec3(0.0001));
          vec3 streakVel = (uWindDir * gustForce * 1.15 - vec3(0.0, fallSpeed, 0.0)) - uCamVel * 0.42;
          float speedMag = length(streakVel);
          vec3 upAxis = speedMag > 0.05 ? normalize(streakVel) : vec3(0.0, 1.0, 0.0);
          vec3 rightAxis = normalize(cross(viewDir, upAxis) + vec3(0.0001, 0.0, 0.0));
          upAxis = normalize(cross(rightAxis, viewDir));

          float nearStretch = smoothstep(14.0, 2.5, dist) * clamp(speedMag * 0.22, 0.0, 2.4);
          vec3 vertexPos =
            worldCenter +
            rightAxis * position.x * size +
            upAxis * position.y * size * (1.0 + nearStretch);

          vLit = smoothstep(32.0, 4.0, dist);
          vAlpha = smoothstep(42.0, 10.0, dist) * smoothstep(1.2, 3.2, dist) * (0.28 + size * 3.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(vertexPos, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunColor;
        uniform vec3 uSkyColor;
        uniform float uChamberMix;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vLit;

        void main() {
          vec2 p = vUv * 2.0 - 1.0;
          float r2 = dot(p, p);
          if (r2 > 1.0) discard;
          float soft = pow(1.0 - r2, 1.85);
          // Sun-side vs shadow-side snow flake shading (dimmer in chamber dust)
          vec3 col = mix(uSkyColor * 0.72, uSunColor * 1.15, 0.55 * vLit + 0.15);
          col = mix(col, vec3(0.68, 0.74, 0.82), uChamberMix);
          gl_FragColor = vec4(col, soft * vAlpha * mix(0.65, 0.35, uChamberMix));
        }
      `,
    });

    this.snowMesh = new THREE.Mesh(flakeGeo, snowMat);
    this.snowMesh.frustumCulled = false;
    this.snowMesh.renderOrder = 5;
    this.group.add(this.snowMesh);

    // 4. Wind-Driven Ridgeline Spindrift Ribbons
    const driftGeo = new THREE.InstancedBufferGeometry();
    driftGeo.index = flakeQuad.index;
    driftGeo.attributes.position = flakeQuad.attributes.position;
    driftGeo.attributes.uv = flakeQuad.attributes.uv;

    const dOrigins = new Float32Array(MAX_SPINDRIFT * 3);
    const dSeeds = new Float32Array(MAX_SPINDRIFT * 2);
    for (let i = 0; i < MAX_SPINDRIFT; i++) {
      dOrigins[i * 3] = (rand() - 0.5) * 44;
      dOrigins[i * 3 + 1] = 0.25 + rand() * 3.8;
      dOrigins[i * 3 + 2] = -24 + rand() * 30;
      dSeeds[i * 2] = rand();
      dSeeds[i * 2 + 1] = 1.6 + rand() * 3.2; // length multiplier
    }
    driftGeo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(dOrigins, 3));
    driftGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(dSeeds, 2));
    driftGeo.instanceCount = initialConfig.spindriftCount;

    this.spindriftUniforms = {
      uTime: { value: 0 },
      uWindDir: { value: this.shared.uWindDir.value },
      uWindGust: { value: 0.5 },
      uSunColor: { value: this.shared.uSunColor.value },
      uFogColor: { value: this.shared.uFogColor.value },
      uChamberMix: { value: 0 },
    };

    const driftMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: this.spindriftUniforms,
      vertexShader: /* glsl */ `
        attribute vec3 aOrigin;
        attribute vec2 aSeed;
        uniform float uTime;
        uniform vec3 uWindDir;
        uniform float uWindGust;
        varying vec2 vUv;
        varying float vAlpha;

        void main() {
          vUv = uv;
          float phase = aSeed.x;
          float len = aSeed.y;
          float speed = 3.2 + uWindGust * 4.8 + phase * 1.8;
          float travel = fract(phase + uTime * speed * 0.032);

          vec3 center = aOrigin + uWindDir * ((travel - 0.5) * 28.0);
          center.y += sin(travel * 6.2831 + phase * 12.0) * 0.35 + (1.0 - travel) * 0.6;

          vec3 right = normalize(uWindDir);
          vec3 toCam = normalize(cameraPosition - center + vec3(0.0001));
          vec3 up = normalize(cross(toCam, right) + vec3(0.0, 0.001, 0.0));

          vec3 wp = center + right * position.x * len + up * position.y * (0.28 + phase * 0.32);
          float lifeFade = smoothstep(0.0, 0.18, travel) * smoothstep(1.0, 0.72, travel);
          vAlpha = lifeFade * (0.045 + uWindGust * 0.06);
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunColor;
        uniform vec3 uFogColor;
        uniform float uChamberMix;
        varying vec2 vUv;
        varying float vAlpha;

        void main() {
          float mx = sin(vUv.x * 3.14159);
          float my = sin(vUv.y * 3.14159);
          float mask = mx * mx * my * my;
          if (mask < 0.01) discard;
          vec3 col = mix(uFogColor, uSunColor, 0.42);
          gl_FragColor = vec4(col, mask * vAlpha * (1.0 - uChamberMix));
        }
      `,
    });

    this.spindriftMesh = new THREE.Mesh(driftGeo, driftMat);
    this.spindriftMesh.frustumCulled = false;
    this.spindriftMesh.renderOrder = 4;
    this.group.add(this.spindriftMesh);

    scene.add(this.group);
    flakeQuad.dispose();
  }

  public applyQuality(config: TierConfig): void {
    // Reconfigure shadow map resolution in place
    if (this.currentShadowSize !== config.shadowMapSize) {
      this.currentShadowSize = config.shadowMapSize;
      this.keyLight.shadow.mapSize.set(config.shadowMapSize, config.shadowMapSize);
      if (this.keyLight.shadow.map) {
        this.keyLight.shadow.map.dispose();
        this.keyLight.shadow.map = null;
      }
    }
    (this.snowMesh.geometry as THREE.InstancedBufferGeometry).instanceCount = config.snowCount;
    (this.spindriftMesh.geometry as THREE.InstancedBufferGeometry).instanceCount =
      config.spindriftCount;
  }

  public getEnvRotY(): number {
    return this.envRotY;
  }

  public getWindGust(): number {
    return this.smoothWindGust;
  }

  public update(
    scene: THREE.Scene,
    cameraPos: THREE.Vector3,
    elapsed: number,
    delta: number,
    scrollProgress: number
  ): void {
    // Shared slow wind gust envelope (~0.06 - 0.14 Hz multi-octave)
    const rawGust =
      0.5 +
      Math.sin(elapsed * 0.48) * 0.24 +
      Math.sin(elapsed * 0.87 + 1.3) * 0.16 +
      Math.cos(elapsed * 0.29 - 0.7) * 0.1;
    this.smoothWindGust = damp(this.smoothWindGust, THREE.MathUtils.clamp(rawGust, 0.1, 1.0), 1.8, delta);

    // Smooth atmospheric shift from sunlit alpine summit -> high sky -> dark stone chamber
    const chamberMix = smoothstep(0.74, 0.9, scrollProgress);
    const skyLift = smoothstep(0.08, 0.3, scrollProgress) * (1 - chamberMix);

    this.shared.uTime.value = elapsed;
    this.shared.uWindGust.value = this.smoothWindGust;
    this.shared.uChamberMix.value = chamberMix;
    this.shared.uCameraWorldPos.value.copy(cameraPos);

    this.shared.uFogColor.value
      .copy(this.mistColorValley)
      .lerp(this.mistColorSky, skyLift * 0.55)
      .lerp(this.mistColorChamber, chamberMix);
    this.shared.uFogDensity.value = THREE.MathUtils.lerp(0.0175, 0.025, chamberMix);
    this.shared.uFogHeightFalloff.value = THREE.MathUtils.lerp(0.115, 0.015, chamberMix);

    this.skyUniforms.uTime.value = elapsed;
    this.skyUniforms.uChamberMix.value = chamberMix;
    this.skyUniforms.uWindGust.value = this.smoothWindGust;
    this.skyUniforms.uTopColor.value
      .copy(this.skyTopValley)
      .lerp(this.mistColorSky, skyLift * 0.45)
      .lerp(this.skyTopChamber, chamberMix);
    this.skyUniforms.uHorizonColor.value.copy(this.shared.uFogColor.value);

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(this.shared.uFogColor.value);
    }

    // Update ridge silhouettes haze tint
    for (let i = 0; i < this.ridgeMats.length; i++) {
      this.ridgeMats[i].uniforms.uHazeColor.value.copy(this.shared.uFogColor.value);
      this.ridgeMats[i].uniforms.uChamberMix.value = chamberMix;
      this.ridgeMeshes[i].visible = chamberMix < 0.98 && scrollProgress < 0.72;
    }

    // Keep shadow frustum tightly anchored near the active camera focus (summit or slabs)
    const anchorZ = scrollProgress < 0.16 ? 0 : cameraPos.z - 16;
    const anchorY = scrollProgress < 0.16 ? 0 : cameraPos.y;
    this.keyLight.target.position.set(0, anchorY, anchorZ);
    this.keyLight.position.set(
      this.sunDir.x * 42,
      anchorY + this.sunDir.y * 42,
      anchorZ + this.sunDir.z * 42
    );
    this.keyLight.target.updateMatrixWorld();

    this.hemiLight.intensity = THREE.MathUtils.lerp(0.95, 0.25, chamberMix);
    this.keyLight.intensity = THREE.MathUtils.lerp(3.0, 0.9, chamberMix);
    this.fillLight.intensity = THREE.MathUtils.lerp(0.55, 0.25, chamberMix);
    this.fillLight.color.copy(this.coolShadowTint).lerp(this.chamberFill, chamberMix);
    scene.environmentIntensity = THREE.MathUtils.lerp(0.95, 0.36, chamberMix);

    // Camera velocity for realistic flake parallax streaks
    if (!this.hasPrevCam) {
      this.prevCamPos.copy(cameraPos);
      this.hasPrevCam = true;
    }
    const invDt = 1 / Math.max(delta, 0.001);
    this.tmpCamDelta.subVectors(cameraPos, this.prevCamPos).multiplyScalar(invDt);
    this.prevCamPos.copy(cameraPos);
    this.snowUniforms.uCamVel.value.lerp(this.tmpCamDelta, 1 - Math.exp(-8 * delta));
    this.snowUniforms.uTime.value = elapsed;
    this.snowUniforms.uWindGust.value = this.smoothWindGust;
    this.snowUniforms.uChamberMix.value = chamberMix;

    this.spindriftUniforms.uTime.value = elapsed;
    this.spindriftUniforms.uWindGust.value = this.smoothWindGust;
    this.spindriftUniforms.uChamberMix.value = chamberMix;
    this.spindriftMesh.visible = scrollProgress < 0.45;

    this.skyMesh.position.copy(cameraPos);
    this.sunWorldFar.copy(cameraPos).addScaledVector(this.sunDir, 280);
  }

  public dispose(): void {
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  }
}
