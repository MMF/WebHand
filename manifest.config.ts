import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };
import extKey from './extension-key.json' with { type: 'json' };

/** Features the user turns on in options: search_history/bookmarks, and the MCP bridge. */
export const OPTIONAL_PERMISSIONS: chrome.runtime.ManifestOptionalPermission[] = ['history', 'bookmarks', 'nativeMessaging'];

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
  name: 'WebHand',
  version: pkg.version,
  description: pkg.description,
  minimum_chrome_version: '116',
  icons,
  action: { default_title: 'Open WebHand', default_icon: icons },
  side_panel: { default_path: 'src/sidepanel/index.html' },
  options_ui: { page: 'src/options/index.html', open_in_tab: true },
  background: { service_worker: 'src/background/index.ts', type: 'module' },
  // Why each permission is needed: store/PERMISSIONS.md (local) and docs/PRIVACY.md.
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
    'contextMenus',
    'alarms',
    'notifications',
    'downloads',
    'system.memory',
    ...(process.env.WEBHAND_E2E ? OPTIONAL_PERMISSIONS : []),
  ],
  // Asked for only when the user turns the feature on in options. The E2E build grants them
  // at install, because automation can't click Chrome's permission prompt.
  ...(process.env.WEBHAND_E2E
    ? { optional_permissions: [] as chrome.runtime.ManifestOptionalPermission[] }
    : { optional_permissions: OPTIONAL_PERMISSIONS }),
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
      description: 'Stop WebHand (kill switch)',
    },
  },
});
