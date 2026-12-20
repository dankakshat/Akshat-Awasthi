export type QualityTier = 'ultra' | 'high' | 'medium' | 'low';
export type QualityPreference = 'auto' | QualityTier;
export type AAMode = 'msaa4' | 'smaa' | 'none';
export type AOMode = 'full' | 'half' | 'off';
export type MotionBlurMode = 'full' | 'light' | 'off';
export type VolumetricMode = 'raymarch' | 'screen' | 'off';

export interface TierConfig {
  tier: QualityTier;
  dpr: number;
  shadowMapSize: number;
  useCSM: boolean;
  aa: AAMode;
  ao: AOMode;
  dof: boolean;
  motionBlur: MotionBlurMode;
  volumetrics: VolumetricMode;
  sandSimSize: number;
  useHalfFloatParticles: boolean;
  snowCount: number;
  spindriftCount: number;
  terrainSegments: number;
  transmissionResolutionScale: number;
  physicsShards: boolean;
}

export const TIER_ORDER: readonly QualityTier[] = ['low', 'medium', 'high', 'ultra'];

export const TIER_CONFIGS: Record<QualityTier, TierConfig> = {
  ultra: {
    tier: 'ultra',
    dpr: 2.0,
    shadowMapSize: 4096,
    useCSM: true,
    aa: 'msaa4',
    ao: 'full',
    dof: true,
    motionBlur: 'full',
    volumetrics: 'raymarch',
    sandSimSize: 512,
    useHalfFloatParticles: false,
    snowCount: 3600,
    spindriftCount: 1400,
    terrainSegments: 230,
    transmissionResolutionScale: 1.0,
    physicsShards: true,
  },
  high: {
    tier: 'high',
    dpr: 1.5,
    shadowMapSize: 2048,
    useCSM: false,
    aa: 'msaa4',
    ao: 'half',
    dof: true,
    motionBlur: 'light',
    volumetrics: 'screen',
    sandSimSize: 384,
    useHalfFloatParticles: false,
    snowCount: 2400,
    spindriftCount: 800,
    terrainSegments: 160,
    transmissionResolutionScale: 0.75,
    physicsShards: true,
  },
  medium: {
    tier: 'medium',
    dpr: 1.25,
    shadowMapSize: 1536,
    useCSM: false,
    aa: 'smaa',
    ao: 'off',
    dof: false,
    motionBlur: 'off',
    volumetrics: 'off',
    sandSimSize: 256,
    useHalfFloatParticles: false,
    snowCount: 1400,
    spindriftCount: 360,
    terrainSegments: 120,
    transmissionResolutionScale: 0.5,
    physicsShards: false,
  },
  low: {
    tier: 'low',
    dpr: 1.0,
    shadowMapSize: 1024,
    useCSM: false,
    aa: 'none',
    ao: 'off',
    dof: false,
    motionBlur: 'off',
    volumetrics: 'off',
    sandSimSize: 192,
    useHalfFloatParticles: true,
    snowCount: 750,
    spindriftCount: 140,
    terrainSegments: 80,
    transmissionResolutionScale: 0.5,
    physicsShards: false,
  },
};

const STORAGE_KEY = 'akshat_portfolio_quality_v1';

export type QualityChangeListener = (config: TierConfig, preference: QualityPreference) => void;
export type SlowHintListener = () => void;

function parseQualityParam(val: string | null): QualityTier | null {
  if (!val) return null;
  const lower = val.toLowerCase();
  if (lower === 'ultra' || lower === 'high' || lower === 'medium' || lower === 'low') {
    return lower;
  }
  return null;
}

function readStoredPreference(): QualityPreference | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'auto') return 'auto';
    return parseQualityParam(raw);
  } catch {
    return null;
  }
}

function storePreference(pref: QualityPreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    // Ignore storage quota or sandbox errors
  }
}

function detectReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function detectInitialTier(gl: WebGLRenderingContext | WebGL2RenderingContext | null, reducedMotion: boolean): QualityTier {
  const coarsePointer = (() => {
    try {
      return window.matchMedia('(pointer: coarse)').matches;
    } catch {
      return false;
    }
  })();

  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;

  let rendererStr = '';
  if (gl) {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        rendererStr = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '').toLowerCase();
      }
    } catch {
      // Ignore extension errors
    }
  }

  let tier: QualityTier = 'high';

  const isSoftware =
    rendererStr.includes('swiftshader') ||
    rendererStr.includes('llvmpipe') ||
    rendererStr.includes('software');
  const isIntegrated =
    rendererStr.includes('intel') ||
    rendererStr.includes('uhd') ||
    rendererStr.includes('iris') ||
    rendererStr.includes('mali') ||
    rendererStr.includes('adreno') ||
    rendererStr.includes('powervr');
  const isStrongDiscrete =
    rendererStr.includes('rtx') ||
    rendererStr.includes('rx 6') ||
    rendererStr.includes('rx 7') ||
    rendererStr.includes('rx 8') ||
    rendererStr.includes('radeon pro') ||
    rendererStr.includes('apple m1 pro') ||
    rendererStr.includes('apple m1 max') ||
    rendererStr.includes('apple m2') ||
    rendererStr.includes('apple m3') ||
    rendererStr.includes('apple m4') ||
    rendererStr.includes('gtx 1080') ||
    rendererStr.includes('gtx 1660');

  if (isSoftware || coarsePointer || memory <= 3 || cores <= 2) {
    tier = 'low';
  } else if (isIntegrated || memory <= 4 || cores <= 4) {
    tier = 'medium';
  } else if (isStrongDiscrete && cores >= 6 && memory >= 8) {
    tier = 'ultra';
  } else {
    tier = 'high';
  }

  // Respect prefers-reduced-motion: default to Medium or lower
  if (reducedMotion && TIER_ORDER.indexOf(tier) > TIER_ORDER.indexOf('medium')) {
    tier = 'medium';
  }

  return tier;
}

/**
 * Adaptive GPU quality governor.
 * Auto mode runs a 1.5s warm-up benchmark, then tracks a ~90-frame EMA with
 * hysteresis (>18.5 ms for 2s steps down, <12 ms for 8s steps up).
 */
export class QualityManager {
  private preference: QualityPreference = 'auto';
  private currentTier: QualityTier = 'high';
  private urlLocked = false;
  private reducedMotion = false;
  private motionQuery: MediaQueryList | null = null;

  private readonly changeListeners = new Set<QualityChangeListener>();
  private readonly slowHintListeners = new Set<SlowHintListener>();

  // Benchmark & adaptive EMA state
  private warmupElapsed = 0;
  private warmupSamples = 0;
  private warmupSum = 0;
  private warmupDone = false;

  private emaMs = 16.6;
  private aboveSlowSec = 0;
  private belowFastSec = 0;
  private aboveHintSec = 0;
  private cooldownSec = 0;
  private slowHintShown = false;

  constructor(gl: WebGLRenderingContext | WebGL2RenderingContext | null) {
    this.reducedMotion = detectReducedMotion();
    try {
      this.motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.motionQuery.addEventListener('change', this.handleMotionChange);
    } catch {
      this.motionQuery = null;
    }

    const params = new URLSearchParams(window.location.search);
    const urlTier = parseQualityParam(params.get('quality'));

    if (urlTier) {
      this.urlLocked = true;
      this.preference = urlTier;
      this.currentTier = urlTier;
      this.warmupDone = true;
    } else {
      const saved = readStoredPreference();
      if (saved && saved !== 'auto') {
        this.preference = saved;
        this.currentTier = saved;
        this.warmupDone = true;
      } else {
        this.preference = 'auto';
        this.currentTier = detectInitialTier(gl, this.reducedMotion);
      }
    }
  }

  private handleMotionChange = (e: MediaQueryListEvent): void => {
    this.reducedMotion = e.matches;
    if (this.reducedMotion && this.preference === 'auto') {
      if (TIER_ORDER.indexOf(this.currentTier) > TIER_ORDER.indexOf('medium')) {
        this.applyTier('medium');
        return;
      }
    }
    this.emitChange();
  };

  public getTier(): QualityTier {
    return this.currentTier;
  }

  public getPreference(): QualityPreference {
    return this.preference;
  }

  public getConfig(): TierConfig {
    return TIER_CONFIGS[this.currentTier];
  }

  public getEmaFrameMs(): number {
    return this.emaMs;
  }

  public isReducedMotion(): boolean {
    return this.reducedMotion;
  }

  public isUrlLocked(): boolean {
    return this.urlLocked;
  }

  public setPreference(pref: QualityPreference): void {
    this.urlLocked = false;
    this.preference = pref;
    storePreference(pref);

    this.aboveSlowSec = 0;
    this.belowFastSec = 0;
    this.aboveHintSec = 0;
    this.cooldownSec = 2.0;

    if (pref === 'auto') {
      this.warmupDone = false;
      this.warmupElapsed = 0;
      this.warmupSamples = 0;
      this.warmupSum = 0;
      this.emitChange();
    } else {
      this.warmupDone = true;
      if (this.currentTier !== pref) {
        this.currentTier = pref;
      }
      this.emitChange();
    }
  }

  public on(event: 'change', listener: QualityChangeListener): () => void;
  public on(event: 'slowHint', listener: SlowHintListener): () => void;
  public on(
    event: 'change' | 'slowHint',
    listener: QualityChangeListener | SlowHintListener
  ): () => void {
    if (event === 'change') {
      const fn = listener as QualityChangeListener;
      this.changeListeners.add(fn);
      return () => {
        this.changeListeners.delete(fn);
      };
    }
    const fn = listener as SlowHintListener;
    this.slowHintListeners.add(fn);
    return () => {
      this.slowHintListeners.delete(fn);
    };
  }

  /**
   * Call once per rendered frame with clamped delta in ms (excluding hidden tabs).
   */
  public recordFrame(frameMs: number): void {
    if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 500) return;

    const dtSec = frameMs * 0.001;
    // Exponential moving average over ~90 frames
    const alpha = 2 / (90 + 1);
    this.emaMs += (frameMs - this.emaMs) * alpha;

    // Slow hint check (at most once per session, >28ms for 4s while Auto or Ultra/High)
    const eligibleForHint =
      !this.slowHintShown &&
      (this.preference === 'auto' || this.currentTier === 'ultra' || this.currentTier === 'high');
    if (eligibleForHint && this.currentTier !== 'low') {
      if (this.emaMs > 28) {
        this.aboveHintSec += dtSec;
        if (this.aboveHintSec >= 4.0) {
          this.slowHintShown = true;
          this.slowHintListeners.forEach((fn) => fn());
        }
      } else {
        this.aboveHintSec = Math.max(0, this.aboveHintSec - dtSec * 0.5);
      }
    }

    if (this.preference !== 'auto' || this.urlLocked) return;

    if (this.cooldownSec > 0) {
      this.cooldownSec -= dtSec;
      return;
    }

    // 1.5s warm-up benchmark after boot
    if (!this.warmupDone) {
      this.warmupElapsed += dtSec;
      if (this.warmupElapsed > 0.25) {
        this.warmupSamples++;
        this.warmupSum += frameMs;
      }
      if (this.warmupElapsed >= 1.5 && this.warmupSamples >= 10) {
        this.warmupDone = true;
        const avg = this.warmupSum / this.warmupSamples;
        this.emaMs = avg;
        const idx = TIER_ORDER.indexOf(this.currentTier);
        if (avg > 28 && idx > 0) {
          this.applyTier(TIER_ORDER[Math.max(0, idx - 1)]);
          this.cooldownSec = 3.0;
        } else if (avg > 20 && idx > 1) {
          this.applyTier(TIER_ORDER[idx - 1]);
          this.cooldownSec = 3.0;
        }
      }
      return;
    }

    const idx = TIER_ORDER.indexOf(this.currentTier);

    if (this.emaMs > 18.5) {
      this.aboveSlowSec += dtSec;
      this.belowFastSec = 0;
      if (this.aboveSlowSec >= 2.0 && idx > 0) {
        this.aboveSlowSec = 0;
        this.cooldownSec = 4.0;
        this.applyTier(TIER_ORDER[idx - 1]);
      }
    } else if (this.emaMs < 12.0) {
      this.belowFastSec += dtSec;
      this.aboveSlowSec = 0;
      const maxAutoIdx = this.reducedMotion ? TIER_ORDER.indexOf('medium') : TIER_ORDER.length - 1;
      if (this.belowFastSec >= 8.0 && idx < maxAutoIdx) {
        this.belowFastSec = 0;
        this.cooldownSec = 6.0;
        this.applyTier(TIER_ORDER[idx + 1]);
      }
    } else {
      this.aboveSlowSec = Math.max(0, this.aboveSlowSec - dtSec * 0.5);
      this.belowFastSec = Math.max(0, this.belowFastSec - dtSec * 0.25);
    }
  }

  private applyTier(tier: QualityTier): void {
    if (this.currentTier === tier) return;
    this.currentTier = tier;
    this.emitChange();
  }

  private emitChange(): void {
    const cfg = TIER_CONFIGS[this.currentTier];
    this.changeListeners.forEach((fn) => fn(cfg, this.preference));
  }

  public dispose(): void {
    if (this.motionQuery) {
      this.motionQuery.removeEventListener('change', this.handleMotionChange);
    }
    this.changeListeners.clear();
    this.slowHintListeners.clear();
  }
}
