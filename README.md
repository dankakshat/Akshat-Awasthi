# AKSHAT AWASTHI (@dankakshat) — Interactive 3D WebGL Portfolio

Real-time WebGL architectural portfolio for **Akshat Awasthi** built with **TypeScript**, **Three.js**, **GLSL**, and **Vite**, showcasing **21 GitHub projects** across Machine Learning, Linux eBPF/XDP Systems, Mobile, and 3D WebGL.

- **Alpine Mountain Ridge & PBR Igloo**: Procedural ridged-multifractal terrain blending CC0 1K `snow_02` and `cliff_side` PBR maps, HDRI environment reflections (`horn-koppe_snow_1k.hdr`), soft cast shadows, photogrammetry `boulder_01` outcrops, and interactive brick hover extrusion + telemetry callouts.
- **Refractive Chromatic Crystal Vaults**: Fractured procedural ice slabs using multi-pass `MeshPhysicalMaterial` transmission (`ior: 1.31`), RGB dispersion, Voronoi fracture normal/roughness maps, and real photogrammetry `.gltf` sculptures frozen inside (`marble_bust_01`, `concrete_cat_statue`, `gothic_statue`, `boulder_01`).
- **Segmented Portal Iris Gate**: Concentric beveled stone rings with GLSL Voronoi caustic filaments and camera proximity dilation.
- **GPGPU Flowing Sand Pedestal**: 36,000 ping-pong `GPUComputationRenderer` FBO sand particles sampled directly from the `.gltf` sculptures via `MeshSurfaceSampler`, streaming with 3D curl-noise wind currents under an overhead halo light.
- **Procedural Web Audio Synth**: Generative sub-zero drone and crystalline interaction chimes.

## Quick Start

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Customize Your Details

Edit [`src/data/portfolio.ts`](src/data/portfolio.ts) to update your brand name, manifesto, case studies, and social links.

## Asset Credits

All 3D photogrammetry models, PBR textures, and the alpine HDRI in `public/assets/` are CC0 Public Domain assets from [Poly Haven](https://polyhaven.com/).
