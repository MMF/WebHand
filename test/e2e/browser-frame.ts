import { readFileSync } from 'node:fs';
import type { BrowserContext } from '@playwright/test';

/** Chrome window geometry for the README GIF, in CSS px. */
export const FRAME = { tabs: 42, toolbar: 44, panelHeader: 40, radius: 14 };
/** Height of tab strip + toolbar: where the page starts. */
export const FRAME_TOP = FRAME.tabs + FRAME.toolbar;

const svg = (d: string, size = 18) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  back: svg('<path d="M20 12H4M11 5l-7 7 7 7"/>'),
  forward: svg('<path d="M4 12h16M13 5l7 7-7 7"/>'),
  reload: svg('<path d="M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5"/>'),
  site: svg('<path d="M4 8h9M19 8h1M4 16h1M11 16h9"/><circle cx="16" cy="8" r="2.5"/><circle cx="8" cy="16" r="2.5"/>', 16),
  star: svg('<path d="M12 3.5l2.6 5.5 6 .8-4.4 4.2 1.1 6L12 17.1 6.7 20l1.1-6L3.4 9.8l6-.8z"/>', 17),
  puzzle: svg('<path d="M9 5a2 2 0 1 1 4 0v1h5v5h-1a2 2 0 1 0 0 4h1v5H5v-5h1a2 2 0 1 0 0-4H5V6h4z"/>'),
  pin: svg('<path d="M9 3h6l-1 7 3 3H7l3-3zM12 13v8"/>', 16),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', 16),
  tabClose: svg('<path d="M6 6l12 12M18 6L6 18"/>', 13),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 16),
  chevron: svg('<path d="M6 9l6 6 6-6"/>', 16),
};

/**
 * A drawn Chrome window (tab strip, toolbar, side panel header) as a PNG. The area below is
 * blank: the caller draws the page and the panel there. Playwright screenshots hold only page
 * content, so the real window chrome can't be captured.
 */
export async function browserFrame(context: BrowserContext, o: { width: number; height: number; panelWidth: number; title: string; url: string }): Promise<Buffer> {
  const icon = `data:image/png;base64,${readFileSync('public/icons/icon-48.png').toString('base64')}`;
  const [host, ...path] = o.url.split('/');
  const p = await context.newPage();
  await p.setViewportSize({ width: o.width, height: o.height });
  await p.setContent(`<!doctype html><style>
    * { box-sizing: border-box; margin: 0 }
    body { font: 13px system-ui, sans-serif; color: #1f1f1f; background: #fff; height: 100vh; overflow: hidden }
    svg { display: block; flex: none }
    .row { display: flex; align-items: center }
    .tabs { height: ${FRAME.tabs}px; background: #d9e0ec; padding: 0 14px 0 18px; color: #474747 }
    .light { width: 13px; height: 13px; border-radius: 50%; margin-right: 8px }
    .tab { position: relative; align-self: flex-end; width: 236px; height: 35px; margin: 0 12px 0 16px; padding: 0 10px 0 14px; gap: 9px; background: #fff; border-radius: 11px 11px 0 0; color: #1f1f1f }
    .tab::before, .tab::after { content: ''; position: absolute; bottom: 0; width: 10px; height: 10px }
    .tab::before { left: -10px; background: radial-gradient(circle at 0 0, transparent 9.5px, #fff 10px) }
    .tab::after { right: -10px; background: radial-gradient(circle at 100% 0, transparent 9.5px, #fff 10px) }
    .fav { width: 16px; height: 16px; border-radius: 4px; background: #0f766e; color: #fff; font-size: 9px; display: grid; place-items: center }
    .grow { flex: 1 }
    .bar { height: ${FRAME.toolbar}px; padding: 0 14px; gap: 16px; color: #474747; border-bottom: 1px solid #dfe1e6 }
    .omni { flex: 1; height: 32px; border-radius: 16px; background: #edf1f8; padding: 0 12px 0 6px; gap: 9px; font-size: 14px; color: #5f6368 }
    .omni b { font-weight: 400; color: #1f1f1f }
    .site { width: 24px; height: 24px; border-radius: 50%; background: #fff; display: grid; place-items: center }
    .me { width: 24px; height: 24px; border-radius: 50%; background: #7c8aa5; color: #fff; font-size: 12px; display: grid; place-items: center }
    .menu { width: 4px; height: 18px; background: radial-gradient(circle, #474747 1.7px, transparent 2px) 0 0 / 4px 6px }
    .panel { position: absolute; right: 0; top: ${FRAME_TOP}px; width: ${o.panelWidth}px; height: ${FRAME.panelHeader}px; padding: 0 14px; gap: 10px; border-bottom: 1px solid #dfe1e6; font-weight: 500; color: #1f1f1f }
  </style>
  <div class="tabs row">
    <i class="light" style="background:#ff5f57"></i><i class="light" style="background:#febc2e"></i><i class="light" style="background:#28c840"></i>
    <div class="tab row"><span class="fav">▲</span><span class="grow">${o.title}</span>${ICON.tabClose}</div>
    ${ICON.plus}<span class="grow"></span>${ICON.chevron}
  </div>
  <div class="bar row">
    ${ICON.back}<span style="opacity:.4">${ICON.forward}</span>${ICON.reload}
    <div class="omni row"><span class="site">${ICON.site}</span><span class="grow"><b>${host}</b>${path.length ? `/${path.join('/')}` : ''}</span>${ICON.star}</div>
    <img src="${icon}" width="20" height="20">${ICON.puzzle}<span class="me">A</span><span class="menu"></span>
  </div>
  <div class="panel row"><img src="${icon}" width="18" height="18"><span class="grow">WebHand</span>${ICON.pin}${ICON.close}</div>`);
  // Right after launch Chromium can refuse with "Unable to capture screenshot": try again.
  let png: Buffer | undefined;
  for (let tries = 0; !png; tries++) {
    png = await p.screenshot().catch(async (e: unknown) => {
      if (tries >= 20) throw e;
      await p.waitForTimeout(250);
      return undefined;
    });
  }
  await p.close();
  return png;
}
