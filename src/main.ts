import './styles/main.css';
import { PORTFOLIO_DATA, ProjectCategory, ProjectItem } from './data/portfolio';
import { AudioEngine } from './engine/AudioEngine';
import { scrambleText } from './engine/ScrambleText';
import { ProjectedCallout, WorldController } from './engine/WorldController';
import { TelemetryPoint } from './world/IglooHero';

function qs<T extends HTMLElement | SVGElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) throw new Error(`Missing required DOM element: ${selector}`);
  return el;
}

class IglooPortfolioApp {
  private readonly audio = new AudioEngine();
  private world!: WorldController;

  private readonly appRoot = qs<HTMLDivElement>('#app');
  private readonly preloader = qs<HTMLDivElement>('#preloader');
  private readonly loaderPercent = qs<HTMLSpanElement>('#loader-percent');
  private readonly loaderFill = qs<HTMLDivElement>('#loader-fill');
  private readonly loaderSub = qs<HTMLDivElement>('#loader-sub');

  private readonly ghostBackdrop = qs<HTMLDivElement>('#ghost-backdrop');
  private readonly cursorDot = qs<HTMLDivElement>('#cursor-dot');
  private readonly brandMeta = qs<HTMLDivElement>('.brand-meta');
  private readonly manifestoBlock = qs<HTMLElement>('#manifesto-block');
  private readonly scrollHint = qs<HTMLDivElement>('#scroll-hint');

  private readonly iglooTelemetryLayer = qs<SVGGElement>('#igloo-telemetry-layer');
  private readonly crystalCalloutLayer = qs<SVGGElement>('#crystal-callout-layer');
  private readonly crystalLabels = qs<HTMLDivElement>('#crystal-labels');
  private readonly crystalTagTl = qs<HTMLDivElement>('#crystal-tag-tl');
  private readonly crystalTagTr = qs<HTMLDivElement>('#crystal-tag-tr');
  private readonly crystalTagBr = qs<HTMLDivElement>('#crystal-tag-br');
  private readonly crystalCode = qs<HTMLDivElement>('#crystal-code');
  private readonly crystalTitle = qs<HTMLDivElement>('#crystal-title');
  private readonly crystalCoords = qs<HTMLDivElement>('#crystal-coords');
  private readonly crystalDate = qs<HTMLDivElement>('#crystal-date');

  private readonly pedestalNav = qs<HTMLDivElement>('#pedestal-nav');
  private readonly pedestalLink = qs<HTMLAnchorElement>('#pedestal-link');
  private readonly pedestalLinkLabel = qs<HTMLSpanElement>('#pedestal-link-label');

  private readonly caseView = qs<HTMLDivElement>('#case-view');
  private readonly archiveView = qs<HTMLDivElement>('#archive-view');
  private readonly archiveGrid = qs<HTMLDivElement>('#archive-grid');

  private activeSlabId = '';
  private activeModalIndex = -1;
  private pedestalIndex = 0;

  constructor() {
    this.hydrateContent();
    this.setupPointer();
    this.initEngine();
  }

  private hydrateContent(): void {
    const { identity, pedestalLinks, projects } = PORTFOLIO_DATA;
    qs<HTMLButtonElement>('#brand-home').textContent = identity.brand;
    qs<HTMLDivElement>('#preloader-logo').textContent = identity.brand;
    qs<HTMLDivElement>('#copyright-line').textContent = identity.copyright;
    qs<HTMLDivElement>('#owner-line').textContent = identity.owner;
    qs<HTMLParagraphElement>('#manifesto-copy').textContent = identity.manifesto;

    qs<HTMLButtonElement>('#btn-open-archive').textContent = `[ Archive // ${projects.length} ]`;
    qs<HTMLButtonElement>('#case-to-archive').textContent = `[ all ${projects.length} repos ]`;
    qs<HTMLParagraphElement>('#archive-bio').textContent = identity.bio;

    qs<HTMLDivElement>('#archive-skills').innerHTML = identity.skills
      .map((s) => `<span class="skill-tag">${s}</span>`)
      .join('');

    this.renderArchiveCards('all');

    const firstLink = pedestalLinks[0];
    this.pedestalLink.href = firstLink.url;
    this.pedestalLinkLabel.textContent = firstLink.label;
  }

  private renderArchiveCards(filter: 'all' | ProjectCategory): void {
    const list =
      filter === 'all'
        ? PORTFOLIO_DATA.projects
        : PORTFOLIO_DATA.projects.filter((p) => p.category === filter);

    this.archiveGrid.innerHTML = '';
    list.forEach((project) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'archive-card';
      btn.innerHTML = `
        <div class="archive-card-top">
          <span>${project.code}</span>
          <span class="archive-card-badge">${project.featured ? '◆ 3D VAULT' : project.language}</span>
        </div>
        <div class="archive-card-title">${project.title}</div>
        <div class="archive-card-desc">${project.summaryP1}</div>
        <div class="archive-card-foot">${project.language} · CLICK TO INSPECT →</div>
      `;
      btn.addEventListener('click', () => {
        this.closeArchive(false);
        this.world.inspectProject(project);
      });
      this.archiveGrid.appendChild(btn);
    });
  }

  private setupPointer(): void {
    window.addEventListener('pointermove', (e) => {
      this.cursorDot.classList.add('is-visible');
      this.cursorDot.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
    });
  }

  private initEngine(): void {
    const canvas = qs<HTMLCanvasElement>('#webgl-canvas');

    this.world = new WorldController(canvas, PORTFOLIO_DATA, this.audio, {
      onLoadProgress: (fraction, status) => {
        const pct = Math.round(fraction * 100);
        this.loaderPercent.textContent = `${String(pct).padStart(3, '0')}%`;
        this.loaderFill.style.width = `${pct}%`;
        this.loaderSub.textContent = status;
      },
      onProgress: (p) => this.handleProgress(p),
      onIglooTelemetry: (pts) => this.renderIglooTelemetry(pts),
      onActiveSlabCallout: (callout) => this.renderCrystalCallout(callout),
      onHoverInteractive: (hovered) => {
        this.cursorDot.classList.toggle('is-hover', hovered);
      },
      onOpenProject: (project) => this.openCaseStudy(project),
      onReady: () => {
        this.loaderPercent.textContent = '100%';
        this.loaderFill.style.width = '100%';
        this.loaderSub.textContent = 'ENTERING_SANCTUARY';
        window.setTimeout(() => {
          this.preloader.classList.add('is-hidden');
        }, 280);
      },
    });

    this.bindEvents();
  }

  private bindEvents(): void {
    qs<HTMLButtonElement>('#brand-home').addEventListener('click', () => {
      this.closeCaseStudy();
      this.closeArchive(true);
      this.world.scrollToProgress(0);
    });

    const btnSound = qs<HTMLButtonElement>('#btn-sound');
    const soundLabel = qs<HTMLSpanElement>('#sound-label');
    const soundWave = qs<HTMLSpanElement>('#sound-wave');
    btnSound.addEventListener('click', () => {
      const enabled = this.audio.toggle();
      soundLabel.textContent = enabled ? 'Sound: On' : 'Sound: Off';
      soundWave.classList.toggle('is-playing', enabled);
    });

    qs<HTMLButtonElement>('#pedestal-prev').addEventListener('click', () => this.stepPedestal(-1));
    qs<HTMLButtonElement>('#pedestal-next').addEventListener('click', () => this.stepPedestal(1));

    qs<HTMLButtonElement>('#case-close').addEventListener('click', () => this.closeCaseStudy());
    qs<HTMLButtonElement>('#case-prev').addEventListener('click', () => this.stepModal(-1));
    qs<HTMLButtonElement>('#case-next').addEventListener('click', () => this.stepModal(1));
    qs<HTMLButtonElement>('#case-to-archive').addEventListener('click', () => {
      this.closeCaseStudy();
      this.openArchive();
    });

    qs<HTMLButtonElement>('#btn-open-archive').addEventListener('click', () => this.openArchive());
    qs<HTMLButtonElement>('#archive-close').addEventListener('click', () => this.closeArchive(true));

    const filters = qs<HTMLDivElement>('#archive-filters');
    filters.querySelectorAll<HTMLButtonElement>('.filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        filters.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('is-active'));
        btn.classList.add('is-active');
        const filterVal = (btn.dataset.filter as 'all' | ProjectCategory) ?? 'all';
        this.renderArchiveCards(filterVal);
      });
    });

    window.addEventListener('keydown', (e) => {
      if (this.archiveView.classList.contains('is-open')) {
        if (e.key === 'Escape') this.closeArchive(true);
        return;
      }
      if (this.caseView.classList.contains('is-open')) {
        if (e.key === 'Escape') this.closeCaseStudy();
        if (e.key === 'ArrowRight') this.stepModal(1);
        if (e.key === 'ArrowLeft') this.stepModal(-1);
        return;
      }
      if (e.key === 'ArrowRight' && this.pedestalNav.classList.contains('is-visible')) {
        this.stepPedestal(1);
      } else if (e.key === 'ArrowLeft' && this.pedestalNav.classList.contains('is-visible')) {
        this.stepPedestal(-1);
      } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
        this.world.stepSection(1);
      } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
        this.world.stepSection(-1);
      }
    });
  }

  private handleProgress(p: number): void {
    const atSummit = p < 0.06;
    const inPedestal = p > 0.92;

    this.brandMeta.classList.toggle('is-hidden', !atSummit);
    this.manifestoBlock.classList.toggle('is-hidden', !atSummit);
    this.scrollHint.classList.toggle('is-hidden', p > 0.05);

    this.ghostBackdrop.classList.toggle('is-visible', p > 0.08 && p < 0.8);
    this.pedestalNav.classList.toggle('is-visible', inPedestal);
    this.pedestalNav.setAttribute('aria-hidden', String(!inPedestal));
  }

  private renderIglooTelemetry(pts: TelemetryPoint[]): void {
    if (pts.length < 2) {
      this.iglooTelemetryLayer.innerHTML = '';
      return;
    }

    const linePts = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    let svg = `<polyline points="${linePts}" fill="none" stroke="rgba(255,255,255,0.72)" stroke-width="1" />`;

    pts.forEach((p, idx) => {
      svg += `<rect x="${(p.x - 2.5).toFixed(1)}" y="${(p.y - 2.5).toFixed(1)}" width="5" height="5" fill="#ffffff" />`;
      if (idx === 0 || idx === pts.length - 1 || idx === 1) {
        svg += `<text x="${(p.x + 8).toFixed(1)}" y="${(p.y - 6).toFixed(1)}" fill="rgba(255,255,255,0.9)" font-family="JetBrains Mono, monospace" font-size="10">${p.code}</text>`;
      }
    });

    this.iglooTelemetryLayer.innerHTML = svg;
  }

  private renderCrystalCallout(callout: ProjectedCallout | null): void {
    if (!callout) {
      this.crystalCalloutLayer.innerHTML = '';
      this.crystalLabels.classList.remove('is-visible');
      this.activeSlabId = '';
      return;
    }

    this.crystalLabels.classList.add('is-visible');

    if (callout.project.id !== this.activeSlabId) {
      this.activeSlabId = callout.project.id;
      scrambleText(this.crystalCode, callout.project.code, 340);
      scrambleText(this.crystalTitle, callout.project.title, 420);
      this.crystalCoords.innerHTML = callout.project.tempCoords.replace('\n', '<br />');
      scrambleText(this.crystalDate, callout.project.dateCode, 340);
    }

    const tlLabelX = callout.tl.x - 190;
    const tlLabelY = callout.tl.y - 46;
    const trLabelX = callout.tr.x + 48;
    const trLabelY = callout.tr.y - 26;
    const brLabelX = callout.br.x + 56;
    const brLabelY = callout.br.y + 18;

    this.crystalTagTl.style.transform = `translate3d(${tlLabelX.toFixed(1)}px, ${tlLabelY.toFixed(1)}px, 0)`;
    this.crystalTagTr.style.transform = `translate3d(${trLabelX.toFixed(1)}px, ${trLabelY.toFixed(1)}px, 0)`;
    this.crystalTagBr.style.transform = `translate3d(${brLabelX.toFixed(1)}px, ${brLabelY.toFixed(1)}px, 0)`;

    const polyPts = `${callout.tl.x.toFixed(1)},${callout.tl.y.toFixed(1)} ${callout.tr.x.toFixed(1)},${callout.tr.y.toFixed(1)} ${callout.br.x.toFixed(1)},${callout.br.y.toFixed(1)}`;
    this.crystalCalloutLayer.innerHTML = `
      <polygon points="${polyPts}" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="1" />
      <line x1="${callout.tl.x.toFixed(1)}" y1="${callout.tl.y.toFixed(1)}" x2="${(tlLabelX + 130).toFixed(1)}" y2="${(tlLabelY + 34).toFixed(1)}" stroke="rgba(255,255,255,0.65)" stroke-width="1" />
      <line x1="${callout.tr.x.toFixed(1)}" y1="${callout.tr.y.toFixed(1)}" x2="${(trLabelX - 8).toFixed(1)}" y2="${(trLabelY + 12).toFixed(1)}" stroke="rgba(255,255,255,0.65)" stroke-width="1" />
      <line x1="${callout.br.x.toFixed(1)}" y1="${callout.br.y.toFixed(1)}" x2="${(brLabelX - 8).toFixed(1)}" y2="${(brLabelY + 8).toFixed(1)}" stroke="rgba(255,255,255,0.65)" stroke-width="1" />
      <rect x="${(callout.tl.x - 2).toFixed(1)}" y="${(callout.tl.y - 2).toFixed(1)}" width="4" height="4" fill="#ffffff" />
      <rect x="${(callout.tr.x - 2).toFixed(1)}" y="${(callout.tr.y - 2).toFixed(1)}" width="4" height="4" fill="#ffffff" />
      <rect x="${(callout.br.x - 2).toFixed(1)}" y="${(callout.br.y - 2).toFixed(1)}" width="4" height="4" fill="#ffffff" />
    `;
  }

  private stepPedestal(delta: 1 | -1): void {
    const links = PORTFOLIO_DATA.pedestalLinks;
    this.pedestalIndex = (this.pedestalIndex + delta + links.length) % links.length;
    const item = links[this.pedestalIndex];

    this.pedestalLink.href = item.url;
    scrambleText(this.pedestalLinkLabel, item.label, 360);
    this.world.setPedestalSculpture(item.sculpture);
  }

  private openArchive(): void {
    this.appRoot.classList.add('is-case-open');
    this.archiveView.classList.add('is-open');
    this.archiveView.setAttribute('aria-hidden', 'false');
    this.world.setOverlayBlocked(true);
  }

  private closeArchive(unblockWorld: boolean): void {
    if (!this.archiveView.classList.contains('is-open')) return;
    this.archiveView.classList.remove('is-open');
    this.archiveView.setAttribute('aria-hidden', 'true');
    if (unblockWorld) {
      this.appRoot.classList.remove('is-case-open');
      this.world.setOverlayBlocked(false);
    }
  }

  private openCaseStudy(project: ProjectItem): void {
    this.activeModalIndex = PORTFOLIO_DATA.projects.findIndex((p) => p.id === project.id);

    this.appRoot.classList.add('is-case-open');
    this.caseView.classList.add('is-open');
    this.caseView.setAttribute('aria-hidden', 'false');
    this.world.setOverlayBlocked(true);

    scrambleText(qs<HTMLDivElement>('#case-label-summary'), `/////// ${project.code}`, 320);
    scrambleText(qs<HTMLDivElement>('#case-title-line'), project.title, 400);
    scrambleText(qs<HTMLParagraphElement>('#case-p1'), project.summaryP1, 560);
    scrambleText(qs<HTMLParagraphElement>('#case-p2'), project.summaryP2, 660);

    qs<HTMLDivElement>('#case-discover').innerHTML = project.discover
      .map((d) => `<div>[ ${d} ]</div>`)
      .join('');

    const ghLink = qs<HTMLAnchorElement>('#case-visit-github');
    ghLink.href = project.githubUrl;

    const liveLink = qs<HTMLAnchorElement>('#case-visit-live');
    if (project.liveUrl) {
      liveLink.href = project.liveUrl;
      liveLink.hidden = false;
    } else {
      liveLink.hidden = true;
    }
  }

  private stepModal(delta: 1 | -1): void {
    const list = PORTFOLIO_DATA.projects;
    const nextIdx = (this.activeModalIndex + delta + list.length) % list.length;
    this.world.inspectProject(list[nextIdx]);
  }

  private closeCaseStudy(): void {
    if (!this.caseView.classList.contains('is-open')) return;
    this.appRoot.classList.remove('is-case-open');
    this.caseView.classList.remove('is-open');
    this.caseView.setAttribute('aria-hidden', 'true');
    this.world.setOverlayBlocked(false);
    this.world.closeInspection();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new IglooPortfolioApp();
});
