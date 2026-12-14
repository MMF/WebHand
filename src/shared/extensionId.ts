import { id } from '../../extension-key.json';

/**
 * LocalPilot's fixed extension ID, pinned by the manifest `key` (see scripts/gen-key.mjs).
 * It's the same wherever dist/ is loaded from, so OLLAMA_ORIGINS only has to be set once.
 */
export const EXTENSION_ID: string = id;
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}`;
