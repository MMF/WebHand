#!/usr/bin/env node
// Registers LocalPilot's native messaging host with Chrome (per user, no admin rights).
//   npm run mcp:install                 Google Chrome
//   npm run mcp:install -- --browser chromium|edge|brave|chrome-beta
//   npm run mcp:install -- --dir <NativeMessagingHosts folder>   (any other place)
//   npm run mcp:install -- --uninstall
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
if (process.platform === 'win32' && !opt('dir')) {
  console.error('On Windows, register the host in the registry: see README (MCP bridge). Use --dir to just write the files.');
  process.exit(1);
}
const base = DIRS[process.platform]?.[browser];
const dir = opt('dir') ?? (base && path.join(home, base, 'NativeMessagingHosts'));
if (!dir) {
  console.error(`Unknown browser "${browser}" on ${process.platform}.`);
  process.exit(1);
}
const manifestPath = path.join(dir, `${HOST_NAME}.json`);
const launcher = path.join(home, '.localpilot', process.platform === 'win32' ? 'host.cmd' : 'host.sh');

if (args.includes('--uninstall')) {
  fs.rmSync(manifestPath, { force: true });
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
  `${JSON.stringify({ name: HOST_NAME, description: 'LocalPilot MCP bridge', path: launcher, type: 'stdio', allowed_origins: [`chrome-extension://${id}/`] }, null, 2)}\n`,
);
console.log(`Installed the LocalPilot native host for ${opt('dir') ? dir : browser}:
  ${manifestPath}
  ${launcher}

Next:
  1. LocalPilot options → Developer → turn on "MCP bridge".
  2. Add the MCP server to your client, e.g. Claude Code:
       claude mcp add localpilot -- "${process.execPath}" "${path.join(here, 'server.mjs')}"`);
