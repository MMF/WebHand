import { SNAPSHOT_MAX_CHARS } from '../agent/contextBudget';
import { defineTool } from './types';

const PRESETS = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 3, mobile: true },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, mobile: true },
  desktop: null,
} as const;

export default defineTool({
  name: 'resize_window',
  description:
    'Change the page viewport to test responsive layouts: preset "mobile" (390×844), "tablet" (820×1180) or "desktop" (back to normal), or a custom width/height. Lasts until the task ends.',
  schema: {
    type: 'object',
    properties: {
      preset: { type: 'string', enum: ['mobile', 'tablet', 'desktop'] },
      width: { type: 'integer', minimum: 200, maximum: 4000 },
      height: { type: 'integer', minimum: 200, maximum: 4000 },
    },
  },
  requiresApproval: false,
  async execute({ preset, width, height }, ctx) {
    const s = await ctx.act.devtools();
    const p = preset ? PRESETS[preset] : width && height ? { width, height, deviceScaleFactor: 0, mobile: false } : undefined;
    if (p === undefined) return { ok: false, error: { code: 'UNKNOWN', message: 'Give a preset, or both width and height.' } };
    if (p === null) {
      await s.send('Emulation.clearDeviceMetricsOverride');
      await s.send('Emulation.setTouchEmulationEnabled', { enabled: false }).catch(() => {});
      s.emulating = false;
    } else {
      await s.send('Emulation.setDeviceMetricsOverride', p);
      await s.send('Emulation.setTouchEmulationEnabled', { enabled: p.mobile, maxTouchPoints: p.mobile ? 5 : 0 }).catch(() => {});
      s.emulating = true;
    }
    // The page sees the new size (resize event, media queries) a moment later.
    const want = p?.width;
    let seen: number | undefined;
    for (let i = 0; i < 20; i++) {
      const r = await s.send<{ result: { value?: number } }>('Runtime.evaluate', { expression: 'innerWidth', returnByValue: true }).catch(() => null);
      seen = r?.result.value;
      if (want === undefined ? i >= 2 : seen === want) break;
      await new Promise((res) => setTimeout(res, 50));
    }
    // Resize handlers run on the next frames: let two frames pass (or 300 ms if hidden).
    await s
      .send('Runtime.evaluate', {
        expression: 'new Promise((r) => { const t = setTimeout(r, 300); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); setTimeout(r, 50); })); })',
        awaitPromise: true,
      })
      .catch(() => {});
    const snap = await ctx.page.snapshot({ filter: 'all', maxChars: Math.min(ctx.settings.pageContextChars, SNAPSHOT_MAX_CHARS), compact: true });
    const size = p ? `${p.width}×${p.height}${p.mobile ? ' (mobile, touch)' : ''}` : 'the normal window size';
    return {
      ok: true,
      content: `Viewport is now ${size}${seen !== undefined && p && seen !== p.width ? ` (the page reports ${seen} px wide)` : ''}. Take a screenshot to see the layout.\nPage now (${snap.elements} elements):\n${snap.text}`,
      summary: `Viewport: ${preset ?? `${width}×${height}`}.`,
      pageState: true,
      changed: true,
    };
  },
});
