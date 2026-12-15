/**
 * On-page highlight boxes, drawn in a closed shadow root so page CSS can't touch them and
 * page scripts can't read them. Pointer events pass through.
 */
type Target = { el: Element; label: string };

let host: HTMLElement | null = null;
let layer: HTMLElement | null = null;
let targets: Target[] = [];
let raf = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function ensureLayer(): HTMLElement {
  if (layer && host?.isConnected) return layer;
  host = document.createElement('localpilot-overlay');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    .box{position:fixed;border:2px solid #f59e0b;border-radius:3px;background:rgba(245,158,11,.12);box-sizing:border-box;transition:all .08s}
    .box.mark{border-color:#4f46e5;background:rgba(79,70,229,.06)}
    .tag{position:absolute;top:-2px;left:-2px;transform:translateY(-100%);font:600 11px/1.2 ui-monospace,Menlo,monospace;
      background:#f59e0b;color:#111;padding:1px 4px;border-radius:3px 3px 3px 0;white-space:nowrap}
    .mark .tag{background:#4f46e5;color:#fff;transform:none;border-radius:0 0 3px 0}
    #g{position:fixed;inset:0;display:none;box-shadow:inset 0 0 0 3px rgba(79,70,229,.85),inset 0 0 24px 6px rgba(79,70,229,.35);animation:p 2s ease-in-out infinite}
    #g.on{display:block}
    #gl{position:fixed;top:6px;right:8px;font:600 11px/1.4 system-ui,sans-serif;background:#4f46e5;color:#fff;padding:2px 8px;border-radius:9px}
    @keyframes p{50%{box-shadow:inset 0 0 0 3px rgba(79,70,229,.55),inset 0 0 14px 3px rgba(79,70,229,.2)}}
    @media (prefers-reduced-motion:reduce){#g{animation:none}}
    #c{position:fixed;left:0;top:0;width:22px;height:22px;display:none;transition-property:transform;transition-timing-function:cubic-bezier(.3,.7,.3,1);filter:drop-shadow(0 1px 2px rgba(0,0,0,.45));will-change:transform}
    #c.on{display:block}
    .rip{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;border:2px solid #4f46e5;background:rgba(79,70,229,.18);animation:r .45s ease-out forwards}
    @keyframes r{from{transform:scale(.3);opacity:1}to{transform:scale(1.3);opacity:0}}
  </style><div id="g"><span id="gl">LocalPilot is working · Alt+Shift+S to stop</span></div><div id="l"></div><div id="rp"></div>
  <svg id="c" viewBox="0 0 22 22" aria-hidden="true"><path d="M3 2l15 8.2-6.6 1.7L8.3 18z" fill="#4f46e5" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
  (document.documentElement ?? document.body).appendChild(host);
  layer = root.getElementById('l');
  glowEl = root.getElementById('g');
  cursorEl = root.getElementById('c');
  rippleLayer = root.getElementById('rp');
  if (!layer) throw new Error('overlay layer missing');
  if (glowOn) glowEl?.classList.add('on');
  return layer;
}

let glowEl: HTMLElement | null = null;
let cursorEl: HTMLElement | null = null;
let rippleLayer: HTMLElement | null = null;
let cursorAt: { x: number; y: number } | null = null;

/**
 * The agent's visible cursor: glides to (x, y) over `ms`, then resolves. Purely visual:
 * pointer-events are off for the whole overlay, so it never takes a click.
 */
export function moveCursor(x: number, y: number, ms: number): Promise<void> {
  ensureLayer();
  const c = cursorEl;
  if (!c) return Promise.resolve();
  const from = cursorAt ?? { x: Math.min(innerWidth - 30, x + 120), y: Math.max(10, y - 80) };
  c.style.transitionDuration = '0ms';
  c.style.transform = `translate(${from.x - 3}px, ${from.y - 2}px)`;
  c.classList.add('on');
  // Next frame: animate to the target (tip of the arrow at the point).
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      c.style.transitionDuration = `${ms}ms`;
      c.style.transform = `translate(${x - 3}px, ${y - 2}px)`;
      cursorAt = { x, y };
      setTimeout(resolve, ms + 20);
    });
  });
}

export function clickRipple(x: number, y: number): void {
  ensureLayer();
  if (!rippleLayer) return;
  const r = document.createElement('div');
  r.className = 'rip';
  r.style.left = `${x}px`;
  r.style.top = `${y}px`;
  rippleLayer.appendChild(r);
  setTimeout(() => r.remove(), 500);
}

export function hideCursor(): void {
  cursorEl?.classList.remove('on');
  cursorAt = null;
}
let glowOn = false;

/** Border glow while the agent controls this tab. */
export function setGlow(on: boolean): void {
  glowOn = on;
  if (!on) hideCursor();
  if (on) ensureLayer();
  glowEl?.classList.toggle('on', on);
}

function draw(mode: 'highlight' | 'mark'): void {
  const l = ensureLayer();
  l.textContent = '';
  for (const { el, label } of targets) {
    if (!el.isConnected) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (mode === 'mark' && (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth)) continue;
    const box = document.createElement('div');
    box.className = mode === 'mark' ? 'box mark' : 'box';
    box.style.cssText = `left:${r.left - 2}px;top:${r.top - 2}px;width:${r.width + 4}px;height:${r.height + 4}px`;
    if (label) {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = label;
      box.appendChild(tag);
    }
    l.appendChild(box);
  }
}

function follow(mode: 'highlight' | 'mark'): void {
  cancelAnimationFrame(raf);
  const tick = () => {
    draw(mode);
    raf = requestAnimationFrame(tick);
  };
  tick();
}

export function highlight(els: Element[], label?: string, durationMs = 2500): void {
  clearOverlay();
  targets = els.map((el, i) => ({ el, label: label ?? (els.length > 1 ? String(i + 1) : '') }));
  follow('highlight');
  if (durationMs > 0) timer = setTimeout(clearOverlay, durationMs);
}

/** Set-of-marks: numbered boxes matching snapshot refs, for vision-model screenshots. */
export function showMarks(items: { el: Element; ref: number }[]): void {
  clearOverlay();
  targets = items.map(({ el, ref }) => ({ el, label: String(ref) }));
  draw('mark'); // static: drawn once for the capture
}

export function clearOverlay(): void {
  cancelAnimationFrame(raf);
  if (timer) clearTimeout(timer);
  targets = [];
  if (layer) layer.textContent = '';
}
