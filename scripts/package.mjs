#!/usr/bin/env node
// Builds the Chrome Web Store upload: a production build of dist/ without the manifest `key`
// (the store rejects it and assigns its own ID), zipped to release/webhand-<version>.zip.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
delete process.env.WEBHAND_E2E;
execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'inherit' });

const dist = path.join(root, 'dist');
const manifestPath = path.join(dist, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
delete manifest.key;
fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

// Nothing the store doesn't need (source maps, .vite metadata).
for (const f of fs.readdirSync(dist, { recursive: true })) {
  const p = path.join(dist, String(f));
  if (/\.map$/.test(p) || /(^|\/)\.vite(\/|$)/.test(p)) fs.rmSync(p, { recursive: true, force: true });
}

fs.mkdirSync(path.join(root, 'release'), { recursive: true });
const zip = path.join(root, 'release', `webhand-${pkg.version}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-r', '-q', '-X', zip, '.'], { cwd: dist, stdio: 'inherit' });
const kb = Math.round(fs.statSync(zip).size / 1024);
console.log(`\n${path.relative(root, zip)} (${kb} KB): upload it at https://chrome.google.com/webstore/devconsole`);
console.log(`Permissions: ${manifest.permissions.join(', ')}; optional: ${(manifest.optional_permissions ?? []).join(', ')}`);
