# AKSHAT AWASTHI (@dankakshat) — Interactive 3D WebGL Portfolio

Real-time WebGL architectural portfolio for **Akshat Awasthi** built with **TypeScript**, **Three.js**, **GLSL**, **pmndrs `postprocessing`**, **`N8AO`**, and **Vite**, showcasing **21 GitHub projects** across Machine Learning, Linux eBPF/XDP Systems, Mobile, and 3D WebGL.

- **Alpine Mountain Ridge & PBR Igloo**: Worker-baked 1024² float heightmap + high-res sastrugi normal/cavity map, triplanar cliff projection, dual-scale snow breakup with cool subsurface wrap & micro-flake sun sparkle, HDRI-aligned low-angle sun shadows, snow-capped `boulder_01` outcrops, 3 distant aerial-perspective ridge silhouettes, and a single-draw-call `InstancedMesh` igloo with mass-spring-damper bricks, settling snow dust, and recessed warm interior light.
- **Refractive Chromatic Crystal Vaults**: Fractured glacial ice slabs using `MeshPhysicalMaterial` transmission (`ior: 1.31`), analytic Beer-Lambert `thicknessMap`, chromatic prism dispersion, worker-baked Voronoi fracture/frost/bubble maps, internal trapped micro-bubbles & hairline fractures, sun-reactive caustic halos, spring buoyancy, optional lazy-loaded Rapier3D shard bursts (`ultra`/`high`), and photogrammetry `.glb` sculptures frozen inside (`marble_bust_01`, `concrete_cat_statue`, `gothic_statue`, `boulder_01`).
- **Segmented Portal Iris Gate**: Snow-dusted beveled stone rings with spring-damped iris dilation, independent floating arc drift, GLSL Voronoi caustic filaments, and photosensitivity-capped glare.
- **GPGPU Flowing Sand Pedestal**: Live tier-scalable ping-pong `GPUComputationRenderer` sand simulation (`262k / 147k / 65k / 36k` grains) with gravity, curl-noise gusts, linear + quadratic drag, plinth bounce restitution, and DOF bokeh sizing.
- **Cinematic Post-Processing & Camera Rig**: Critically damped spring camera, band-limited 1/f handheld drift, gather bokeh DOF with rack focus, depth-reconstructed motion blur, auto-exposure adaptation lag, screen-space volumetric god rays, `N8AO`, `AgX` tone mapping, display-referred chromatic aberration, 24 Hz luminance-dependent film grain, and `1/255` blue-noise dither.
- **Adaptive Quality Governor**: `[ Quality: Auto ]` HUD selector (`Auto`, `Ultra`, `High`, `Medium`, `Low`) reconfiguring DPR, shadow resolution, AA, AO, DOF, motion blur, volumetrics, sand count, snow count, and terrain LOD live with no page reload. Respects `prefers-reduced-motion` and includes a static WebGL fallback archive view.
- **Procedural Web Audio Synth**: Gust-reactive filtered wind, dual alpine/chamber algorithmic `ConvolverNode` reverb, HRTF spatialized chimes, and ice-creak hover transients.

## Quick Start

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Debug & Testing Flags

- `?debug` — Enables `stats-gl` FPS/CPU monitor, `#debug-hud-info` (`tier | ms | DC | Tri | Tex | Geo | EV | u`), and 1 Hz `renderer.info` console logs.
- `?quality=ultra|high|medium|low` — Overrides the saved quality preference and locks the specified tier.
- `?p=0..1` — Starts at a specific scroll progress along the camera spline (e.g. `?p=0.20` for Slab 0, `?p=0.80` for Portal, `?p=1.0` for Pedestal).

See [`docs/REALISM_NOTES.md`](docs/REALISM_NOTES.md) for the full phase breakdown, tier matrix, measured stats, tunable parameters, and known limitations.

## Customize Your Details

Edit [`src/data/portfolio.ts`](src/data/portfolio.ts) to update your brand name, manifesto, case studies, and social links.

## Asset Credits

All 3D photogrammetry models, PBR textures, and the alpine HDRI in `public/assets/` are CC0 Public Domain assets from [Poly Haven](https://polyhaven.com/):

- **HDRI Environment**: `horn-koppe_snow_2k.hdr` (CC0 1.0, Poly Haven — upgraded from `horn-koppe_snow_1k.hdr`)
- **Terrain PBR Maps**: `snow_02`, `cliff_side` (CC0 1.0, Poly Haven)
- **3D Models** (optimized with Meshopt + WebP via `@gltf-transform/cli`): `boulder_01.glb`, `concrete_cat_statue.glb`, `gothic_statue.glb`, `marble_bust_01.glb` (CC0 1.0, Poly Haven)
