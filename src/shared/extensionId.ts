import { id as pinnedId } from '../../extension-key.json';

/**
 * This extension's ID. Unpacked builds are pinned by the manifest `key` (see
 * scripts/gen-key.mjs); the Chrome Web Store assigns its own. Use the running one, so the
 * OLLAMA_ORIGINS commands in the settings page are right for either.
 */
export const EXTENSION_ID: string = (typeof chrome !== 'undefined' && chrome.runtime?.id) || pinnedId;
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
