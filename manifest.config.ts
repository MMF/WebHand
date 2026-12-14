import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

const icons = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png',
};

export default defineManifest({
  manifest_version: 3,
  name: 'LocalPilot',
  version: pkg.version,
  description: pkg.description,
  minimum_chrome_version: '116',
  icons,
  action: { default_title: 'Open LocalPilot', default_icon: icons },
  side_panel: { default_path: 'src/sidepanel/index.html' },
  options_ui: { page: 'src/options/index.html', open_in_tab: true },
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  // Phase 1 needs sidePanel + storage. <all_urls> lets the worker reach any configured
  // model server (localhost, LAN box) and is needed by the page tools from phase 2 on.
  permissions: ['sidePanel', 'storage', 'unlimitedStorage'],
  host_permissions: ['<all_urls>'],
  commands: {
    'kill-switch': {
      suggested_key: { default: 'Alt+Shift+S' },
      description: 'Stop LocalPilot (kill switch)',
    },
  },
});
