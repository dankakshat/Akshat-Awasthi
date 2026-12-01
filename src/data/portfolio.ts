export type SculptureMode = 'mascot' | 'knot' | 'helix' | 'monolith';
export type ProjectCategory = 'ai-ml' | 'systems' | 'web-3d';

export interface ProjectItem {
  id: string;
  code: string;
  title: string;
  category: ProjectCategory;
  featured: boolean;
  language: string;
  tempCoords: string;
  dateCode: string;
  summaryP1: string;
  summaryP2: string;
  discover: string[];
  githubUrl: string;
  liveUrl?: string;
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
    fullName: string;
    handle: string;
    copyright: string;
    owner: string;
    manifesto: string;
    bio: string;
    skills: string[];
  };
  projects: ProjectItem[];
  pedestalLinks: PedestalLink[];
}

export const PORTFOLIO_DATA: PortfolioConfig = {
  identity: {
    brand: 'AKSHAT',
    fullName: 'AKSHAT AWASTHI',
    handle: '@dankakshat',
    copyright: '// Copyright © 2026',
    owner: 'Akshat Awasthi (@dankakshat)',
    manifesto:
      'Aspiring ML Engineer & Systems Builder turning raw complexity into practical data, AI, and high-craft systems — from eBPF kernels to real-time 3D.',
    bio: 'I’m Akshat Awasthi — an aspiring Machine Learning Engineer focused on turning data into practical, reliable systems across AI, low-level Linux networking, and interactive web engineering.',
    skills: [
      'Python',
      'C++',
      'TypeScript',
      'NumPy',
      'pandas',
      'Matplotlib',
      'DSA',
      'Data Analysis',
      'Machine Learning',
      'Statistics & Probability',
      'eBPF / XDP',
      'Three.js / WebGL',
    ],
  },
  projects: [
    // ==================== 6 FEATURED 3D CRYSTAL VAULTS ====================
    {
      id: 'amika',
      code: 'PORTFOLIO_CO_01',
      title: 'AMIKA // OPENAMIKA LITE',
      category: 'ai-ml',
      featured: true,
      language: 'Python · HTML',
      tempCoords: 'TEMP -27.41\n-42.18',
      dateCode: 'D 11.24.2026',
      summaryP1:
        'A lightweight, ultra-responsive AI VTuber & desktop companion built to run smoothly on everyday hardware without requiring an NVIDIA GPU or 40 GB of local model weights.',
      summaryP2:
        'Combines Live2D Cubism 4 avatar animation, real-time Web Audio lip sync, dynamic emotion expressions, voice chat, and fast Gemini-driven conversation over a FastAPI backend.',
      discover: ['Python · FastAPI', 'Live2D Cubism 4', 'Gemini AI · Web Audio'],
      githubUrl: 'https://github.com/dankakshat/Amika',
    },
    {
      id: 'xdp-firewall',
      code: 'PORTFOLIO_CO_02',
      title: 'XDP FIREWALL ENGINE',
      category: 'systems',
      featured: true,
      language: 'Python · eBPF',
      tempCoords: 'TEMP -31.08\n-18.92',
      dateCode: 'D 11.25.2026',
      summaryP1:
        'A Python-powered eBPF/XDP intrusion mitigation and SOAR engine featuring dual packet backends: native Linux 5.8+ BCC kernel-space XDP filtering tracking up to 1,000,000 blocked IPs, plus a cross-platform Python simulator.',
      summaryP2:
        'Integrates asynchronous SIEM log tailing for SQLi, XSS, and SSH brute-force detection, automated YAML incident playbooks, a CLI controller, and a live Flask telemetry dashboard.',
      discover: ['eBPF / XDP Kernel', 'SOAR & SIEM', 'Python · Flask'],
      githubUrl: 'https://github.com/dankakshat/Linux-based-high-speed-firewall-System',
    },
    {
      id: 'mashup-studio',
      code: 'PORTFOLIO_CO_03',
      title: 'MASHUP STUDIO V1',
      category: 'ai-ml',
      featured: true,
      language: 'Python · Audio ML',
      tempCoords: 'TEMP -19.64\n-64.05',
      dateCode: 'D 11.25.2026',
      summaryP1:
        'An AI audio fusion studio combining Demucs neural stem separation with librosa beat-grid tempo alignment and harmonic key matching to blend tracks into cohesive mashups automatically.',
      summaryP2:
        'Applies Spotify Pedalboard DSP mastering chains inside a containerized Docker Hugging Face Spaces workflow on port 7860.',
      discover: ['Demucs Neural Stems', 'librosa Beat-Grid', 'Pedalboard DSP'],
      githubUrl: 'https://github.com/dankakshat/Mashup-Studio-v1',
    },
    {
      id: 'aurora-cam',
      code: 'PORTFOLIO_CO_04',
      title: 'AURORA CAMERA',
      category: 'systems',
      featured: true,
      language: 'Kotlin · Android',
      tempCoords: 'TEMP -44.12\n-09.53',
      dateCode: 'D 11.22.2026',
      summaryP1:
        'A privacy-first Camera2 Android photography application featuring permission-gated live viewfinder preview, rear/front sensor switching, tap-to-focus, optical/digital zoom, and JPEG capture to MediaStore.',
      summaryP2:
        'Built with Jetpack Compose and a hardware-honest Camera2 capability panel reporting actual device sensor features and an integrated Aurora thumbnail gallery.',
      discover: ['Kotlin · Jetpack Compose', 'Android Camera2', 'MediaStore Pipeline'],
      githubUrl: 'https://github.com/dankakshat/AURORA-cam',
    },
    {
      id: 'satellitemaxxing',
      code: 'PORTFOLIO_CO_05',
      title: 'SATELLITEMAXXING',
      category: 'web-3d',
      featured: true,
      language: 'TypeScript · WebGL',
      tempCoords: 'TEMP -38.90\n-75.71',
      dateCode: 'D 11.29.2026',
      summaryP1:
        'Pick any coordinate on Earth: satellitemaxxing propagates and tracks 17,000+ satellites overhead in real time directly in the browser via SGP4 orbital mechanics.',
      summaryP2:
        'Pulls real optical, radar, and geostationary Earth observation imagery framed over an interactive 3D obsidian-and-gold WebGL orbital studio stage.',
      discover: ['TypeScript · SGP4', 'WebGL 3D Earth', 'Optical & SAR Imagery'],
      githubUrl: 'https://github.com/dankakshat/satellitemaxxing',
    },
    {
      id: 'mara-rang',
      code: 'PORTFOLIO_CO_06',
      title: 'MARA RANG (મારા રંગ)',
      category: 'ai-ml',
      featured: true,
      language: 'TypeScript · Gemini',
      tempCoords: 'TEMP -23.15\n-51.40',
      dateCode: 'D 11.29.2026',
      summaryP1:
        'An AI-native desktop video color grading workstation engineered around a 3-layer agentic architecture for fast, non-destructive grading and look development.',
      summaryP2:
        'Pairs multimodal Gemini Vision colorist reasoning with a deterministic grading harness featuring CIELAB reference shot matching, RGB24 telemetry inspection, and versioned snapshot checkpoints.',
      discover: ['TypeScript · CIELAB', 'Gemini Multimodal AI', 'Color Grading Engine'],
      githubUrl: 'https://github.com/dankakshat/mara-rang',
    },

    // ==================== COMPLETE GITHUB ARCHIVE (15 MORE) ====================
    {
      id: 'linear-algebra-visualizer',
      code: 'PORTFOLIO_CO_07',
      title: 'LINEAR ALGEBRA VISUALIZER',
      category: 'web-3d',
      featured: false,
      language: 'TypeScript',
      tempCoords: 'TEMP -15.20\n-33.10',
      dateCode: 'D 07.13.2026',
      summaryP1:
        'Interactive 3D visualization platform transforming Gilbert Strang’s Column Picture from MIT 18.06 into hands-on spatial intuition for linear combinations, span, and vector spaces.',
      summaryP2:
        'Lets learners manipulate basis vectors in 2D, 3D, and higher-dimensional projections to visually see why linear systems succeed or fail.',
      discover: ['TypeScript', '3D Vector Geometry', 'MIT 18.06 Column Picture'],
      githubUrl: 'https://github.com/dankakshat/Linear-Algebra-Visualizer',
      liveUrl: 'https://dankakshat.github.io/Linear-Algebra-Visualizer/index.html',
    },
    {
      id: 'chibi-tactician',
      code: 'PORTFOLIO_CO_08',
      title: 'CHIBI TACTICIAN FPS',
      category: 'web-3d',
      featured: false,
      language: 'JavaScript',
      tempCoords: 'TEMP -29.11\n-62.08',
      dateCode: 'D 11.30.2026',
      summaryP1:
        'An online 3D chunk-streaming browser FPS across a 4 km × 4 km desert citadel where a tiny companion tactician perches directly on whichever weapon you equip (AK-47 Sakura, M4A1-S Mochi, AWP Starlight, P90 Berry).',
      summaryP2:
        'Features expressive animated companion poses, synthesized voice reactions, and staggered AI NPC squad combat.',
      discover: ['JavaScript · 3D FPS', 'Chunk Streaming', 'Companion AI'],
      githubUrl: 'https://github.com/dankakshat/Chibi-Tactician',
    },
    {
      id: 'shift-convert',
      code: 'PORTFOLIO_CO_09',
      title: 'QUICK HOVER CONVERTER',
      category: 'systems',
      featured: false,
      language: 'C#',
      tempCoords: 'TEMP -41.05\n-12.74',
      dateCode: 'D 11.27.2026',
      summaryP1:
        'ShiftConvert is a Windows 11 desktop utility that opens a frosted-glass radial conversion wheel right at your cursor whenever you hover over or drag a file and tap Left Shift.',
      summaryP2:
        'Works natively across Desktop, Windows 11 multi-tab File Explorer, Open/Save dialogs, and Everything search for zero-friction instant format conversion.',
      discover: ['C# · Windows 11', 'Radial Cursor Menu', 'Shell Integration'],
      githubUrl: 'https://github.com/dankakshat/Quick-Hover-File-Converter',
    },
    {
      id: 'valut',
      code: 'PORTFOLIO_CO_10',
      title: 'VALUT OBJECT STORAGE',
      category: 'systems',
      featured: false,
      language: 'Go · React',
      tempCoords: 'TEMP -34.62\n-28.45',
      dateCode: 'D 09.25.2026',
      summaryP1:
        'A runnable distributed-style object-storage prototype pairing a Go HTTP API with a React operator console.',
      summaryP2:
        'Streams uploads to disk in 4 MiB chunks, verifies SHA-256 checksums, preserves immutable on-disk generations for safe overwrites, and writes 3 local replicas with 2 durable acknowledgements.',
      discover: ['Go 1.22+', 'SHA-256 Chunked Storage', 'React Console'],
      githubUrl: 'https://github.com/dankakshat/Valut',
    },
    {
      id: 'alphaforge',
      code: 'PORTFOLIO_CO_11',
      title: 'ALPHAFORGE QUANT LAB',
      category: 'ai-ml',
      featured: false,
      language: 'HTML · JS',
      tempCoords: 'TEMP -26.88\n-47.19',
      dateCode: 'D 11.17.2026',
      summaryP1:
        'A zero-install, local-first quantitative research workstation for discovering, testing, and ranking multi-asset trading signals directly in the browser.',
      summaryP2:
        'Includes automated signal discovery across momentum, mean-reversion, breakout, volatility, and volume families with transaction-cost modeling and deflated Sharpe ranking.',
      discover: ['Quant Finance', 'Deflated Sharpe Ratio', 'Browser Workstation'],
      githubUrl: 'https://github.com/dankakshat/Alphaforge',
    },
    {
      id: 'elevator-simulator',
      code: 'PORTFOLIO_CO_12',
      title: 'ELEVATOR CONTROL SIM',
      category: 'systems',
      featured: false,
      language: 'JavaScript',
      tempCoords: 'TEMP -18.40\n-55.02',
      dateCode: 'D 11.25.2026',
      summaryP1:
        'An architectural cross-section 4-floor Elevator Control Simulator built with zero-dependency vanilla JavaScript ES Modules, HTML5, CSS3, and the Web Audio API.',
      summaryP2:
        'Models FIFO hall call queuing, synchronized hoist cables and counterweight physics, rooftop sheave pulley animation, and interactive occupant arrival prompts.',
      discover: ['Vanilla ES Modules', 'FIFO Queue State', 'Web Audio API'],
      githubUrl: 'https://github.com/dankakshat/Elevator-Simulator',
    },
    {
      id: 'saavanify',
      code: 'PORTFOLIO_CO_13',
      title: 'SAAVANIFY (SAAVNSYNC)',
      category: 'systems',
      featured: false,
      language: 'JavaScript',
      tempCoords: 'TEMP -21.75\n-14.30',
      dateCode: 'D 11.27.2026',
      summaryP1:
        'Universal cross-browser userscript importing playlist CSV files directly into your active JioSaavn session across Floorp, Firefox, Chrome, Edge, Brave, Opera, Vivaldi, and Safari.',
      summaryP2:
        'Eliminates external Playwright or Node runtimes and preserves original CSV files untouched.',
      discover: ['Universal Userscript', 'Session Automation', 'Cross-Browser'],
      githubUrl: 'https://github.com/dankakshat/Saavanify',
    },
    {
      id: 'improve-skill',
      code: 'PORTFOLIO_CO_14',
      title: 'IMPROVE // AGENT SKILL',
      category: 'ai-ml',
      featured: false,
      language: 'JavaScript',
      tempCoords: 'TEMP -30.50\n-40.00',
      dateCode: 'D 11.26.2026',
      summaryP1:
        'An agentic workflow skill that audits any codebase deeply and emits self-contained implementation specification plans for execution subagents.',
      summaryP2:
        'Built around the principle that "the plan is the product" — reserving frontier reasoning for architecture diagnosis while delegating execution cleanly.',
      discover: ['Agent Architecture', 'Codebase Auditing', 'Spec Generation'],
      githubUrl: 'https://github.com/dankakshat/improve',
    },
    {
      id: 'flux',
      code: 'PORTFOLIO_CO_15',
      title: 'FLUX // DEEP WORK',
      category: 'web-3d',
      featured: false,
      language: 'CSS · HTML',
      tempCoords: 'TEMP -12.90\n-24.11',
      dateCode: 'D 04.21.2026',
      summaryP1:
        'A sleek, dark-themed minimalist deep-work focus web app engineered for coders, students, and builders seeking zero visual distractions.',
      summaryP2:
        'Deployed live on GitHub Pages with clean typography and low-friction focus controls.',
      discover: ['Minimalist UI', 'Deep Work Timer', 'GitHub Pages'],
      githubUrl: 'https://github.com/dankakshat/flux',
      liveUrl: 'https://dankakshat.github.io/flux/',
    },
    {
      id: 'gather',
      code: 'PORTFOLIO_CO_16',
      title: 'GATHER CAMPUS EVENTS',
      category: 'web-3d',
      featured: false,
      language: 'HTML · JS',
      tempCoords: 'TEMP -16.82\n-39.44',
      dateCode: 'D 10.05.2026',
      summaryP1:
        'Campus-event discovery and student registration platform built with clean semantic HTML, CSS, and JavaScript.',
      summaryP2:
        'Supports live category filtering, printable registration confirmations, and an organizer management flow backed by browser storage.',
      discover: ['Frontend UI', 'Event Discovery', 'Organizer Tools'],
      githubUrl: 'https://github.com/dankakshat/gather',
    },
    {
      id: 'crimson-portfolio',
      code: 'PORTFOLIO_CO_17',
      title: 'CRIMSON SHRINE V1',
      category: 'web-3d',
      featured: false,
      language: 'JavaScript · CSS',
      tempCoords: 'TEMP -22.04\n-66.15',
      dateCode: 'D 11.14.2026',
      summaryP1:
        'Previous personal portfolio edition designed around a crimson-moon aesthetic with CSS 3D monolith animations, animated snow canvas, and tarot-style flippable project cards.',
      summaryP2:
        'Served as the architectural foundation and source data for this upgraded WebGL Igloo edition.',
      discover: ['CSS 3D Transforms', 'Canvas Particles', 'Static Archive'],
      githubUrl: 'https://github.com/dankakshat/Portfolio',
    },
    {
      id: 'cse-326',
      code: 'PORTFOLIO_CO_18',
      title: 'ACADEMIC DEADLINE CAL',
      category: 'web-3d',
      featured: false,
      language: 'HTML · CSS',
      tempCoords: 'TEMP -14.12\n-19.80',
      dateCode: 'D 11.29.2026',
      summaryP1:
        'Academic Deadline Calendar built as a focused single-file web utility for the CSE-326 coursework project.',
      summaryP2:
        'Presents upcoming academic milestones in a clean gradient card interface without external dependencies.',
      discover: ['HTML5 · CSS3', 'CSE-326 Coursework', 'Zero-Dependency'],
      githubUrl: 'https://github.com/dankakshat/CSE-326-Project',
    },
    {
      id: 'int-335',
      code: 'PORTFOLIO_CO_19',
      title: 'FAR FROM HOME (INT-335)',
      category: 'web-3d',
      featured: false,
      language: 'HTML · Tailwind',
      tempCoords: 'TEMP -17.33\n-29.50',
      dateCode: 'D 11.20.2026',
      summaryP1:
        'Responsive cross-device prototype ("Far From Home — Team 16") created for the INT-335 Design Thinking curriculum.',
      summaryP2:
        'Adapts seamlessly between a full-screen mobile app frame and a desktop sidebar layout using Tailwind CSS.',
      discover: ['Design Thinking', 'Tailwind CSS', 'Responsive Prototype'],
      githubUrl: 'https://github.com/dankakshat/P11-INT-335-Design-Thinking-Project',
    },
    {
      id: 'papers',
      code: 'PORTFOLIO_CO_20',
      title: 'AI / ML RESEARCH PAPERS',
      category: 'ai-ml',
      featured: false,
      language: 'Research Archive',
      tempCoords: 'TEMP -35.70\n-48.20',
      dateCode: 'D 06.03.2026',
      summaryP1:
        'Curated personal archive of Computer Science, Artificial Intelligence, and Machine Learning research papers studied along the ML engineering journey.',
      summaryP2:
        'Serves as an open reference library for foundational papers and technical notes.',
      discover: ['CSE · AI · ML', 'Literature Study', 'Open Reference'],
      githubUrl: 'https://github.com/dankakshat/papers',
    },
    {
      id: 'my-intro',
      code: 'PORTFOLIO_CO_21',
      title: 'MY INTRO // ARCHIVE 00',
      category: 'web-3d',
      featured: false,
      language: 'HTML',
      tempCoords: 'TEMP -11.00\n-10.00',
      dateCode: 'D 04.06.2026',
      summaryP1:
        'Early introductory personal webpage marking the starting milestone of Akshat’s public web and GitHub portfolio timeline.',
      summaryP2:
        'Kept in the public archive as a record of steady growth from first HTML pages to full real-time WebGL and kernel engineering.',
      discover: ['Origin Milestone', 'Personal Intro', 'Web Basics'],
      githubUrl: 'https://github.com/dankakshat/My-Intro',
    },
  ],
  pedestalLinks: [
    { id: 'link-github', label: 'GitHub', url: 'https://github.com/dankakshat', sculpture: 'mascot' },
    {
      id: 'link-linkedin',
      label: 'LinkedIn',
      url: 'https://www.linkedin.com/in/dankakshat/',
      sculpture: 'knot',
    },
    {
      id: 'link-instagram',
      label: 'Instagram',
      url: 'https://instagram.com/dankakshat',
      sculpture: 'helix',
    },
    {
      id: 'link-email',
      label: 'Email',
      url: 'mailto:akshatorignal@gmail.com',
      sculpture: 'monolith',
    },
  ],
};
