import './styles/main.css';
import { PORTFOLIO_DATA, ProjectCategory, ProjectItem } from './data/portfolio';
import { AudioEngine } from './engine/AudioEngine';
import { QualityPreference, TierConfig } from './engine/QualityManager';
import { scrambleText } from './engine/ScrambleText';
import { ProjectedCallout, WorldController } from './engine/WorldController';
import { TelemetryPoint } from './world/IglooHero';

const SVG_NS = 'http://www.w3.org/2000/svg';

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

  // Quality selector (Section 12)
  private readonly qualityWrap = qs<HTMLDivElement>('#quality-wrap');
  private readonly btnQuality = qs<HTMLButtonElement>('#btn-quality');
  private readonly qualityMenu = qs<HTMLDivElement>('#quality-menu');
  private readonly perfHint = qs<HTMLDivElement>('#perf-hint');
  private readonly webglFallback = qs<HTMLDivElement>('#webgl-fallback');
  private perfHintTimer = 0;

  // Pre-allocated reusable SVG nodes (eliminates per-frame innerHTML thrashing!)
  private readonly telPoly: SVGPolylineElement;
  private readonly telRects: SVGRectElement[] = [];
  private readonly telTexts: SVGTextElement[] = [];

  private readonly cPoly: SVGPolygonElement;
  private readonly cLineTl: SVGLineElement;
  private readonly cLineTr: SVGLineElement;
  private readonly cLineBr: SVGLineElement;
  private readonly cRectTl: SVGRectElement;
  private readonly cRectTr: SVGRectElement;
  private readonly cRectBr: SVGRectElement;

  private activeSlabId = '';
  private activeModalIndex = -1;
  private pedestalIndex = 0;
  private lastScrollAtSummit = true;
  private lastInPedestal = false;
  private lastGhostVisible = false;
  private lastScrollHintHidden = false;
  private pointerX = 0;
  private pointerY = 0;
  private pointerHovered = false;
  private pointerVisible = false;

  constructor() {
    this.telPoly = document.createElementNS(SVG_NS, 'polyline');
    this.telPoly.setAttribute('fill', 'none');
    this.telPoly.setAttribute('stroke', 'rgba(255,255,255,0.72)');
    this.telPoly.setAttribute('stroke-width', '1');
    this.iglooTelemetryLayer.appendChild(this.telPoly);

    for (let i = 0; i < 6; i++) {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('width', '5');
      r.setAttribute('height', '5');
      r.setAttribute('fill', '#ffffff');
      r.style.display = 'none';
      this.iglooTelemetryLayer.appendChild(r);
      this.telRects.push(r);

      const t = document.createElementNS(SVG_NS, 'text');
      t.setAttribute('fill', 'rgba(255,255,255,0.92)');
      t.setAttribute('font-family', 'JetBrains Mono, monospace');
      t.setAttribute('font-size', '10');
      t.style.display = 'none';
      this.iglooTelemetryLayer.appendChild(t);
      this.telTexts.push(t);
    }

    const mkLine = () => {
      const l = document.createElementNS(SVG_NS, 'line');
      l.setAttribute('stroke', 'rgba(255,255,255,0.68)');
      l.setAttribute('stroke-width', '1');
      this.crystalCalloutLayer.appendChild(l);
      return l;
    };
    const mkRect = () => {
      const r = document.createElementNS(SVG_NS, 'rect');
      r.setAttribute('width', '4');
      r.setAttribute('height', '4');
      r.setAttribute('fill', '#ffffff');
      this.crystalCalloutLayer.appendChild(r);
      return r;
    };

    this.cPoly = document.createElementNS(SVG_NS, 'polygon');
    this.cPoly.setAttribute('fill', 'none');
    this.cPoly.setAttribute('stroke', 'rgba(255,255,255,0.48)');
    this.cPoly.setAttribute('stroke-width', '1');
    this.crystalCalloutLayer.appendChild(this.cPoly);

    this.cLineTl = mkLine();
    this.cLineTr = mkLine();
    this.cLineBr = mkLine();
    this.cRectTl = mkRect();
    this.cRectTr = mkRect();
    this.cRectBr = mkRect();
    this.crystalCalloutLayer.style.display = 'none';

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

    const skillsEl = qs<HTMLDivElement>('#archive-skills');
    skillsEl.textContent = '';
    identity.skills.forEach((s) => {
      const span = document.createElement('span');
      span.className = 'skill-tag';
      span.textContent = s;
      skillsEl.appendChild(span);
    });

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

    this.archiveGrid.textContent = '';
    list.forEach((project) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'archive-card';

      const top = document.createElement('div');
      top.className = 'archive-card-top';
      const codeEl = document.createElement('span');
      codeEl.textContent = project.code;
      const badgeEl = document.createElement('span');
      badgeEl.className = 'archive-card-badge';
      badgeEl.textContent = project.featured ? '◆ 3D VAULT' : project.language;
      top.append(codeEl, badgeEl);

      const title = document.createElement('div');
      title.className = 'archive-card-title';
      title.textContent = project.title;

      const desc = document.createElement('div');
      desc.className = 'archive-card-desc';
      desc.textContent = project.summaryP1;

      const foot = document.createElement('div');
      foot.className = 'archive-card-foot';
      foot.textContent = `${project.language} · CLICK TO INSPECT →`;

      btn.append(top, title, desc, foot);
      btn.addEventListener('click', () => {
        this.closeArchive(false);
        this.world.inspectProject(project);
      });
      this.archiveGrid.appendChild(btn);
    });
  }

  private resetArchiveFilterToAll(): void {
    const filters = qs<HTMLDivElement>('#archive-filters');
    filters.querySelectorAll('.filter-btn').forEach((b) => {
      b.classList.toggle('is-active', (b as HTMLElement).dataset.filter === 'all');
    });
    this.renderArchiveCards('all');
  }

  private updateCursorTransform(): void {
    const scale = this.pointerHovered ? 2.1 : 1.0;
    this.cursorDot.style.transform = `translate3d(${this.pointerX}px, ${this.pointerY}px, 0) scale(${scale})`;
  }

  private setupPointer(): void {
    window.addEventListener('pointermove', (e) => {
      this.pointerX = e.clientX;
      this.pointerY = e.clientY;
      if (!this.pointerVisible) {
        this.pointerVisible = true;
        this.cursorDot.classList.add('is-visible');
      }
      this.updateCursorTransform();
    });
  }

  private showWebGLFallback(): void {
    this.preloader.classList.add('is-hidden');
    this.webglFallback.hidden = false;
    qs<HTMLParagraphElement>('#fallback-bio').textContent = PORTFOLIO_DATA.identity.bio;

    const linksEl = qs<HTMLDivElement>('#fallback-links');
    linksEl.textContent = '';
    PORTFOLIO_DATA.pedestalLinks.forEach((l) => {
      const a = document.createElement('a');
      a.className = 'case-visit-link';
      a.href = l.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = `[ ${l.label} ↗ ]`;
      linksEl.appendChild(a);
    });

    const gridEl = qs<HTMLDivElement>('#fallback-grid');
    gridEl.textContent = '';
    PORTFOLIO_DATA.projects.forEach((p) => {
      const a = document.createElement('a');
      a.className = 'archive-card fallback-card';
      a.href = p.githubUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';

      const top = document.createElement('div');
      top.className = 'archive-card-top';
      top.textContent = `${p.code} · ${p.language}`;
      const title = document.createElement('div');
      title.className = 'archive-card-title';
      title.textContent = p.title;
      const desc = document.createElement('div');
      desc.className = 'archive-card-desc';
      desc.textContent = p.summaryP1;
      a.append(top, title, desc);
      gridEl.appendChild(a);
    });
  }

  private updateQualityUI(config: TierConfig, pref: QualityPreference): void {
    const label =
      pref === 'auto'
        ? `Auto (${config.tier.charAt(0).toUpperCase() + config.tier.slice(1)})`
        : pref.charAt(0).toUpperCase() + pref.slice(1);
    this.btnQuality.textContent = `[ Quality: ${label} ]`;

    this.qualityMenu.querySelectorAll<HTMLButtonElement>('.quality-opt').forEach((opt) => {
      const active = opt.dataset.quality === pref;
      opt.classList.toggle('is-active', active);
      opt.setAttribute('aria-selected', String(active));
    });
  }

  private showSlowHint(): void {
    this.perfHint.hidden = false;
    window.clearTimeout(this.perfHintTimer);
    this.perfHintTimer = window.setTimeout(() => {
      this.perfHint.hidden = true;
    }, 8000);
  }

  private toggleQualityMenu(open?: boolean): void {
    const next = open ?? this.qualityMenu.hidden;
    this.qualityMenu.hidden = !next;
    this.btnQuality.setAttribute('aria-expanded', String(next));
    if (next) {
      const active = this.qualityMenu.querySelector<HTMLButtonElement>('.quality-opt.is-active');
      active?.focus();
    }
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
        this.pointerHovered = hovered;
        this.cursorDot.classList.toggle('is-hover', hovered);
        this.updateCursorTransform();
      },
      onOpenProject: (project) => this.openCaseStudy(project),
      onQualityChange: (cfg, pref) => this.updateQualityUI(cfg, pref),
      onSlowHint: () => this.showSlowHint(),
      onWebGLFailed: () => this.showWebGLFallback(),
      onReady: () => {
        this.loaderPercent.textContent = '100%';
        this.loaderFill.style.width = '100%';
        this.loaderSub.textContent = 'ENTERING_SANCTUARY';
        window.setTimeout(() => {
          this.preloader.classList.add('is-hidden');
        }, 260);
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

    // Quality selector events (Section 12)
    this.btnQuality.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleQualityMenu();
    });

    this.qualityMenu.querySelectorAll<HTMLButtonElement>('.quality-opt').forEach((opt) => {
      opt.addEventListener('click', () => {
        const val = opt.dataset.quality as QualityPreference;
        this.world.setQualityPreference(val);
        this.toggleQualityMenu(false);
        this.btnQuality.focus();
      });
    });

    this.qualityMenu.addEventListener('keydown', (e) => {
      const opts = Array.from(this.qualityMenu.querySelectorAll<HTMLButtonElement>('.quality-opt'));
      const idx = opts.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        this.toggleQualityMenu(false);
        this.btnQuality.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        opts[(idx + 1) % opts.length]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        opts[(idx - 1 + opts.length) % opts.length]?.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (!this.qualityMenu.hidden && !this.qualityWrap.contains(e.target as Node)) {
        this.toggleQualityMenu(false);
      }
    });

    qs<HTMLButtonElement>('#perf-hint-low').addEventListener('click', () => {
      this.world.setQualityPreference('low');
      this.perfHint.hidden = true;
    });
    qs<HTMLButtonElement>('#perf-hint-dismiss').addEventListener('click', () => {
      this.perfHint.hidden = true;
    });

    qs<HTMLButtonElement>('#pedestal-prev').addEventListener('click', () => this.stepPedestal(-1));
    qs<HTMLButtonElement>('#pedestal-next').addEventListener('click', () => this.stepPedestal(1));

    qs<HTMLButtonElement>('#case-close').addEventListener('click', () => this.closeCaseStudy());
    qs<HTMLButtonElement>('#case-prev').addEventListener('click', () => this.stepModal(-1));
    qs<HTMLButtonElement>('#case-next').addEventListener('click', () => this.stepModal(1));
    qs<HTMLButtonElement>('#case-to-archive').addEventListener('click', () => {
      this.closeCaseStudy();
      this.resetArchiveFilterToAll();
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
      if (!this.qualityMenu.hidden) {
        if (e.key === 'Escape') {
          this.toggleQualityMenu(false);
          this.btnQuality.focus();
        }
        return;
      }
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
    const hideHint = p > 0.05;
    const inPedestal = p > 0.91;
    const showGhost = p > 0.08 && p < 0.8;

    // Only touch classList when state flips (avoids redundant style recalcs every frame!)
    if (atSummit !== this.lastScrollAtSummit) {
      this.lastScrollAtSummit = atSummit;
      this.brandMeta.classList.toggle('is-hidden', !atSummit);
      this.manifestoBlock.classList.toggle('is-hidden', !atSummit);
    }
    if (hideHint !== this.lastScrollHintHidden) {
      this.lastScrollHintHidden = hideHint;
      this.scrollHint.classList.toggle('is-hidden', hideHint);
    }
    if (showGhost !== this.lastGhostVisible) {
      this.lastGhostVisible = showGhost;
      this.ghostBackdrop.classList.toggle('is-visible', showGhost);
    }
    if (inPedestal !== this.lastInPedestal) {
      this.lastInPedestal = inPedestal;
      this.pedestalNav.classList.toggle('is-visible', inPedestal);
      this.pedestalNav.setAttribute('aria-hidden', String(!inPedestal));
    }
  }

  private renderIglooTelemetry(pts: TelemetryPoint[]): void {
    if (pts.length < 2) {
      if (this.telPoly.style.display !== 'none') {
        this.telPoly.style.display = 'none';
        for (let i = 0; i < this.telRects.length; i++) {
          this.telRects[i].style.display = 'none';
          this.telTexts[i].style.display = 'none';
        }
      }
      return;
    }

    this.telPoly.style.display = '';
    let lineStr = '';
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      lineStr += (i > 0 ? ' ' : '') + `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }
    this.telPoly.setAttribute('points', lineStr);

    const max = Math.min(pts.length, this.telRects.length);
    for (let i = 0; i < this.telRects.length; i++) {
      if (i < max) {
        const p = pts[i];
        const rect = this.telRects[i];
        rect.style.display = '';
        rect.setAttribute('x', (p.x - 2.5).toFixed(1));
        rect.setAttribute('y', (p.y - 2.5).toFixed(1));

        const txt = this.telTexts[i];
        if (i === 0 || i === 1 || i === max - 1) {
          txt.style.display = '';
          txt.setAttribute('x', (p.x + 8).toFixed(1));
          txt.setAttribute('y', (p.y - 6).toFixed(1));
          if (txt.textContent !== p.code) txt.textContent = p.code;
        } else {
          txt.style.display = 'none';
        }
      } else {
        this.telRects[i].style.display = 'none';
        this.telTexts[i].style.display = 'none';
      }
    }
  }

  private renderCrystalCallout(callout: ProjectedCallout | null): void {
    if (!callout) {
      if (this.activeSlabId !== '' || this.crystalCalloutLayer.style.display !== 'none') {
        this.crystalCalloutLayer.style.display = 'none';
        this.crystalLabels.classList.remove('is-visible');
        this.activeSlabId = '';
      }
      return;
    }

    this.crystalCalloutLayer.style.display = '';
    this.crystalLabels.classList.add('is-visible');

    if (callout.project.id !== this.activeSlabId) {
      this.activeSlabId = callout.project.id;
      scrambleText(this.crystalCode, callout.project.code, 320);
      scrambleText(this.crystalTitle, callout.project.title, 400);
      const parts = callout.project.tempCoords.split('\n');
      this.crystalCoords.textContent = '';
      parts.forEach((line, i) => {
        if (i > 0) this.crystalCoords.appendChild(document.createElement('br'));
        this.crystalCoords.appendChild(document.createTextNode(line));
      });
      scrambleText(this.crystalDate, callout.project.dateCode, 320);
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
    this.cPoly.setAttribute('points', polyPts);

    this.cLineTl.setAttribute('x1', callout.tl.x.toFixed(1));
    this.cLineTl.setAttribute('y1', callout.tl.y.toFixed(1));
    this.cLineTl.setAttribute('x2', (tlLabelX + 130).toFixed(1));
    this.cLineTl.setAttribute('y2', (tlLabelY + 34).toFixed(1));

    this.cLineTr.setAttribute('x1', callout.tr.x.toFixed(1));
    this.cLineTr.setAttribute('y1', callout.tr.y.toFixed(1));
    this.cLineTr.setAttribute('x2', (trLabelX - 8).toFixed(1));
    this.cLineTr.setAttribute('y2', (trLabelY + 12).toFixed(1));

    this.cLineBr.setAttribute('x1', callout.br.x.toFixed(1));
    this.cLineBr.setAttribute('y1', callout.br.y.toFixed(1));
    this.cLineBr.setAttribute('x2', (brLabelX - 8).toFixed(1));
    this.cLineBr.setAttribute('y2', (brLabelY + 8).toFixed(1));

    this.cRectTl.setAttribute('x', (callout.tl.x - 2).toFixed(1));
    this.cRectTl.setAttribute('y', (callout.tl.y - 2).toFixed(1));
    this.cRectTr.setAttribute('x', (callout.tr.x - 2).toFixed(1));
    this.cRectTr.setAttribute('y', (callout.tr.y - 2).toFixed(1));
    this.cRectBr.setAttribute('x', (callout.br.x - 2).toFixed(1));
    this.cRectBr.setAttribute('y', (callout.br.y - 2).toFixed(1));
  }

  private stepPedestal(delta: 1 | -1): void {
    const links = PORTFOLIO_DATA.pedestalLinks;
    this.pedestalIndex = (this.pedestalIndex + delta + links.length) % links.length;
    const item = links[this.pedestalIndex];

    this.pedestalLink.href = item.url;
    scrambleText(this.pedestalLinkLabel, item.label, 340);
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

    scrambleText(qs<HTMLDivElement>('#case-label-summary'), `/////// ${project.code}`, 300);
    scrambleText(qs<HTMLDivElement>('#case-title-line'), project.title, 380);
    qs<HTMLParagraphElement>('#case-p1').textContent = project.summaryP1;
    qs<HTMLParagraphElement>('#case-p2').textContent = project.summaryP2;

    const discoverEl = qs<HTMLDivElement>('#case-discover');
    discoverEl.textContent = '';
    project.discover.forEach((d) => {
      const row = document.createElement('div');
      row.textContent = `[ ${d} ]`;
      discoverEl.appendChild(row);
    });

    qs<HTMLAnchorElement>('#case-visit-github').href = project.githubUrl;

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
