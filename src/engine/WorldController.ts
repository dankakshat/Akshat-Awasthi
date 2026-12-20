import * as THREE from 'three';
import { PortfolioConfig, ProjectItem, SculptureMode } from '../data/portfolio';
import { AtmosphereSystem } from '../world/AtmosphereSystem';
import { CrystalVault, IceSlabInstance } from '../world/CrystalVault';
import { IceShardPhysics } from '../world/IceShardPhysics';
import { IglooHero, TelemetryPoint } from '../world/IglooHero';
import { ParticleMatrix } from '../world/ParticleMatrix';
import { PortalGate } from '../world/PortalGate';
import { TerrainSystem } from '../world/TerrainSystem';
import { LoadedAssets, loadAllAssets } from './AssetLibrary';
import { AudioEngine } from './AudioEngine';
import { PostProcessPipeline } from './PostProcessPipeline';
import { QualityManager, QualityPreference, TierConfig } from './QualityManager';
import { handheldNoise, smoothstep, Spring1D, Spring3D } from '../utils/math';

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
  onQualityChange: (config: TierConfig, preference: QualityPreference) => void;
  onSlowHint: () => void;
  onWebGLFailed: () => void;
  onReady: () => void;
}

interface DebugPanelHandle {
  update: (frameMs: number) => void;
  dispose: () => void;
}

/**
 * Master real-time cinematic WebGL orchestrator.
 * - Adaptive QualityManager (live tier switching without reload)
 * - Critically damped spring camera rig + 1/f handheld drift + rack focus + breathing
 * - Sun/HDRI-matched atmosphere, exponential height fog, N8AO, AgX, grain/dither after tone map
 * - Zero allocations in animate() + 30 Hz throttled raycasting
 */
export class WorldController {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  public readonly quality: QualityManager;

  private assets: LoadedAssets | null = null;
  private atmosphere!: AtmosphereSystem;
  private terrain!: TerrainSystem;
  private igloo!: IglooHero;
  private vault!: CrystalVault;
  private portal!: PortalGate;
  private particles!: ParticleMatrix;
  private shards!: IceShardPhysics;
  private post!: PostProcessPipeline;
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

  // Scroll & Spring-damped Camera Rig (Phase B1 & B3)
  private targetScroll = 0;
  private currentScroll = 0;
  private scrollVelocity = 0;
  private readonly scrollSpring = new Spring1D(0);
  private readonly camPosSpring = new Spring3D(0.25, 4, 10.6);
  private readonly lookSpring = new Spring3D(0.4, 2.5, 0.3);
  private readonly focusSpring = new Spring1D(10.5);
  private readonly inspectSpring = new Spring1D(0);

  private baseFov = 45;
  private viewportW = window.innerWidth;
  private viewportH = window.innerHeight;
  private overlayBlocked = false;
  private inspectedSlab: IceSlabInstance | null = null;
  private hoveredSlab: IceSlabInstance | null = null;
  private lastHoveredBrick = -1;
  private lastInteractive = false;

  // 30 Hz raycast throttling (Phase A6)
  private raycastAccum = 0;
  private lastBrickIdx = -1;

  private touchStartY = 0;
  private readonly pointerDownPos = new THREE.Vector2();

  private readonly clock = new THREE.Clock();
  private rafId = 0;
  private isInitialized = false;
  private isDisposed = false;
  private lastFrameTs = performance.now();

  // Pre-allocated scratch vectors (zero allocations in animate()!)
  private readonly tmpCamTarget = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly tmpInspectCam = new THREE.Vector3();
  private readonly tmpInspectLook = new THREE.Vector3();
  private readonly tmpPlaneNormal = new THREE.Vector3();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpCamDir = new THREE.Vector3();
  private readonly tmpPrevCamPos = new THREE.Vector3();
  private readonly sunScreenUv = new THREE.Vector2(0.5, 0.8);
  private readonly doorScreenUv = new THREE.Vector2(0.55, 0.45);
  private readonly portalScreenUv = new THREE.Vector2(0.5, 0.5);
  private readonly calloutObj: ProjectedCallout = {
    project: null as unknown as ProjectItem,
    tl: { x: 0, y: 0 },
    tr: { x: 0, y: 0 },
    br: { x: 0, y: 0 },
    center: { x: 0, y: 0 },
  };
  private unsubQuality: (() => void) | null = null;
  private unsubSlow: (() => void) | null = null;
  private debugHandle: DebugPanelHandle | null = null;
  private debugLogAccum = 0;
  private readonly isDebugMode: boolean;

  constructor(
    canvas: HTMLCanvasElement,
    config: PortfolioConfig,
    audio: AudioEngine,
    callbacks: WorldCallbacks
  ) {
    this.canvas = canvas;
    this.audio = audio;
    this.callbacks = callbacks;
    this.isDebugMode = new URLSearchParams(window.location.search).has('debug');

    this.viewportW = window.innerWidth;
    this.viewportH = window.innerHeight;

    let rendererInstance: THREE.WebGLRenderer;
    try {
      rendererInstance = new THREE.WebGLRenderer({
        canvas,
        antialias: false, // handled cleanly by HalfFloat MSAA4 / SMAA inside EffectComposer
        powerPreference: 'high-performance',
        stencil: false,
      });
    } catch {
      this.renderer = null as unknown as THREE.WebGLRenderer;
      this.quality = new QualityManager(null);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(45, this.viewportW / this.viewportH, 0.1, 480);
      this.callbacks.onWebGLFailed();
      return;
    }
    this.renderer = rendererInstance;

    const gl = this.renderer.getContext();
    this.quality = new QualityManager(gl);
    const tierCfg = this.quality.getConfig();

    this.renderer.setSize(this.viewportW, this.viewportH);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tierCfg.dpr));
    // Tone mapping & sRGB output happen in PostProcessPipeline (AgX -> Grain -> Dither -> Output)
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.info.autoReset = !this.isDebugMode;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      this.computeResponsiveFov(this.viewportW, this.viewportH),
      this.viewportW / this.viewportH,
      0.1,
      480
    );
    this.baseFov = this.camera.fov;

    this.unsubQuality = this.quality.on('change', (cfg, pref) => {
      this.applyQualityLive(cfg);
      this.callbacks.onQualityChange(cfg, pref);
    });
    this.unsubSlow = this.quality.on('slowHint', () => {
      this.callbacks.onSlowHint();
    });

    this.bindEvents();
    void this.boot(config);
  }

  /**
   * Adapts vertical FOV gently for portrait phones and short laptops so
   * the Igloo summit and Act III halo ring never clip on edges.
   */
  private computeResponsiveFov(w: number, h: number): number {
    const aspect = w / Math.max(h, 1);
    if (aspect < 0.72) return 64; // portrait phone
    if (aspect < 1.0) return 56;
    if (aspect < 1.25) return 50; // narrow / short desktop pane (e.g. 862x740)
    return 45;
  }

  private async boot(config: PortfolioConfig): Promise<void> {
    try {
      const assets = await loadAllAssets(this.renderer, this.callbacks.onLoadProgress);
      if (this.isDisposed) {
        assets.dispose();
        return;
      }
      this.assets = assets;
      const tierCfg = this.quality.getConfig();

      this.scene.environment = assets.envMap;
      this.scene.environmentIntensity = 0.95;

      const featured = config.projects.filter((p) => p.featured);

      this.callbacks.onLoadProgress(0.95, 'BUILDING ALPINE ATMOSPHERE');
      this.atmosphere = new AtmosphereSystem(this.scene, assets, tierCfg);
      this.terrain = new TerrainSystem(this.scene, assets, this.atmosphere.shared, tierCfg);
      this.igloo = new IglooHero(this.scene, assets, this.atmosphere.shared);
      this.igloo.setReducedMotion(this.quality.isReducedMotion());
      this.vault = new CrystalVault(this.scene, featured, assets, this.atmosphere.shared);
      this.portal = new PortalGate(this.scene, assets, this.atmosphere.shared);
      this.particles = new ParticleMatrix(
        this.scene,
        this.renderer,
        assets,
        this.atmosphere.shared,
        tierCfg
      );
      this.shards = new IceShardPhysics(this.scene);
      this.shards.setEnabled(tierCfg.physicsShards);

      this.post = new PostProcessPipeline(
        this.renderer,
        this.scene,
        this.camera,
        this.viewportW,
        this.viewportH,
        assets.blueNoiseTex,
        assets.lensDirtTex,
        tierCfg
      );
      this.post.applyQuality(tierCfg, this.quality.isReducedMotion());

      const iglooY = this.igloo.center.y;
      const pZ = this.portal.center.z;
      const cZ = this.particles.center.z;
      const chamberY = this.portal.center.y;

      const camPoints = [
        new THREE.Vector3(0.25, iglooY + 2.55, 11.4), // 0: Summit Igloo (slightly wider hero framing)
        new THREE.Vector3(0.0, 9.8, 2.2), // 1: Sky Tilt
        ...this.vault.slabs.map((s) => s.cameraPosition),
        new THREE.Vector3(0.0, chamberY, pZ + 13.4), // Portal Approach
        new THREE.Vector3(0.0, chamberY, pZ - 4.5), // Portal Exit
        new THREE.Vector3(0.0, chamberY + 0.35, cZ + 11.8), // Pedestal Chamber (frames overhead halo cleanly)
      ];

      const lookPoints = [
        new THREE.Vector3(0.35, iglooY + 1.4, 0.2),
        new THREE.Vector3(0.0, 17.5, -14.0),
        ...this.vault.slabs.map((s) => s.lookTarget),
        new THREE.Vector3(0.0, chamberY, cZ),
        new THREE.Vector3(0.0, chamberY, cZ),
        new THREE.Vector3(0.0, chamberY - 0.15, cZ),
      ];

      const segments = camPoints.length - 1;
      this.slabStops = this.vault.slabs.map((_, i) => (i + 2) / segments);
      const portalStop = (this.vault.slabs.length + 2) / segments;
      this.sectionStops = [0, ...this.slabStops, portalStop, 1.0];

      this.cameraCurve = new THREE.CatmullRomCurve3(camPoints, false, 'catmullrom', 0.4);
      this.lookCurve = new THREE.CatmullRomCurve3(lookPoints, false, 'catmullrom', 0.4);

      this.camera.position.copy(camPoints[0]);
      this.camPosSpring.reset(camPoints[0].x, camPoints[0].y, camPoints[0].z);
      this.lookSpring.reset(lookPoints[0].x, lookPoints[0].y, lookPoints[0].z);
      this.tmpPrevCamPos.copy(camPoints[0]);
      this.camera.lookAt(lookPoints[0]);

      // Optional URL ?p=0..1 jump for reproducible screenshot captures
      const pParam = new URLSearchParams(window.location.search).get('p');
      if (pParam !== null) {
        const val = THREE.MathUtils.clamp(parseFloat(pParam) || 0, 0, 1);
        this.targetScroll = val;
        this.currentScroll = val;
        this.scrollSpring.reset(val);
        this.cameraCurve.getPoint(val, this.tmpCamTarget);
        this.lookCurve.getPoint(val, this.tmpLookTarget);
        this.camPosSpring.reset(this.tmpCamTarget.x, this.tmpCamTarget.y, this.tmpCamTarget.z);
        this.lookSpring.reset(this.tmpLookTarget.x, this.tmpLookTarget.y, this.tmpLookTarget.z);
        this.camera.position.copy(this.tmpCamTarget);
        this.camera.lookAt(this.tmpLookTarget);
      }

      // Async GPU shader precompilation (Phase F3) so first scroll never stutters
      this.callbacks.onLoadProgress(0.98, 'PRECOMPILING GPU SHADERS');
      if (typeof this.renderer.compileAsync === 'function') {
        try {
          await this.renderer.compileAsync(this.scene, this.camera);
        } catch {
          this.renderer.compile(this.scene, this.camera);
        }
      } else {
        this.renderer.compile(this.scene, this.camera);
      }

      if (this.isDebugMode) {
        void this.initDebugPanel();
        this.exposeDebugHook();
      }

      this.isInitialized = true;
      this.callbacks.onQualityChange(tierCfg, this.quality.getPreference());
      this.callbacks.onLoadProgress(1, 'ENTERING_SANCTUARY');
      this.lastFrameTs = performance.now();
      this.callbacks.onReady();
      this.animate();
    } catch (err) {
      console.error('Failed to boot 3D world:', err);
      this.callbacks.onWebGLFailed();
    }
  }

  private async initDebugPanel(): Promise<void> {
    try {
      const { default: Stats } = await import('stats-gl');
      const stats = new Stats({ trackGPU: false, trackHz: false });
      await stats.init(this.renderer);
      stats.dom.style.position = 'fixed';
      stats.dom.style.top = '12px';
      stats.dom.style.left = '50%';
      stats.dom.style.transform = 'translateX(-50%)';
      stats.dom.style.zIndex = '999';
      document.body.appendChild(stats.dom);

      const infoEl = document.createElement('div');
      infoEl.id = 'debug-hud-info';
      infoEl.style.cssText =
        'position:fixed;top:64px;left:50%;transform:translateX(-50%);z-index:999;' +
        'font:10px/1.4 "JetBrains Mono",monospace;color:#e6eef8;background:rgba(12,16,22,0.78);' +
        'padding:4px 10px;border:1px solid rgba(255,255,255,0.22);pointer-events:none;white-space:nowrap;';
      document.body.appendChild(infoEl);

      this.debugHandle = {
        update: (frameMs: number) => {
          stats.update();
          this.debugLogAccum += frameMs;
          if (this.debugLogAccum >= 1000) {
            this.debugLogAccum = 0;
            const info = this.renderer.info;
            const ev = this.post.getCurrentExposureEV().toFixed(2);
            const ema = this.quality.getEmaFrameMs().toFixed(1);
            const tier = this.quality.getTier();
            const msg = `${tier.toUpperCase()} | ${ema}ms | DC:${info.render.calls} | Tri:${Math.round(info.render.triangles / 1000)}k | Tex:${info.memory.textures} | Geo:${info.memory.geometries} | EV:${ev} | u:${this.currentScroll.toFixed(2)}`;
            infoEl.textContent = msg;
            console.info(`[DEBUG] ${msg}`);
          }
        },
        dispose: () => {
          stats.dom.remove();
          infoEl.remove();
        },
      };
    } catch {
      // Optional debug overlay
    }
  }

  private exposeDebugHook(): void {
    const win = window as unknown as Record<string, unknown>;
    win.__portfolioDebug = {
      setProgress: (p: number) => {
        const val = THREE.MathUtils.clamp(p, 0, 1);
        this.targetScroll = val;
        this.currentScroll = val;
        this.scrollSpring.reset(val);
        this.cameraCurve.getPoint(val, this.tmpCamTarget);
        this.lookCurve.getPoint(val, this.tmpLookTarget);
        this.camPosSpring.reset(this.tmpCamTarget.x, this.tmpCamTarget.y, this.tmpCamTarget.z);
        this.lookSpring.reset(this.tmpLookTarget.x, this.tmpLookTarget.y, this.tmpLookTarget.z);
      },
      getStats: () => ({
        tier: this.quality.getTier(),
        preference: this.quality.getPreference(),
        emaMs: this.quality.getEmaFrameMs(),
        calls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        textures: this.renderer.info.memory.textures,
        geometries: this.renderer.info.memory.geometries,
        exposureEV: this.post.getCurrentExposureEV(),
        scroll: this.currentScroll,
        sectionStops: this.sectionStops,
      }),
      setTier: (pref: QualityPreference) => this.quality.setPreference(pref),
    };
  }

  private applyQualityLive(cfg: TierConfig): void {
    if (!this.isInitialized) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.dpr));
    this.renderer.setSize(this.viewportW, this.viewportH);
    this.atmosphere.applyQuality(cfg);
    this.terrain.applyQuality(cfg);
    this.particles.applyQuality(cfg);
    this.shards.setEnabled(cfg.physicsShards);
    this.igloo.setReducedMotion(this.quality.isReducedMotion());
    this.post.setSize(this.viewportW, this.viewportH);
    this.post.applyQuality(cfg, this.quality.isReducedMotion());
  }

  public setQualityPreference(pref: QualityPreference): void {
    this.quality.setPreference(pref);
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    cancelAnimationFrame(this.rafId);
    this.callbacks.onWebGLFailed();
  };

  private handleResize = (): void => {
    this.viewportW = window.innerWidth;
    this.viewportH = window.innerHeight;
    this.baseFov = this.computeResponsiveFov(this.viewportW, this.viewportH);
    this.camera.fov = this.baseFov;
    this.camera.aspect = this.viewportW / Math.max(this.viewportH, 1);
    this.camera.updateProjectionMatrix();

    const cfg = this.quality.getConfig();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.dpr));
    this.renderer.setSize(this.viewportW, this.viewportH);
    if (this.post) {
      this.post.setSize(this.viewportW, this.viewportH);
    }
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.isInitialized || this.inspectedSlab || this.overlayBlocked) return;
    e.preventDefault();
    const delta = THREE.MathUtils.clamp(e.deltaY * 0.00034, -0.055, 0.055);
    this.targetScroll = THREE.MathUtils.clamp(this.targetScroll + delta, 0, 1);
  };

  private handleTouchStart = (e: TouchEvent): void => {
    if (e.touches.length === 1) {
      this.touchStartY = e.touches[0].clientY;
    }
  };

  private handleTouchMove = (e: TouchEvent): void => {
    if (!this.isInitialized || this.inspectedSlab || this.overlayBlocked || e.touches.length !== 1) {
      return;
    }
    e.preventDefault();
    const dy = this.touchStartY - e.touches[0].clientY;
    this.touchStartY = e.touches[0].clientY;
    const delta = THREE.MathUtils.clamp(dy * 0.0011, -0.055, 0.055);
    this.targetScroll = THREE.MathUtils.clamp(this.targetScroll + delta, 0, 1);
  };

  private handlePointerMove = (e: PointerEvent): void => {
    this.pointerNdc.x = (e.clientX / Math.max(this.viewportW, 1)) * 2 - 1;
    this.pointerNdc.y = -(e.clientY / Math.max(this.viewportH, 1)) * 2 + 1;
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
    for (let i = 0; i < this.sectionStops.length; i++) {
      const d = Math.abs(this.targetScroll - this.sectionStops[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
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
    // Trigger optional Rapier3D shard burst (ultra/high only; zero delay!)
    this.shards.spawnBurst(this.inspectedSlab.group.position, 18);
    this.inspectedSlab = null;
    this.post.triggerDive(0.6);
    this.audio.playDive(false);
  }

  public setPedestalSculpture(mode: SculptureMode): void {
    if (!this.isInitialized) return;
    this.particles.setSculpture(mode);
    this.audio.playChime(587.33, 0.06, 0);
  }

  private projectPointToScreen(
    worldPos: THREE.Vector3,
    out: THREE.Vector2
  ): number {
    this.tmpProj.copy(worldPos).project(this.camera);
    out.set(this.tmpProj.x * 0.5 + 0.5, this.tmpProj.y * 0.5 + 0.5);
    if (this.tmpProj.z > 1.0 || this.tmpProj.z < -1.0) return 0;
    const dx = Math.abs(this.tmpProj.x);
    const dy = Math.abs(this.tmpProj.y);
    return Math.max(0, 1 - smoothstep(0.65, 1.45, Math.max(dx, dy)));
  }

  private projectObjectToPx(obj: THREE.Object3D, out: { x: number; y: number }): void {
    obj.getWorldPosition(this.tmpVec);
    this.tmpVec.project(this.camera);
    out.x = (this.tmpVec.x * 0.5 + 0.5) * this.viewportW;
    out.y = (-this.tmpVec.y * 0.5 + 0.5) * this.viewportH;
  }

  private animate = (): void => {
    if (this.isDisposed) return;
    this.rafId = requestAnimationFrame(this.animate);
    if (!this.isInitialized) return;

    const now = performance.now();
    const rawFrameMs = now - this.lastFrameTs;
    this.lastFrameTs = now;
    const delta = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.elapsedTime;
    const reduced = this.quality.isReducedMotion();

    // Report frame time to adaptive governor (ignore hidden-tab spikes)
    if (!document.hidden && rawFrameMs > 0 && rawFrameMs < 250) {
      this.quality.recordFrame(rawFrameMs);
    }

    const w = this.viewportW;
    const h = this.viewportH;

    // 1. Critically damped spring drives scroll parameter u (Phase B1)
    const prevScroll = this.currentScroll;
    this.currentScroll = this.scrollSpring.step(this.targetScroll, 5.0, 1.0, delta);
    this.scrollVelocity = (this.currentScroll - prevScroll) / Math.max(delta, 0.001);

    // Frame-rate independent pointer smoothing (Phase A4)
    const ptrAlpha = 1 - Math.exp(-5.5 * delta);
    this.smoothPointer.x += (this.pointerNdc.x - this.smoothPointer.x) * ptrAlpha;
    this.smoothPointer.y += (this.pointerNdc.y - this.smoothPointer.y) * ptrAlpha;

    const u = THREE.MathUtils.clamp(this.currentScroll, 0, 1);
    this.cameraCurve.getPoint(u, this.tmpCamTarget);
    this.lookCurve.getPoint(u, this.tmpLookTarget);

    const parallaxScale = this.inspectedSlab ? 0.14 : 0.62;
    this.tmpCamTarget.x += this.smoothPointer.x * parallaxScale;
    this.tmpCamTarget.y += this.smoothPointer.y * parallaxScale * 0.42;

    // Slab dive uses subtle under-damped overshoot (zeta = 0.82)
    const targetInspect = this.inspectedSlab ? 1 : 0;
    const inspectBlend = this.inspectSpring.step(targetInspect, 5.4, 0.82, delta);

    if (this.inspectedSlab && inspectBlend > 0.001) {
      const p = this.inspectedSlab.group.position;
      this.tmpInspectCam.set(p.x, p.y, p.z + 4.55);
      this.tmpInspectLook.set(p.x, p.y, p.z);
      this.tmpCamTarget.lerp(this.tmpInspectCam, THREE.MathUtils.clamp(inspectBlend, 0, 1));
      this.tmpLookTarget.lerp(this.tmpInspectLook, THREE.MathUtils.clamp(inspectBlend, 0, 1));
    }

    // Second spring lag on camera position so momentum shifts feel heavy & filmed
    this.camPosSpring.step(
      this.tmpCamTarget.x,
      this.tmpCamTarget.y,
      this.tmpCamTarget.z,
      9.0,
      0.92,
      delta
    );
    this.lookSpring.step(
      this.tmpLookTarget.x,
      this.tmpLookTarget.y,
      this.tmpLookTarget.z,
      10.5,
      0.96,
      delta
    );

    this.camera.position.set(this.camPosSpring.x, this.camPosSpring.y, this.camPosSpring.z);
    this.tmpVec.set(this.lookSpring.x, this.lookSpring.y, this.lookSpring.z);

    // 2. Band-limited 1/f handheld camera micro-motion (Phase B2)
    const shakeScale = reduced
      ? 0
      : (this.inspectedSlab ? 0.2 : 1.0) * (1.0 + Math.min(Math.abs(this.scrollVelocity) * 1.4, 0.8));
    if (shakeScale > 0) {
      const hPosX = handheldNoise(elapsed, 11) * 0.005 * shakeScale;
      const hPosY = handheldNoise(elapsed, 29) * 0.004 * shakeScale;
      const hPosZ = handheldNoise(elapsed, 53) * 0.003 * shakeScale;
      this.camera.position.x += hPosX;
      this.camera.position.y += hPosY;
      this.camera.position.z += hPosZ;
    }

    this.camera.lookAt(this.tmpVec);
    if (shakeScale > 0) {
      this.camera.rotation.z += handheldNoise(elapsed, 71) * 0.0014 * shakeScale;
      this.camera.rotation.x += handheldNoise(elapsed, 97) * 0.0012 * shakeScale;
    }

    // 3. Rack focus spring & subtle 0.15% focus breathing on FOV (Phase B3)
    const rawFocusDist = Math.max(1.2, this.camera.position.distanceTo(this.tmpVec));
    const focusDist = this.focusSpring.step(rawFocusDist, 9.0, 1.0, delta);
    const breathingFov = this.baseFov * (1.0 + (1.0 - smoothstep(3.5, 16.0, focusDist)) * 0.0015);
    if (Math.abs(this.camera.fov - breathingFov) > 0.005) {
      this.camera.fov = breathingFov;
      this.camera.updateProjectionMatrix();
    }

    const camSpeed =
      this.camera.position.distanceTo(this.tmpPrevCamPos) / Math.max(delta, 0.001);
    this.tmpPrevCamPos.copy(this.camera.position);

    // 4. Atmosphere, Terrain & Shared Wind Envelope
    this.atmosphere.update(this.scene, this.camera.position, elapsed, delta, this.currentScroll);
    const windGust = this.atmosphere.getWindGust();
    this.terrain.update(this.currentScroll);

    // 5. 30 Hz throttled hover raycasting (Phase A6)
    this.raycastAccum += delta;
    let brickIdx = this.lastBrickIdx;
    let activeHover: IceSlabInstance | null = this.hoveredSlab;

    if (this.raycastAccum >= 0.033) {
      this.raycastAccum = 0;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);

      brickIdx = -1;
      if (this.currentScroll < 0.08 && !this.overlayBlocked) {
        const brickHits = this.raycaster.intersectObjects(this.igloo.hitMeshes, false);
        if (brickHits.length > 0) {
          brickIdx = brickHits[0].object.userData.brickIndex as number;
        }
      }
      this.lastBrickIdx = brickIdx;

      const firstSlab = (this.slabStops[0] ?? 0.2) - 0.07;
      const lastSlab = (this.slabStops[this.slabStops.length - 1] ?? 0.7) + 0.07;
      activeHover = null;
      if (
        this.currentScroll >= firstSlab &&
        this.currentScroll <= lastSlab &&
        !this.inspectedSlab &&
        !this.overlayBlocked &&
        this.vault.visibleHitMeshes.length > 0
      ) {
        const slabHits = this.raycaster.intersectObjects(this.vault.visibleHitMeshes, false);
        if (slabHits.length > 0) {
          activeHover = this.vault.slabs[slabHits[0].object.userData.slabIndex as number];
        }
      }
    }

    if (brickIdx !== this.lastHoveredBrick) {
      this.lastHoveredBrick = brickIdx;
      this.igloo.setHoveredBrick(brickIdx);
      if (brickIdx >= 0) {
        this.audio.playChime(660 + (brickIdx % 7) * 45, 0.035, this.pointerNdc.x);
      }
    }

    if (activeHover !== this.hoveredSlab) {
      if (this.hoveredSlab) this.hoveredSlab.isHovered = false;
      this.hoveredSlab = activeHover;
      if (this.hoveredSlab) {
        this.hoveredSlab.isHovered = true;
        this.audio.playChime(880, 0.045, this.pointerNdc.x);
        this.audio.playIceCreak(this.pointerNdc.x);
      }
    }

    // Fixed stuck cursor bug: always notify on transitions for BOTH brick & slab hover!
    const isInteractive = Boolean(this.hoveredSlab) || brickIdx >= 0;
    if (isInteractive !== this.lastInteractive) {
      this.lastInteractive = isInteractive;
      this.callbacks.onHoverInteractive(isInteractive);
    }

    const telemetry = this.igloo.update(
      elapsed,
      delta,
      this.camera,
      w,
      h,
      this.atmosphere.shared.uWindDir.value,
      windGust
    );
    this.callbacks.onIglooTelemetry(
      this.currentScroll < 0.06 && !this.overlayBlocked ? telemetry : []
    );

    this.vault.update(
      elapsed,
      delta,
      this.smoothPointer.x,
      this.smoothPointer.y,
      this.currentScroll,
      this.slabStops,
      windGust,
      this.atmosphere.sunDir
    );
    this.shards.update(delta);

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
      this.calloutObj.project = nearestSlab.project;
      this.projectObjectToPx(nearestSlab.tlAnchor, this.calloutObj.tl);
      this.projectObjectToPx(nearestSlab.trAnchor, this.calloutObj.tr);
      this.projectObjectToPx(nearestSlab.brAnchor, this.calloutObj.br);
      this.projectObjectToPx(nearestSlab.group, this.calloutObj.center);
      this.callbacks.onActiveSlabCallout(this.calloutObj);
    } else {
      this.callbacks.onActiveSlabCallout(null);
    }

    const portalStop = this.sectionStops[this.sectionStops.length - 2] ?? 0.8;
    this.portal.group.visible = this.currentScroll > portalStop - 0.14;
    this.particles.group.visible = this.currentScroll > portalStop + 0.05;

    this.portal.update(elapsed, delta, this.camera.position, reduced);

    let cursorOnPedestal: THREE.Vector3 | null = null;
    if (this.currentScroll > portalStop + 0.09 && !this.overlayBlocked) {
      this.tmpPlaneNormal.subVectors(this.camera.position, this.particles.center).normalize();
      this.particlePlane.setFromNormalAndCoplanarPoint(this.tmpPlaneNormal, this.particles.center);
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      if (this.raycaster.ray.intersectPlane(this.particlePlane, this.planeIntersect)) {
        cursorOnPedestal = this.planeIntersect;
      }
    }
    this.particles.update(elapsed, delta, cursorOnPedestal, windGust, focusDist);

    this.audio.setMotionModulation(this.scrollVelocity, this.currentScroll, windGust);
    this.callbacks.onProgress(this.currentScroll);

    // 6. Compute screen-space anchors for volumetric shafts & lens glare
    this.camera.getWorldDirection(this.tmpCamDir);
    const sunDot = this.tmpCamDir.dot(this.atmosphere.sunDir);
    const sunVis = sunDot > 0.1 ? this.projectPointToScreen(this.atmosphere.sunWorldFar, this.sunScreenUv) * smoothstep(0.1, 0.55, sunDot) : 0;
    const doorVis =
      this.currentScroll < 0.12 ? this.projectPointToScreen(this.igloo.doorWorldPos, this.doorScreenUv) : 0;
    const portalVis =
      this.portal.group.visible
        ? this.projectPointToScreen(this.portal.center, this.portalScreenUv) *
          smoothstep(38, 12, Math.abs(this.camera.position.z - this.portal.center.z))
        : 0;

    const portalDist = Math.abs(this.camera.position.z - this.portal.center.z);
    const portalFlash = smoothstep(2.6 - portalDist, 0, 2.6) * (this.portal.group.visible ? 1 : 0);

    const chamberMix = this.atmosphere.shared.uChamberMix.value;
    // Keep sunlit snow crisp and bright (~0 EV) and dark chamber deeply moody
    const sceneBrightnessHint = THREE.MathUtils.lerp(0.46, 0.28, chamberMix);

    if (this.isDebugMode) {
      this.renderer.info.reset();
    }

    this.post.render({
      elapsed,
      delta,
      scrollVelocity: this.scrollVelocity,
      portalFlash,
      sunScreenPos: this.sunScreenUv,
      sunVisibility: sunVis,
      portalScreenPos: this.portalScreenUv,
      portalVisibility: portalVis,
      doorScreenPos: this.doorScreenUv,
      doorVisibility: doorVis,
      focusDistance: focusDist,
      fStop: this.inspectedSlab ? 4.0 : 2.8,
      cameraSpeed: camSpeed,
      chamberMix,
      sunColor: this.atmosphere.shared.uSunColor.value,
      skyScatterColor: this.atmosphere.shared.uSkyScatterColor.value,
      reducedMotion: reduced,
      sceneBrightnessHint,
      exposureBiasEV: THREE.MathUtils.lerp(0.04, 0.06, chamberMix),
    });

    if (this.debugHandle) {
      this.debugHandle.update(rawFrameMs);
    }
  };

  public dispose(): void {
    this.isDisposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('touchstart', this.handleTouchStart);
    this.canvas.removeEventListener('touchmove', this.handleTouchMove);
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);

    if (this.unsubQuality) this.unsubQuality();
    if (this.unsubSlow) this.unsubSlow();
    this.quality.dispose();
    if (this.debugHandle) this.debugHandle.dispose();
    if (this.atmosphere) this.atmosphere.dispose();
    if (this.terrain) this.terrain.dispose();
    if (this.igloo) this.igloo.dispose();
    if (this.vault) this.vault.dispose();
    if (this.portal) this.portal.dispose();
    if (this.particles) this.particles.dispose();
    if (this.shards) this.shards.dispose();
    if (this.post) this.post.dispose();
    if (this.assets) this.assets.dispose();
    this.renderer.dispose();
  }
}
