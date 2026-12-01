import * as THREE from 'three';
import { PortfolioConfig, ProjectItem, SculptureMode } from '../data/portfolio';
import { AtmosphereSystem } from '../world/AtmosphereSystem';
import { CrystalVault, IceSlabInstance } from '../world/CrystalVault';
import { IglooHero, TelemetryPoint } from '../world/IglooHero';
import { ParticleMatrix } from '../world/ParticleMatrix';
import { PortalGate } from '../world/PortalGate';
import { TerrainSystem } from '../world/TerrainSystem';
import { loadAllAssets } from './AssetLibrary';
import { AudioEngine } from './AudioEngine';
import { PostProcessPipeline } from './PostProcessPipeline';

export interface ProjectedCallout {
  project: ProjectItem;
  tl: { x: number; y: number };
  tr: { x: number; y: number };
  br: { x: number; y: number };
  center: { x: number; y: number };
}

export interface WorldCallbacks {
  onLoadProgress: (fraction: number, status: string) => void;
  onProgress: (progress: number) => void;
  onIglooTelemetry: (points: TelemetryPoint[]) => void;
  onActiveSlabCallout: (callout: ProjectedCallout | null) => void;
  onHoverInteractive: (hovered: boolean) => void;
  onOpenProject: (project: ProjectItem) => void;
  onReady: () => void;
}

/**
 * Master photorealistic PBR + GPGPU WebGL scene orchestrator.
 * Supports dynamic number of featured 3D Crystal Slabs along the sky spline.
 */
export class WorldController {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;

  private readonly atmosphere: AtmosphereSystem;
  private terrain!: TerrainSystem;
  private igloo!: IglooHero;
  private vault!: CrystalVault;
  private portal!: PortalGate;
  private particles!: ParticleMatrix;
  private readonly post: PostProcessPipeline;
  private readonly audio: AudioEngine;
  private readonly callbacks: WorldCallbacks;

  private slabStops: number[] = [];
  private sectionStops: number[] = [0, 1];
  private cameraCurve!: THREE.CatmullRomCurve3;
  private lookCurve!: THREE.CatmullRomCurve3;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2(0, 0);
  private readonly smoothPointer = new THREE.Vector2(0, 0);
  private readonly particlePlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 204);
  private readonly planeIntersect = new THREE.Vector3();

  private targetScroll = 0;
  private currentScroll = 0;
  private scrollVelocity = 0;

  private overlayBlocked = false;
  private inspectedSlab: IceSlabInstance | null = null;
  private inspectBlend = 0;
  private hoveredSlab: IceSlabInstance | null = null;
  private lastHoveredBrick = -1;

  private touchStartY = 0;
  private pointerDownPos = new THREE.Vector2();

  private readonly clock = new THREE.Clock();
  private rafId = 0;
  private isInitialized = false;

  private readonly tmpCamPos = new THREE.Vector3();
  private readonly tmpLookPos = new THREE.Vector3();
  private readonly inspectCamPos = new THREE.Vector3();
  private readonly inspectLookPos = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();

  constructor(
    canvas: HTMLCanvasElement,
    config: PortfolioConfig,
    audio: AudioEngine,
    callbacks: WorldCallbacks
  ) {
    this.canvas = canvas;
    this.audio = audio;
    this.callbacks = callbacks;

    const width = window.innerWidth;
    const height = window.innerHeight;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 460);
    this.atmosphere = new AtmosphereSystem(this.scene);
    this.post = new PostProcessPipeline(this.renderer, this.scene, this.camera, width, height);

    this.bindEvents();
    void this.boot(config);
  }

  private async boot(config: PortfolioConfig): Promise<void> {
    try {
      const assets = await loadAllAssets(this.renderer, this.callbacks.onLoadProgress);

      this.scene.environment = assets.envMap;
      this.scene.environmentIntensity = 0.92;

      const featured = config.projects.filter((p) => p.featured);

      this.terrain = new TerrainSystem(this.scene, assets);
      this.igloo = new IglooHero(this.scene, assets);
      this.vault = new CrystalVault(this.scene, featured, assets);
      this.portal = new PortalGate(this.scene, assets);
      this.particles = new ParticleMatrix(this.scene, this.renderer, assets);

      const iglooY = this.igloo.center.y;
      const pZ = this.portal.center.z;
      const cZ = this.particles.center.z;
      const chamberY = this.portal.center.y;

      const camPoints = [
        new THREE.Vector3(0.25, iglooY + 2.4, 10.6), // 0: Summit Igloo
        new THREE.Vector3(0.0, 9.5, 2.0), // 1: Sky Tilt
        ...this.vault.slabs.map((s) => s.cameraPosition), // 2..(2+N-1): Featured Crystal Slabs
        new THREE.Vector3(0.0, chamberY, pZ + 13.0), // Portal Approach
        new THREE.Vector3(0.0, chamberY, pZ - 4.5), // Portal Exit
        new THREE.Vector3(0.0, chamberY + 0.4, cZ + 10.5), // Pedestal Chamber
      ];

      const lookPoints = [
        new THREE.Vector3(0.4, iglooY + 1.45, 0.3),
        new THREE.Vector3(0.0, 17.0, -14.0),
        ...this.vault.slabs.map((s) => s.lookTarget),
        new THREE.Vector3(0.0, chamberY, cZ),
        new THREE.Vector3(0.0, chamberY, cZ),
        new THREE.Vector3(0.0, chamberY - 0.5, cZ),
      ];

      const segments = camPoints.length - 1;
      this.slabStops = this.vault.slabs.map((_, i) => (i + 2) / segments);
      const portalStop = (this.vault.slabs.length + 2) / segments;
      this.sectionStops = [0, ...this.slabStops, portalStop, 1.0];

      this.cameraCurve = new THREE.CatmullRomCurve3(camPoints, false, 'catmullrom', 0.4);
      this.lookCurve = new THREE.CatmullRomCurve3(lookPoints, false, 'catmullrom', 0.4);

      this.camera.position.copy(camPoints[0]);
      this.camera.lookAt(lookPoints[0]);

      this.isInitialized = true;
      this.callbacks.onLoadProgress(1, 'COMPILING GPU PIPELINES');
      this.post.render(0, 0.016, 0, 0);
      this.callbacks.onReady();
      this.animate();
    } catch (err) {
      console.error('Failed to boot 3D world:', err);
      this.callbacks.onLoadProgress(1, 'ASSET LOAD ERROR');
      this.callbacks.onReady();
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.post.setSize(w, h);
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.isInitialized || this.inspectedSlab || this.overlayBlocked) return;
    e.preventDefault();
    const delta = THREE.MathUtils.clamp(e.deltaY * 0.00034, -0.05, 0.05);
    this.targetScroll = THREE.MathUtils.clamp(this.targetScroll + delta, 0, 1);
  };

  private handleTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 1) {
      this.touchStartY = e.touches[0].clientY;
    }
  };

  private handleTouchMove = (e: TouchEvent): void => {
    if (!this.isInitialized || this.inspectedSlab || this.overlayBlocked || e.touches.length !== 1) return;
    e.preventDefault();
    const dy = this.touchStartY - e.touches[0].clientY;
    this.touchStartY = e.touches[0].clientY;
    const delta = THREE.MathUtils.clamp(dy * 0.0011, -0.05, 0.05);
    this.targetScroll = THREE.MathUtils.clamp(this.targetScroll + delta, 0, 1);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    this.pointerNdc.x = (e.clientX / window.innerWidth) * 2 - 1;
    this.pointerNdc.y = -(e.clientY / window.innerHeight) * 2 + 1;
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.pointerDownPos.set(e.clientX, e.clientY);
  };

  private handlePointerUp = (e: PointerEvent): void => {
    const moved = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (!this.isInitialized || moved > 8 || this.inspectedSlab || this.overlayBlocked) return;

    if (this.hoveredSlab) {
      this.inspectProject(this.hoveredSlab.project);
    }
  };

  public setOverlayBlocked(blocked: boolean): void {
    this.overlayBlocked = blocked;
  }

  public scrollToProgress(progress: number): void {
    if (!this.isInitialized) return;
    if (this.inspectedSlab) {
      this.closeInspection();
    }
    this.targetScroll = THREE.MathUtils.clamp(progress, 0, 1);
  }

  public stepSection(direction: 1 | -1): void {
    if (!this.isInitialized) return;
    let bestIdx = 0;
    let bestDist = Infinity;
    this.sectionStops.forEach((s, i) => {
      const d = Math.abs(this.targetScroll - s);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    });
    const nextIdx = THREE.MathUtils.clamp(bestIdx + direction, 0, this.sectionStops.length - 1);
    this.scrollToProgress(this.sectionStops[nextIdx]);
  }

  public inspectProject(project: ProjectItem): void {
    if (!this.isInitialized) return;
    const slab = this.vault.slabs.find((s) => s.project.id === project.id);
    if (slab) {
      this.inspectedSlab = slab;
      this.targetScroll = this.slabStops[slab.index] ?? this.targetScroll;
    } else {
      this.inspectedSlab = null;
    }
    this.post.triggerDive(1.0);
    this.audio.playDive(true);
    this.callbacks.onOpenProject(project);
  }

  public closeInspection(): void {
    if (!this.inspectedSlab) return;
    this.inspectedSlab = null;
    this.post.triggerDive(0.6);
    this.audio.playDive(false);
  }

  public setPedestalSculpture(mode: SculptureMode): void {
    if (!this.isInitialized) return;
    this.particles.setSculpture(mode);
    this.audio.playChime(587.33, 0.06);
  }

  private projectObject(obj: THREE.Object3D, w: number, h: number): { x: number; y: number } {
    obj.getWorldPosition(this.tmpVec);
    this.tmpVec.project(this.camera);
    return {
      x: (this.tmpVec.x * 0.5 + 0.5) * w,
      y: (-this.tmpVec.y * 0.5 + 0.5) * h,
    };
  }

  private animate = (): void => {
    this.rafId = requestAnimationFrame(this.animate);
    if (!this.isInitialized) return;

    const delta = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    const w = window.innerWidth;
    const h = window.innerHeight;

    const prevScroll = this.currentScroll;
    this.currentScroll += (this.targetScroll - this.currentScroll) * Math.min(1, delta * 4.8);
    this.scrollVelocity = (this.currentScroll - prevScroll) / Math.max(delta, 0.001);

    this.smoothPointer.lerp(this.pointerNdc, Math.min(1, delta * 5.5));

    const u = THREE.MathUtils.clamp(this.currentScroll, 0, 1);
    this.cameraCurve.getPoint(u, this.tmpCamPos);
    this.lookCurve.getPoint(u, this.tmpLookPos);

    const parallaxScale = this.inspectedSlab ? 0.15 : 0.65;
    this.tmpCamPos.x += this.smoothPointer.x * parallaxScale;
    this.tmpCamPos.y += this.smoothPointer.y * parallaxScale * 0.45;

    const targetInspect = this.inspectedSlab ? 1 : 0;
    this.inspectBlend += (targetInspect - this.inspectBlend) * Math.min(1, delta * 5.2);

    if (this.inspectedSlab && this.inspectBlend > 0.001) {
      const p = this.inspectedSlab.group.position;
      this.inspectCamPos.set(p.x, p.y, p.z + 4.25);
      this.inspectLookPos.set(p.x, p.y, p.z);
      this.tmpCamPos.lerp(this.inspectCamPos, this.inspectBlend);
      this.tmpLookPos.lerp(this.inspectLookPos, this.inspectBlend);
    }

    this.camera.position.copy(this.tmpCamPos);
    this.camera.lookAt(this.tmpLookPos);

    this.atmosphere.update(
      this.scene,
      this.camera.position,
      elapsed,
      this.currentScroll,
      this.scrollVelocity
    );
    this.terrain.update(this.currentScroll);

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    let brickIdx = -1;
    if (this.currentScroll < 0.08 && !this.overlayBlocked) {
      const brickHits = this.raycaster.intersectObjects(this.igloo.hitMeshes, false);
      if (brickHits.length > 0) {
        brickIdx = brickHits[0].object.userData.brickIndex as number;
      }
    }
    if (brickIdx !== this.lastHoveredBrick) {
      this.lastHoveredBrick = brickIdx;
      this.igloo.setHoveredBrick(brickIdx);
      if (brickIdx >= 0) {
        this.audio.playChime(660 + (brickIdx % 7) * 45, 0.035);
      }
    }

    const telemetry = this.igloo.update(elapsed, delta, this.camera, w, h);
    this.callbacks.onIglooTelemetry(
      this.currentScroll < 0.06 && !this.overlayBlocked ? telemetry : []
    );

    const firstSlab = (this.slabStops[0] ?? 0.2) - 0.07;
    const lastSlab = (this.slabStops[this.slabStops.length - 1] ?? 0.7) + 0.07;

    let activeHover: IceSlabInstance | null = null;
    if (
      this.currentScroll >= firstSlab &&
      this.currentScroll <= lastSlab &&
      !this.inspectedSlab &&
      !this.overlayBlocked
    ) {
      const visibleHits = this.vault.hitMeshes.filter((m) => m.parent?.visible);
      const slabHits = this.raycaster.intersectObjects(visibleHits, false);
      if (slabHits.length > 0) {
        activeHover = this.vault.slabs[slabHits[0].object.userData.slabIndex as number];
      }
    }

    if (activeHover !== this.hoveredSlab) {
      if (this.hoveredSlab) this.hoveredSlab.isHovered = false;
      this.hoveredSlab = activeHover;
      if (this.hoveredSlab) {
        this.hoveredSlab.isHovered = true;
        this.audio.playChime(880, 0.045);
      }
      this.callbacks.onHoverInteractive(Boolean(this.hoveredSlab) || brickIdx >= 0);
    } else if (brickIdx >= 0) {
      this.callbacks.onHoverInteractive(true);
    }

    this.vault.update(
      elapsed,
      delta,
      this.smoothPointer.x,
      this.smoothPointer.y,
      this.currentScroll,
      this.slabStops
    );

    let nearestSlab: IceSlabInstance | null = null;
    let nearestDist = Infinity;
    for (let i = 0; i < this.vault.slabs.length; i++) {
      const d = Math.abs(this.currentScroll - this.slabStops[i]);
      if (d < 0.045 && d < nearestDist) {
        nearestDist = d;
        nearestSlab = this.vault.slabs[i];
      }
    }

    if (nearestSlab && !this.inspectedSlab && !this.overlayBlocked) {
      this.callbacks.onActiveSlabCallout({
        project: nearestSlab.project,
        tl: this.projectObject(nearestSlab.tlAnchor, w, h),
        tr: this.projectObject(nearestSlab.trAnchor, w, h),
        br: this.projectObject(nearestSlab.brAnchor, w, h),
        center: this.projectObject(nearestSlab.group, w, h),
      });
    } else {
      this.callbacks.onActiveSlabCallout(null);
    }

    const portalStop = this.sectionStops[this.sectionStops.length - 2] ?? 0.8;
    this.portal.group.visible = this.currentScroll > portalStop - 0.12;
    this.particles.group.visible = this.currentScroll > portalStop + 0.06;

    this.portal.update(elapsed, this.camera.position);

    let cursorOnPedestal: THREE.Vector3 | null = null;
    if (this.currentScroll > 0.91 && !this.overlayBlocked) {
      const normal = new THREE.Vector3()
        .subVectors(this.camera.position, this.particles.center)
        .normalize();
      this.particlePlane.setFromNormalAndCoplanarPoint(normal, this.particles.center);
      if (this.raycaster.ray.intersectPlane(this.particlePlane, this.planeIntersect)) {
        cursorOnPedestal = this.planeIntersect;
      }
    }
    this.particles.update(elapsed, delta, cursorOnPedestal);

    this.audio.setMotionModulation(this.scrollVelocity, this.currentScroll);
    this.callbacks.onProgress(this.currentScroll);

    const portalDist = Math.abs(this.camera.position.z - this.portal.center.z);
    const portalFlash = THREE.MathUtils.smoothstep(2.8 - portalDist, 0, 2.8);
    this.post.render(elapsed, delta, this.scrollVelocity, portalFlash);
  };

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('touchstart', this.handleTouchStart);
    this.canvas.removeEventListener('touchmove', this.handleTouchMove);
    this.renderer.dispose();
  }
}
