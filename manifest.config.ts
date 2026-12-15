import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };
import extKey from './extension-key.json' with { type: 'json' };

const icons = {
  16: 'icons/icon-16.png',
  32: 'icons/icon-32.png',
  48: 'icons/icon-48.png',
  128: 'icons/icon-128.png',
};

export default defineManifest({
  manifest_version: 3,
  // Public key: pins the extension ID to extension-key.json's `id` wherever dist/ is loaded from.
  key: extKey.key,
  name: 'LocalPilot',
  version: pkg.version,
  description: pkg.description,
  minimum_chrome_version: '116',
  icons,
  action: { default_title: 'Open LocalPilot', default_icon: icons },
  side_panel: { default_path: 'src/sidepanel/index.html' },
  options_ui: { page: 'src/options/index.html', open_in_tab: true },
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  // tabs: read URL/title of the active tab. scripting: inject into tabs opened before
  // install. debugger: full-page screenshots (and trusted input from phase 3).
  // <all_urls>: read pages, capture screenshots, reach any configured model server.
  // Phase 6: offscreen + clipboardWrite (clipboard_write, read_pdf), history and bookmarks
  // (search tools), contextMenus, alarms + notifications (scheduled tasks).
  permissions: [
    'sidePanel',
    'storage',
    'unlimitedStorage',
    'tabs',
    'tabGroups',
    'scripting',
    'debugger',
    'offscreen',
    'clipboardWrite',
    'history',
    'bookmarks',
    'contextMenus',
    'alarms',
    'notifications',
    // Phase 7: download tool, MCP bridge (native messaging host).
    'downloads',
    'nativeMessaging',
  ],
  host_permissions: ['<all_urls>'],
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.ts'],
      run_at: 'document_idle',
      all_frames: false,
    },
  ],
  commands: {
    'kill-switch': {
      suggested_key: { default: 'Alt+Shift+S' },
      description: 'Stop LocalPilot (kill switch)',
    },
  },
});
