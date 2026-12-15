// Renders scripts/icon.svg to the extension's PNG icons (public/icons/icon-{16,32,48,128}.png).
// Uses the Chromium that Playwright installs (`npx playwright install chromium`). The PNGs
// are committed, so a normal build doesn't need this; run `npm run icons` after editing the SVG.
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync(new URL('./icon.svg', import.meta.url), 'utf8');
const out = new URL('../public/icons/', import.meta.url);
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
for (const size of [16, 32, 48, 128]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(
    `<html><body style="margin:0;background:transparent"><img src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}" width="${size}" height="${size}" style="display:block"></body></html>`,
  );
  await page.locator('img').evaluate((img) => img.decode());
  await page.screenshot({ path: new URL(`icon-${size}.png`, out).pathname, omitBackground: true });
  await page.close();
}
await browser.close();
console.log('icons written to public/icons/');
