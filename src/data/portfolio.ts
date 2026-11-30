export type EmblemArchetype = 'monogram' | 'prism' | 'rings' | 'cube';
export type SculptureMode = 'mascot' | 'knot' | 'helix' | 'monolith';

export interface ProjectItem {
  id: string;
  code: string;
  title: string;
  tempCoords: string;
  dateCode: string;
  emblem: EmblemArchetype;
  summaryP1: string;
  summaryP2: string;
  discover: string[];
  websiteUrl: string;
}

export interface PedestalLink {
  id: string;
  label: string;
  url: string;
  sculpture: SculptureMode;
}

export interface PortfolioConfig {
  identity: {
    brand: string;
    copyright: string;
    owner: string;
    manifesto: string;
  };
  projects: ProjectItem[];
  pedestalLinks: PedestalLink[];
}

/**
 * ============================================================================
 * CENTRAL PORTFOLIO CONFIGURATION
 * Swap brand, manifesto, projects, and pedestal links below whenever ready.
 * ============================================================================
 */
export const PORTFOLIO_DATA: PortfolioConfig = {
  identity: {
    brand: 'IGLOO', // TODO: Replace with your name / handle
    copyright: '// Copyright © 2026',
    owner: 'Portfolio Studio, Inc.',
    manifesto:
      'Our mission is to build the next generation of interactive web worlds at the intersection of WebGL, AI, and design.',
  },
  projects: [
    {
      id: 'project-01',
      code: 'PORTFOLIO_CO_01',
      title: 'AETHER ENGINE',
      tempCoords: 'TEMP -27.41\n-42.18',
      dateCode: 'D 06.01.2026',
      emblem: 'monogram',
      summaryP1:
        'Aether Engine was architected as a real-time spatial rendering pipeline solving high-density shader composition for browser-native 3D worlds. Engineered with custom GLSL displacement and zero-DOM telemetry overlays, it turns complex scenes into instantaneous tactile experiences.',
      summaryP2:
        'Beyond visual craft, the architecture prioritizes deterministic frame pacing across desktop and mobile GPUs—delivering procedural lighting, chromatic refraction, and dynamic audio synthesis from a compact sub-200KB runtime.',
      discover: ['GLSL / Three.js', 'Procedural Shaders', '120 FPS Target'],
      websiteUrl: 'https://github.com',
    },
    {
      id: 'project-02',
      code: 'PORTFOLIO_CO_02',
      title: 'OVERPASS LABS',
      tempCoords: 'TEMP -31.08\n-18.92',
      dateCode: 'D 11.14.2025',
      emblem: 'cube',
      summaryP1:
        'Overpass Labs reimagines multi-dimensional interface architecture by replacing traditional stacked DOM cards with spatial WebGL projection matrices and hardware-accelerated state transitions.',
      summaryP2:
        'Designed in collaboration with product teams, the system maintains crisp typography and instantaneous keyboard/mouse navigation while running live volumetric previews directly behind the editorial canvas.',
      discover: ['TypeScript', 'Spatial Projection', 'WebGL2 Pipeline'],
      websiteUrl: 'https://github.com',
    },
    {
      id: 'project-03',
      code: 'PORTFOLIO_CO_03',
      title: 'SYNAPSE CORE',
      tempCoords: 'TEMP -19.64\n-64.05',
      dateCode: 'D 08.22.2025',
      emblem: 'rings',
      summaryP1:
        'Synapse Core streams live multi-thousand-node AI embedding graphs through GPU-instanced geometry and custom edge pulse shaders without blocking the main browser thread.',
      summaryP2:
        'Researchers and engineers inspect cluster topologies in real time with sub-frame raycasting, dynamic audio chimes, and adaptive resolution scaling.',
      discover: ['GPU Instancing', 'AI Visualization', 'Web Audio API'],
      websiteUrl: 'https://github.com',
    },
    {
      id: 'project-04',
      code: 'PORTFOLIO_CO_04',
      title: 'BOREALIS SCAN',
      tempCoords: 'TEMP -44.12\n-09.53',
      dateCode: 'D 03.09.2025',
      emblem: 'prism',
      summaryP1:
        'Borealis Scan synthesizes rugged procedural alpine terrains from pure ridged multifractal mathematics—eliminating multi-megabyte heightmap downloads while preserving razor-sharp micro-surface rock detail.',
      summaryP2:
        'Combined with real-time slope shading, mist scattering, and interactive spline camera choreography, the engine achieves instant cold loads across any network.',
      discover: ['Ridged FBM Noise', 'Zero Texture Load', 'Spline Cameras'],
      websiteUrl: 'https://github.com',
    },
  ],
  pedestalLinks: [
    { id: 'link-github', label: 'GitHub', url: 'https://github.com', sculpture: 'mascot' },
    { id: 'link-linkedin', label: 'LinkedIn', url: 'https://linkedin.com', sculpture: 'knot' },
    { id: 'link-twitter', label: 'X / Twitter', url: 'https://x.com', sculpture: 'helix' },
    { id: 'link-email', label: 'Email', url: 'mailto:hello@yourdomain.dev', sculpture: 'monolith' },
  ],
};
