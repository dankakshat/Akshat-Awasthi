import * as THREE from 'three';
import { GLSL_SIMPLEX_NOISE_3D } from '../shaders/noise.glsl';

/**
 * Monochrome misty alpine atmosphere:
 * neutral slate-silver sky dome, fog transitions from snowy valley to pedestal chamber,
 * crisp key/rim lighting, and fine drifting snow motes.
 */
export class AtmosphereSystem {
  public readonly group = new THREE.Group();
  public readonly fog: THREE.FogExp2;
  public readonly ambientLight: THREE.AmbientLight;
  public readonly keyLight: THREE.DirectionalLight;
  public readonly fillLight: THREE.DirectionalLight;

  private readonly skyUniforms: {
    uTime: { value: number };
    uTopColor: { value: THREE.Color };
    uMidColor: { value: THREE.Color };
    uChamberMix: { value: number };
  };

  private readonly snowUniforms: {
    uTime: { value: number };
    uPixelRatio: { value: number };
    uScrollVel: { value: number };
  };

  private readonly mistColorValley = new THREE.Color('#9fa6b0');
  private readonly mistColorSky = new THREE.Color('#b6bcc4');
  private readonly mistColorChamber = new THREE.Color('#272b32');
  private readonly skyTopValley = new THREE.Color('#5f6670');
  private readonly skyTopChamber = new THREE.Color('#13161b');

  private readonly skyMesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    this.fog = new THREE.FogExp2(this.mistColorValley.getHex(), 0.0155);
    scene.fog = this.fog;
    scene.background = this.mistColorValley.clone();

    this.ambientLight = new THREE.AmbientLight('#d9dde2', 0.72);
    this.keyLight = new THREE.DirectionalLight('#ffffff', 2.35);
    this.keyLight.position.set(16, 26, 20);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 75;
    const s = 16;
    this.keyLight.shadow.camera.left = -s;
    this.keyLight.shadow.camera.right = s;
    this.keyLight.shadow.camera.top = s;
    this.keyLight.shadow.camera.bottom = -s;
    this.keyLight.shadow.bias = -0.0005;

    this.fillLight = new THREE.DirectionalLight('#aeb7c2', 1.0);
    this.fillLight.position.set(-22, 10, -18);

    this.group.add(this.ambientLight, this.keyLight, this.fillLight);

    this.skyUniforms = {
      uTime: { value: 0 },
      uTopColor: { value: this.skyTopValley.clone() },
      uMidColor: { value: this.mistColorSky.clone() },
      uChamberMix: { value: 0 },
    };

    const skyGeo = new THREE.SphereGeometry(280, 40, 28);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform float uChamberMix;
        varying vec3 vWorldPos;
        ${GLSL_SIMPLEX_NOISE_3D}

        void main() {
          vec3 dir = normalize(vWorldPos - cameraPosition);
          float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
          float cloudNoise = snoise(vec3(dir.xz * 2.4 + vec2(uTime * 0.018, 0.0), dir.y * 1.4));

          vec3 col = mix(uMidColor, uTopColor, smoothstep(0.36, 0.92, h));
          col += vec3(0.06) * cloudNoise * (1.0 - uChamberMix);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    // Subtle monochrome airborne snow / frost motes
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const scales = new Float32Array(count);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 84;
      positions[i * 3 + 1] = Math.random() * 52 - 22;
      positions[i * 3 + 2] = Math.random() * 165 - 135;
      scales[i] = 0.4 + Math.random() * 1.4;
      phases[i] = Math.random() * Math.PI * 2;
    }

    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    snowGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.snowUniforms = {
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      uScrollVel: { value: 0 },
    };

    const snowMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: this.snowUniforms,
      vertexShader: /* glsl */ `
        attribute float aScale;
        attribute float aPhase;
        uniform float uTime;
        uniform float uPixelRatio;
        uniform float uScrollVel;
        varying float vAlpha;

        void main() {
          vec3 p = position;
          p.x += sin(uTime * 0.4 + aPhase + p.y * 0.1) * 1.1;
          p.y = mod(p.y - uTime * (0.55 + aScale * 0.25) + 22.0, 52.0) - 22.0;
          p.z += cos(uTime * 0.28 + aPhase) * 0.7 + uScrollVel * 3.5;

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          gl_PointSize = aScale * 13.0 * uPixelRatio / dist;
          vAlpha = smoothstep(70.0, 10.0, dist) * 0.5;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - vec2(0.5));
          float soft = smoothstep(0.5, 0.1, d);
          if (soft < 0.01) discard;
          gl_FragColor = vec4(vec3(0.95, 0.96, 0.98), soft * vAlpha);
        }
      `,
    });

    const snowPoints = new THREE.Points(snowGeo, snowMat);
    snowPoints.frustumCulled = false;
    this.group.add(snowPoints);

    scene.add(this.group);
  }

  public update(
    scene: THREE.Scene,
    cameraPos: THREE.Vector3,
    elapsed: number,
    scrollProgress: number,
    scrollVelocity: number
  ): void {
    // Transition mist smoothly from alpine sky (0..0.72) to dark chamber (0.82..1.0)
    const chamberMix = THREE.MathUtils.smoothstep(scrollProgress, 0.74, 0.9);
    const skyLift = THREE.MathUtils.smoothstep(scrollProgress, 0.08, 0.3) * (1 - chamberMix);

    this.skyUniforms.uTime.value = elapsed;
    this.skyUniforms.uChamberMix.value = chamberMix;
    this.skyUniforms.uTopColor.value
      .copy(this.skyTopValley)
      .lerp(this.mistColorSky, skyLift * 0.65)
      .lerp(this.skyTopChamber, chamberMix);

    this.skyUniforms.uMidColor.value
      .copy(this.mistColorValley)
      .lerp(this.mistColorSky, skyLift * 0.5)
      .lerp(this.mistColorChamber, chamberMix);

    this.fog.color
      .copy(this.mistColorValley)
      .lerp(this.mistColorSky, skyLift * 0.65)
      .lerp(this.mistColorChamber, chamberMix);
    this.fog.density = THREE.MathUtils.lerp(0.014, 0.024, chamberMix);

    if (scene.background instanceof THREE.Color) {
      scene.background.copy(this.fog.color);
    }

    this.ambientLight.intensity = THREE.MathUtils.lerp(0.72, 0.35, chamberMix);
    this.keyLight.intensity = THREE.MathUtils.lerp(2.35, 1.15, chamberMix);
    scene.environmentIntensity = THREE.MathUtils.lerp(0.92, 0.42, chamberMix);

    this.snowUniforms.uTime.value = elapsed;
    this.snowUniforms.uScrollVel.value = THREE.MathUtils.lerp(
      this.snowUniforms.uScrollVel.value,
      scrollVelocity,
      0.15
    );

    this.skyMesh.position.copy(cameraPos);
  }

  public setPixelRatio(dpr: number): void {
    this.snowUniforms.uPixelRatio.value = dpr;
  }
}
