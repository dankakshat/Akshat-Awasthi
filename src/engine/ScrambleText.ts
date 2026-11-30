const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/+-◆';

const activeTimers = new WeakMap<HTMLElement, number>();

/**
 * Kinetic architectural text-scramble reveal matching Igloo-style monospace decode.
 */
export function scrambleText(el: HTMLElement, targetText: string, durationMs = 520): void {
  const prevTimer = activeTimers.get(el);
  if (prevTimer !== undefined) {
    window.clearInterval(prevTimer);
  }

  const length = targetText.length;
  if (length === 0) {
    el.textContent = '';
    return;
  }

  const start = performance.now();
  const id = window.setInterval(() => {
    const progress = Math.min((performance.now() - start) / durationMs, 1);
    const revealed = Math.floor(progress * length);

    let out = '';
    for (let i = 0; i < length; i++) {
      const ch = targetText[i];
      if (ch === ' ' || ch === '\n') {
        out += ch;
      } else if (i < revealed) {
        out += ch;
      } else {
        out += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
      }
    }
    el.textContent = out;

    if (progress >= 1) {
      window.clearInterval(id);
      activeTimers.delete(el);
      el.textContent = targetText;
    }
  }, 28);

  activeTimers.set(el, id);
}
