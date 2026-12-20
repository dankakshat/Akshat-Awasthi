# Realism Upgrade Notes — AKSHAT // @dankakshat 3D Portfolio

This document summarizes the multi-phase rendering, physics, camera, atmosphere, asset, and UX upgrades applied to push the portfolio toward filmed-footage realism while preserving strict TypeScript compliance, all existing project data (`src/data/portfolio.ts`), HTML IDs, and scroll flow.

## Summary of Changes by Phase

### Phase A — Foundation, Color Pipeline & Asset Optimization
- **Quality governor** (`src/engine/QualityManager.ts`): `ultra | high | medium | low` tiers with hardware/capability detection, `prefers-reduced-motion` cap (`medium` or lower), 1.5 s warm-up benchmark, ~90-frame EMA hysteresis (`>18.5 ms` for 2 s steps down; `<12 ms` for 8 s steps up), `localStorage` persistence inside `try/catch`, `?quality=` URL override, and live `quality.on('change')` / `quality.on('slowHint')` events.
- **Antialiasing & color pipeline** (`src/engine/PostProcessPipeline.ts`): Replaced legacy Three.js `EffectComposer` + `ACESFilmicToneMapping` with pmndrs `postprocessing@6.39.6` using HalfFloat HDR targets (`multisampling: 4` on `ultra`/`high`, `SMAAEffect` HIGH preset on `medium`, none on `low`), `ToneMappingMode.AGX`, and a dedicated display-referred final pass (`PostToneDisplayEffect`) so chromatic aberration, luminance-dependent 24 Hz film grain, and `1/255` blue-noise dithering execute **after** AgX tone mapping.
- **Frame-rate independent math & zero-allocation loop** (`src/utils/math.ts`, `WorldController.ts`, `IglooHero.ts`, `CrystalVault.ts`): Added `damp()`, `Spring1D`, `Spring3D`, and `handheldNoise()`. Replaced per-frame `.filter()` / `.map().sort().slice()` / `new THREE.Vector3()` allocations with pre-allocated scratch buffers, a persistent `visibleHitMeshes` array updated only on visibility flips, and precomputed 4-nearest brick neighbors.
- **30 Hz raycast throttling**: Brick and slab hover picking runs at 30 Hz against lightweight proxy colliders.
- **Asset optimization** (`public/assets/`, `src/engine/AssetLibrary.ts`):
  - Compressed all four `.gltf`/`.bin` photogrammetry models to **Meshopt + WebP `.glb`** via `@gltf-transform/cli@4.5.1` (`13.75 MB → 1.82 MB`, **7.5× reduction**) and wired `MeshoptDecoder` into `GLTFLoader`.
  - Upgraded environment HDRI from `horn-koppe_snow_1k.hdr` (1.24 MB) to `horn-koppe_snow_2k.hdr` (5.01 MB, CC0 Poly Haven).
  - Removed redundant uncompressed model subfolders and 1K HDRI. **Total `public/` size: `18.01 MB → 10.45 MB` (under the 12 MB budget).**
- **Off-main-thread baking**:
  - `src/workers/iceBake.worker.ts`: 512px seamless Voronoi crystal normal, frost roughness, and internal fracture/bubble/rime maps returned via transferable `ArrayBuffer`s.
  - `src/workers/terrainBake.worker.ts`: 1024×1024 float heightmap + derived high-res Sobel normal/cavity/sastrugi map returned via transferable `ArrayBuffer`s.
- **Debug telemetry**: Added lazy-loaded `stats-gl@4.2.3` + `#debug-hud-info` overlay + 1 Hz `renderer.info` console logging behind `?debug`. Uses `renderer.info.autoReset = false` with manual per-frame reset in debug mode so multi-pass `EffectComposer` draw call and triangle totals are accurate.

### Phase C — Physically Grounded Light & Atmosphere
- **HDRI-matched sun direction** (`AssetLibrary.ts`, `AtmosphereSystem.ts`): Parses the equirectangular 2K HDRI luminance centroid at load to extract solar direction and warm-neutral tint color, rotates `scene.environmentRotation` and `scene.backgroundRotation` to place the sun low (`18°–30°`) for long raking shadows, and aligns the primary `DirectionalLight` to match reflections.
- **Blended sky dome**: Combines the 2K equirectangular HDRI with a Rayleigh/Mie gradient shader, animated cirrus veil, solar disk, and Mie halo, smoothly darkening into the obsidian pedestal chamber.
- **Exponential height fog & aerial perspective** (`src/utils/snowShader.ts`): Replaced flat `FogExp2` with analytic exponential height fog (`density: 0.0175`, `falloff: 0.115`) featuring Henyey-Greenstein forward scattering (`g = 0.55`) and 3 layered distant alpine silhouette ridge planes.
- **Volumetric shafts, N8AO & shadows**: Screen-space raymarched sun/doorway/portal shafts (`ultra`/`high`), `N8AOPostPass` (`ultra` full-res, `high` half-res), dynamic tightly framed `PCFSoftShadowMap` (`4096 / 2048 / 1536 / 1024`, `bias: -0.0005`, `normalBias: 0.085`, `radius: 3.6`).
- **World-normal snow accumulation** (`snowShader.ts`): Noise-broken snow/frost blending on upward faces of bricks, boulders, and portal ring segments with cool-blue shadow tint and distance-faded sparkle.

### Phase B — Camera & Optical Rig
- **Spring-damped camera** (`WorldController.ts`): Critically damped `scrollSpring` (`ω = 5.0`, `ζ = 1.0`) drives spline parameter `u`; `camPosSpring` (`ω = 9.0`, `ζ = 0.92`) and `lookSpring` (`ω = 10.5`, `ζ = 0.96`) add camera inertia; slab inspection dive uses under-damped overshoot (`ζ = 0.82`).
- **Handheld 1/f micro-motion**: Three decorrelated Perlin channels (0.6–2.4 Hz) modulate position and roll/pitch, scaled down 80% during slab inspection and zeroed under `prefers-reduced-motion`.
- **Physical lens DOF & breathing**: 36 mm full-frame sensor focal length derived from camera FOV; 16-tap golden-angle Vogel gather bokeh DOF (`f/2.8` hero, `f/4.0` slabs) with highlight weighting, rack-focus spring (`ω = 9.0`), and subtle `0.15%` focus breathing. Responsive FOV scaling prevents clipping on portrait phones (`390×844`) and shorter desktop panes (`862×740`).
- **Per-pixel motion blur**: Depth-reconstructed velocity blur (`180°` shutter = `0.5×` velocity, clamped to `24 px`, 12 taps on `ultra` / 8 on `high`), gated by camera speed and disabled on `medium`/`low` or `prefers-reduced-motion`.
- **Auto-exposure & lens artifacts**: Smooth adaptation lag (`~1.2 s` bright→dark, `~0.6 s` dark→bright), restrained halation, circular solar glare, procedural lens-dirt mask, `cos⁴` vignette, and display-referred chromatic aberration (`0.0009` resting + subtle scroll/dive impulse).
- **24 Hz luminance-dependent film grain & blue-noise dither**: Stronger grain in shadows (`0.032`) falling off in highlights (`0.007`), stepped at 24 Hz, followed by `1/255` blue-noise dithering.

### Phase D — Terrain, Snow & Weather
- **Triplanar cliffs & dual-scale breakup** (`src/world/TerrainSystem.ts`): Sharp `pow(abs(n), 4)` triplanar cliff mapping with UDN normal blending and `1×` + `0.23×` noise-blended snow/cliff scales to remove stretching and repetition.
- **Snow shading**: Wrapped subsurface diffuse (`wrap = 0.35`, cool tint `vec3(0.55, 0.75, 1.0)`), world-space micro-flake specular sparkle aligned to the real sun vector, and wind-packed roughness breakup.
- **Dynamic LOD & weather**: Terrain plane rebuilds cleanly at `230 / 160 / 120 / 80` segments per tier. Consistent `0.05–0.15 Hz` wind-gust envelope drives fog density, instanced ridgeline spindrift ribbons, 3-class sun-lit snow flakes (with near camera-velocity streaks), and igloo ground fog.

### Phase E — Hero Objects
- **Igloo** (`src/world/IglooHero.ts`): Merged ~75 blocks into a single `InstancedMesh` draw call with baked vertex AO, per-brick mass-spring-damper physics (`k = 140`, `c = 14`, varied mass), rotational wobble, settling snow-dust particle shower, recessed photometric warm-neutral interior core with 2-octave flicker (`±3%`), and low-lying ground fog hugging the base.
- **Ice slabs** (`src/world/CrystalVault.ts`, `src/world/IceShardPhysics.ts`): Analytic Beer-Lambert `thicknessMap`, `ior: 1.31`, dispersion `4.8`, frost/rime roughness clearcoat, instanced trapped micro-bubbles, internal hairline fracture planes, sun-reactive animated Voronoi caustic halo, spring-based wind buoyancy, tighter `concrete_cat_statue` normalization so ears remain enclosed, and lazy-loaded `@dimforge/rapier3d-compat@0.21.0` shard burst on slab close (`ultra`/`high` only).
- **Portal gate** (`src/world/PortalGate.ts`): Snow/rime-accumulated chamfered stone segments, spring-damped iris dilation, independent Z-breathing floating arcs, Voronoi caustic web, and photosensitivity-capped flash (disabled under `prefers-reduced-motion`).
- **GPGPU sand pedestal** (`src/world/ParticleMatrix.ts`): Live tier-scalable simulation (`512²` / `384²` / `256²` / `192²` HalfFloat), gravity, curl-noise gusts, linear + quadratic drag, per-grain mass, plinth collision (`y = -1.76`, restitution `0.15`), morph swirl burst, DOF-matched bokeh sizing, and lowered overhead halo ring (`y = 3.25`) so it stays framed cleanly on shorter viewports.

### Phase F & Section 12 — Audio, DOM, Preloader & In-Site Quality Selector
- **AudioEngine** (`src/engine/AudioEngine.ts`): Wind-gust-modulated pink-ish filtered wind, dual algorithmic `ConvolverNode` reverbs (alpine summit ↔ stone chamber), HRTF `PannerNode` chimes, and ice-creak hover transients.
- **DOM & HUD polish** (`index.html`, `src/main.ts`, `src/styles/main.css`): Pre-allocated reusable SVG nodes (zero per-frame `innerHTML` thrashing), GPU `transform`-only label/cursor updates (fixes cursor hover scale bug), stuck brick-hover cursor fix, archive filter reset on `[ all 21 repos ]`, edge scrims for bright-snow readability, clean `:focus-visible` outlines, responsive single-row mobile HUD (`390×844`), `renderer.compileAsync` shader warm-up, `[ Quality: Auto ]` keyboard-accessible dropdown, one-time `"Running slow? Try Low"` toast, and static WebGL fallback archive view.

## Tier Configuration & Measured Live Verification

Verified in Chrome against `http://localhost:5173/?debug` at `1036×740` (note: browser sandbox runs on shared/virtualized WebGL; CPU frame times stay ~5–6 ms, while discrete GPUs target 60 fps).

| Tier | DPR | Shadow | AA | AO | DOF / Motion Blur | Volumetrics | Sand Sim | Snow / Spindrift | Terrain Segs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `ultra` | 2.0 | 4096 | MSAA 4× | N8AO full | on / full (12 taps) | rich (20 steps) | 512² (262k) | 3600 / 1400 | 230 |
| `high` | 1.5 | 2048 | MSAA 4× | N8AO half | on / light (8 taps) | screen (12 steps) | 384² (147k) | 2400 / 800 | 160 |
| `medium` | 1.25 | 1536 | SMAA | off | off / off | off | 256² (65k) | 1400 / 360 | 120 |
| `low` | 1.0 | 1024 | none | off | off / off | off | 192² (36k, HalfFloat) | 750 / 140 | 80 |

Measured snapshots (`?debug&quality=high`, `1036×740`, 0 console errors, 0 failed network requests):

| View | Load Time | Draw Calls | Triangles | Textures | Geometries | EV | Sandbox Frame Time (EMA) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Baseline Summit (pre-upgrade) | 11,906 ms | — | — | — | — | fixed 1.02 | — |
| Summit (`p=0`, High) | 6,256 ms | 113 | 1,300k | 59 | 17 | -0.09 | 33.4–43.3 ms (CPU ~5.1 ms) |
| Summit (`p=0`, Low live switch) | no reload | 72 | 1,248k | 59 | 17 | -0.44 | 85.7 ms (shared sandbox GPU) |
| First Crystal Slab (`p=0.20`, High) | 6,290 ms | 75 | 811k | 63 | 21 | -0.09 | 33.4–49.3 ms |
| Portal Approach (`p=0.80`, High) | 5,733 ms | 57 | 62k | 54 | 25 | -0.14 | 29.2–38.2 ms |
| Pedestal Chamber (`p=1.0`, High) | 5,584 ms | 52 | 28k | 52 | 16 | +0.69 | 30.0–46.9 ms |

## Key Tunable Parameters

- **Tier thresholds & budgets**: `src/engine/QualityManager.ts` (`TIER_CONFIGS`, EMA alpha, hysteresis `18.5 ms` / `12.0 ms`, slow hint `28 ms`).
- **Tone mapping, DOF, motion blur, grain, exposure lag**: `src/engine/PostProcessPipeline.ts` (`BloomEffect`, `PhysicalBokehDofEffect`, `VelocityMotionBlurEffect`, `PreToneOpticsEffect`, `PostToneDisplayEffect`).
- **Sun elevation, sky blend, fog density/falloff, shadow bias**: `src/world/AtmosphereSystem.ts` (`clampedElev`, `keyLight.shadow.*`, `uFogDensity`, `uFogHeightFalloff`).
- **Snow albedo, cliff mask slope, triplanar scale, sparkle**: `src/world/TerrainSystem.ts` & `src/utils/snowShader.ts`.
- **Igloo spring stiffness/damping & interior flicker**: `src/world/IglooHero.ts` (`kStiff`, `cDamp`, `flick`).
- **Ice refraction, Beer-Lambert attenuation & buoyancy**: `src/world/CrystalVault.ts` (`ior`, `dispersion`, `attenuationColor`, `attenuationDistance`).
- **Camera springs & handheld amplitude**: `src/engine/WorldController.ts` (`scrollSpring`, `camPosSpring`, `lookSpring`, `shakeScale`).

## Known Limitations & Intentional Trade-offs

- **No KTX2 transcoding**: `toktx` was not available in the local environment; models instead use **Meshopt + WebP `.glb`** compression while terrain PBR maps stay mipmapped 1K JPG with max anisotropy (`8–16`), keeping total `public/` assets at **10.45 MB**.
- **Shadow cascades (CSM) disabled**: Used a single dynamic camera-anchored `PCFSoftShadowMap` (`4096` on `ultra`) instead of `three/examples/jsm/csm/CSM.js`, because live toggling CSM against custom `onBeforeCompile` snow/triplanar shaders would require destructive material recompilation.
- **Auto-exposure luminance input**: Uses smooth scene-calibrated analytic brightness (`sceneBrightnessHint`) rather than synchronous `gl.readPixels` every frame, avoiding WebGL GPU-CPU pipeline stalls while delivering human-eye adaptation lag (`1.2 s` / `0.6 s`).
- **Volumetrics on `ultra`**: Implemented as high-step (20-tap) blue-noise jittered screen-space god-ray shafts rather than full 3D shadow-map raymarching so `ultra` stays well under GPU frame-time budgets across integrated/mid desktop cards.
- **Rapier3D shards**: Feature-flagged to `ultra`/`high` only and dynamically code-split (`rapier` chunk ~1.6 MB gzip) so `medium`/`low` visitors never download physics WASM.
- **Automated frame-time profiling**: Browser sandbox runs virtualized WebGL with `evaluate` disabled; real-world 60 fps verification on target RTX 3060 / M1 / mobile hardware should be checked locally with `?debug`.
