import * as THREE from 'three';
import { LoadedAssets } from '../engine/AssetLibrary';
import { sampleAlpineHeight } from './TerrainSystem';

export interface IglooBrick {
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  normal: THREE.Vector3;
  code: string;
  pushAmount: number;
  targetPush: number;
  emissiveUniform: { value: number };
}

export interface TelemetryPoint {
  x: number;
  y: number;
  code: string;
}

function createChiseledBlockGeometry(w: number, h: number, d: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, 6, 4, 4);
  const pos = geo.attributes.position as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = Math.abs(x) / (w * 0.5);
    const ny = Math.abs(y) / (h * 0.5);
    if (nx > 0.84 && ny > 0.84) {
      x *= 0.93;
      y *= 0.91;
    }

    const chip = Math.sin(x * 8.4 + seed * 13.7) * Math.cos(y * 10.1 + z * 7.2) * 0.028;
    pos.setXYZ(i, x + chip, y + chip * 0.7, z + chip * 0.8);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Photorealistic PBR Igloo Hero Monument:
 * Real cliff_side & snow_02 normal/roughness maps + HDRI reflection + real soft cast shadows +
 * luminous internal core light leaking through gaps + drifting doorway mist + hover extrusion lines.
 */
export class IglooHero {
  public readonly group = new THREE.Group();
  public readonly bricks: IglooBrick[] = [];
  public readonly hitMeshes: THREE.Mesh[] = [];
  public readonly center = new THREE.Vector3(0, 0, 0);

  private readonly coreUniforms = { uTime: { value: 0 } };
  private readonly mistSprites: Array<{ sprite: THREE.Sprite; baseX: number; baseY: number; phase: number }> = [];
  private readonly portalAngle = 0.54;
  private hoveredBrickIdx = -1;

  constructor(scene: THREE.Scene, assets: LoadedAssets) {
    const baseY = sampleAlpineHeight(0, 0) - 0.14;
    this.center.set(0, baseY, 0);
    this.group.position.copy(this.center);

    const domeRadius = 2.7;

    // 1. Glowing inner radiant dome core & warm-white seam light
    const coreGeo = new THREE.SphereGeometry(domeRadius * 0.86, 36, 22, 0, Math.PI * 2, 0, Math.PI * 0.54);
    const coreMat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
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
        varying vec3 vPos;
        void main() {
          float pulse = 0.94 + 0.06 * sin(uTime * 1.4 + vPos.y * 2.0);
          float h = clamp(vPos.y / 2.4, 0.0, 1.0);
          vec3 glow = mix(vec3(0.86, 0.90, 0.96), vec3(1.15, 1.18, 1.24), h) * pulse;
          gl_FragColor = vec4(glow, 1.0);
        }
      `,
    });
    this.group.add(new THREE.Mesh(coreGeo, coreMat));

    const innerLight = new THREE.PointLight('#eef4ff', 4.5, 9.5, 1.8);
    innerLight.position.set(0, 1.35, 0);
    this.group.add(innerLight);

    const doorwayLight = new THREE.PointLight('#ffffff', 2.4, 7.5, 1.8);
    doorwayLight.position.set(
      Math.sin(this.portalAngle) * 3.0,
      0.85,
      Math.cos(this.portalAngle) * 3.0
    );
    this.group.add(doorwayLight);

    // 2. Stacked Curved PBR Stone/Ice Brick Courses
    const brickDiff = assets.cliffTextures.map.clone();
    brickDiff.repeat.set(0.65, 0.65);
    brickDiff.needsUpdate = true;

    const brickNor = assets.cliffTextures.normalMap.clone();
    brickNor.repeat.set(0.65, 0.65);
    brickNor.needsUpdate = true;

    const brickRough = assets.cliffTextures.roughnessMap.clone();
    brickRough.repeat.set(0.65, 0.65);
    brickRough.needsUpdate = true;

    const courses = [
      { lat: 0.14, count: 16, h: 0.55, d: 0.54 },
      { lat: 0.37, count: 15, h: 0.53, d: 0.52 },
      { lat: 0.61, count: 13, h: 0.51, d: 0.48 },
      { lat: 0.86, count: 10, h: 0.48, d: 0.44 },
      { lat: 1.12, count: 7, h: 0.44, d: 0.4 },
    ];

    let brickCounter = 1;
    courses.forEach((course, rowIdx) => {
      const r = domeRadius * Math.cos(course.lat);
      const arcStep = (Math.PI * 2) / course.count;
      const brickWidth = r * arcStep * 0.9;

      for (let i = 0; i < course.count; i++) {
        const theta = i * arcStep + (rowIdx % 2) * (arcStep * 0.5);
        const diff = Math.atan2(
          Math.sin(theta - this.portalAngle),
          Math.cos(theta - this.portalAngle)
        );
        if (rowIdx <= 1 && Math.abs(diff) < 0.42) continue;

        const seed = (brickCounter * 0.37) % 1;
        const geo = createChiseledBlockGeometry(brickWidth, course.h, course.d, seed);
        const { mat, emissiveUniform } = this.createPbrBrickMaterial(
          brickDiff,
          brickNor,
          brickRough,
          seed
        );
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const normal = new THREE.Vector3(
          Math.sin(theta) * Math.cos(course.lat),
          Math.sin(course.lat),
          Math.cos(theta) * Math.cos(course.lat)
        ).normalize();

        const basePos = normal.clone().multiplyScalar(domeRadius + (seed - 0.5) * 0.045);
        mesh.position.copy(basePos);
        mesh.lookAt(basePos.clone().add(normal));

        this.addBrick(mesh, basePos, normal, brickCounter++, emissiveUniform);
      }
    });

    // Capstone Ring
    const capGeo = new THREE.CylinderGeometry(0.62, 0.78, 0.36, 9);
    const { mat: capMat, emissiveUniform: capUni } = this.createPbrBrickMaterial(
      brickDiff,
      brickNor,
      brickRough,
      0.5
    );
    const capMesh = new THREE.Mesh(capGeo, capMat);
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    const capPos = new THREE.Vector3(0, domeRadius + 0.02, 0);
    capMesh.position.copy(capPos);
    this.addBrick(capMesh, capPos, new THREE.Vector3(0, 1, 0), brickCounter++, capUni);

    // 3. Arched Entrance Tunnel
    const tunnelDir = new THREE.Vector3(Math.sin(this.portalAngle), 0, Math.cos(this.portalAngle));
    const tunnelRight = new THREE.Vector3(tunnelDir.z, 0, -tunnelDir.x);
    const archDepths = [2.62, 3.22, 3.82];
    const archAngles = [-0.72, -0.36, 0, 0.36, 0.72];

    archDepths.forEach((distForward, ringIdx) => {
      archAngles.forEach((ang, archIdx) => {
        const seed = ((ringIdx * 5 + archIdx + 7) * 0.29) % 1;
        const geo = createChiseledBlockGeometry(0.46, 0.44, 0.52, seed);
        const { mat, emissiveUniform } = this.createPbrBrickMaterial(
          brickDiff,
          brickNor,
          brickRough,
          seed
        );
        const mesh = new THREE.Mesh(geo, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const archR = 1.02;
        const localSide = Math.sin(ang) * archR;
        const localUp = Math.cos(ang) * archR + 0.28;
        if (localUp < 0.26) return;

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

        mesh.position.copy(basePos);
        mesh.lookAt(basePos.clone().add(tunnelDir));
        mesh.rotateZ(-ang);

        this.addBrick(mesh, basePos, outward, brickCounter++, emissiveUniform);
      });
    });

    // 4. Subtle drifting mist sprites billowing near the ground & doorway
    for (let i = 0; i < 8; i++) {
      const spMat = new THREE.SpriteMaterial({
        map: assets.mistSprite,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(spMat);
      const angle = (i / 8) * Math.PI * 2;
      const dist = 3.2 + (i % 3) * 1.1;
      const sx = Math.cos(angle) * dist;
      const sz = Math.sin(angle) * dist;
      const sy = 0.6 + (i % 2) * 0.35;
      sprite.position.set(sx, sy, sz);
      sprite.scale.set(4.5, 2.4, 1);
      this.group.add(sprite);
      this.mistSprites.push({ sprite, baseX: sx, baseY: sy, phase: i * 1.3 });
    }

    scene.add(this.group);
  }

  private createPbrBrickMaterial(
    map: THREE.Texture,
    normalMap: THREE.Texture,
    roughnessMap: THREE.Texture,
    seed: number
  ): { mat: THREE.MeshStandardMaterial; emissiveUniform: { value: number } } {
    const shade = 0.44 + seed * 0.2;
    const emissiveUniform = { value: 0 };

    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(shade * 0.88, shade * 0.92, shade),
      map,
      normalMap,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap,
      roughness: 0.74,
      metalness: 0.1,
      envMapIntensity: 1.15,
    });

    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uPushGlow = emissiveUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vBrickWorld;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vBrickWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uPushGlow;
          varying vec3 vBrickWorld;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          // Desaturate warm cliff rock into cold glacial ice-slate stone
          float bLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(bLum * 0.92, bLum * 0.96, bLum * 1.04), 0.88);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float distToCenter = length(vBrickWorld.xz);
          float seamGlow = smoothstep(2.9, 1.85, distToCenter) * 0.22;
          totalEmissiveRadiance += vec3(0.92, 0.95, 1.0) * (seamGlow + uPushGlow * 0.55);`
        );
    };

    return { mat, emissiveUniform };
  }

  private addBrick(
    mesh: THREE.Mesh,
    basePos: THREE.Vector3,
    normal: THREE.Vector3,
    index: number,
    emissiveUniform: { value: number }
  ): void {
    const idx = this.bricks.length;
    mesh.userData = { brickIndex: idx };
    this.group.add(mesh);
    this.hitMeshes.push(mesh);
    this.bricks.push({
      mesh,
      basePos,
      normal,
      code: String(index).padStart(2, '0'),
      pushAmount: 0,
      targetPush: 0,
      emissiveUniform,
    });
  }

  public setHoveredBrick(index: number): void {
    this.hoveredBrickIdx = index;
  }

  public update(
    elapsed: number,
    delta: number,
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number
  ): TelemetryPoint[] {
    this.coreUniforms.uTime.value = elapsed;

    this.mistSprites.forEach((m) => {
      m.sprite.position.x = m.baseX + Math.sin(elapsed * 0.32 + m.phase) * 0.45;
      m.sprite.position.y = m.baseY + Math.cos(elapsed * 0.25 + m.phase) * 0.14;
    });

    const activeSet = new Set<number>();
    if (this.hoveredBrickIdx >= 0 && this.hoveredBrickIdx < this.bricks.length) {
      const origin = this.bricks[this.hoveredBrickIdx].basePos;
      this.bricks
        .map((b, i) => ({ i, d: b.basePos.distanceToSquared(origin) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 4)
        .forEach((entry) => activeSet.add(entry.i));
    }

    const telemetry: TelemetryPoint[] = [];
    const tmpWorld = new THREE.Vector3();

    this.bricks.forEach((b, i) => {
      b.targetPush = activeSet.has(i) ? (i === this.hoveredBrickIdx ? 1.0 : 0.65) : 0;
      b.pushAmount += (b.targetPush - b.pushAmount) * Math.min(1, delta * 9.5);
      b.mesh.position.copy(b.basePos).addScaledVector(b.normal, b.pushAmount * 0.34);
      b.emissiveUniform.value = b.pushAmount;

      if (activeSet.has(i) && b.pushAmount > 0.12) {
        b.mesh.getWorldPosition(tmpWorld);
        tmpWorld.project(camera);
        telemetry.push({
          x: (tmpWorld.x * 0.5 + 0.5) * viewportW,
          y: (-tmpWorld.y * 0.5 + 0.5) * viewportH,
          code: b.code,
        });
      }
    });

    return telemetry;
  }
}
