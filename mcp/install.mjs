#!/usr/bin/env node
// Registers WebHand's native messaging host with Chrome (per user, no admin rights).
//   npm run mcp:install                 Google Chrome
//   npm run mcp:install -- --browser chromium|edge|brave|chrome-beta
//   npm run mcp:install -- --dir <NativeMessagingHosts folder>   (any other place)
//   npm run mcp:install -- --uninstall
//   npm run mcp:install -- --id <extension id>   also allow this ID (e.g. the Chrome Web Store install)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST_NAME } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const { id } = JSON.parse(fs.readFileSync(path.join(root, 'extension-key.json'), 'utf8'));
// The pinned ID (unpacked builds) plus any --id given (the Web Store assigns its own).
const ids = [id, ...args.flatMap((a, i) => (a === '--id' && args[i + 1] ? [args[i + 1]] : []))].filter((v, i, all) => /^[a-p]{32}$/.test(v) && all.indexOf(v) === i);
const browser = opt('browser') ?? 'chrome';
const home = os.homedir();
const DIRS = {
  darwin: {
    chrome: 'Library/Application Support/Google/Chrome',
    'chrome-beta': 'Library/Application Support/Google/Chrome Beta',
    chromium: 'Library/Application Support/Chromium',
    edge: 'Library/Application Support/Microsoft Edge',
    brave: 'Library/Application Support/BraveSoftware/Brave-Browser',
  },
  linux: {
    chrome: '.config/google-chrome',
    'chrome-beta': '.config/google-chrome-beta',
    chromium: '.config/chromium',
    edge: '.config/microsoft-edge',
    brave: '.config/BraveSoftware/Brave-Browser',
  },
};
// Windows: the manifest can live anywhere; a per-user registry key points Chrome at it.
const WIN_KEYS = {
  chrome: 'Software\\Google\\Chrome',
  'chrome-beta': 'Software\\Google\\Chrome',
  chromium: 'Software\\Chromium',
  edge: 'Software\\Microsoft\\Edge',
  brave: 'Software\\BraveSoftware\\Brave-Browser',
};
const isWin = process.platform === 'win32';
const winKey = isWin && WIN_KEYS[browser] ? `HKCU\\${WIN_KEYS[browser]}\\NativeMessagingHosts\\${HOST_NAME}` : undefined;
const base = DIRS[process.platform]?.[browser];
const dir =
  opt('dir') ??
  (isWin ? path.join(process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local'), 'WebHand', 'NativeMessagingHosts') : base && path.join(home, base, 'NativeMessagingHosts'));
if (!dir) {
  console.error(`Unknown browser "${browser}" on ${process.platform}.`);
  process.exit(1);
}
const manifestPath = path.join(dir, `${HOST_NAME}.json`);
const launcher = path.join(home, '.webhand', process.platform === 'win32' ? 'host.cmd' : 'host.sh');

if (args.includes('--uninstall')) {
  fs.rmSync(manifestPath, { force: true });
  if (winKey && !opt('dir')) {
    try {
      execFileSync('reg', ['delete', winKey, '/f'], { stdio: 'ignore' });
    } catch {
      /* not registered */
    }
  }
  console.log(`Removed ${manifestPath}`);
  process.exit(0);
}

// Chrome starts the host with a minimal PATH: pin the absolute path of this Node.
fs.mkdirSync(path.dirname(launcher), { recursive: true, mode: 0o700 });
const hostScript = path.join(here, 'host.mjs');
fs.writeFileSync(
  launcher,
  process.platform === 'win32' ? `@echo off\r\n"${process.execPath}" "${hostScript}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${hostScript}" "$@"\n`,
  { mode: 0o755 },
);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(
  manifestPath,
  `${JSON.stringify({ name: HOST_NAME, description: 'WebHand MCP bridge', path: launcher, type: 'stdio', allowed_origins: ids.map((x) => `chrome-extension://${x}/`) }, null, 2)}\n`,
);
if (winKey && !opt('dir')) execFileSync('reg', ['add', winKey, '/ve', '/t', 'REG_SZ', '/d', manifestPath, '/f'], { stdio: 'ignore' });
console.log(`Installed the WebHand native host for ${opt('dir') ? dir : browser}:
  ${manifestPath}
  ${launcher}

Next:
  1. WebHand settings → Advanced features → turn on "MCP bridge".
  2. Add the MCP server to your client, e.g. Claude Code:
       claude mcp add webhand -- "${process.execPath}" "${path.join(here, 'server.mjs')}"`);
