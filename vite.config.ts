import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), crx({ manifest })],
  build: {
    target: 'chrome116',
    sourcemap: true,
    emptyOutDir: true,
    // The offscreen document isn't in the manifest: list it so it's built.
    rollupOptions: { input: { offscreen: 'src/offscreen/index.html' } },
  },
  server: { port: 5173, strictPort: true, hmr: { port: 5173 } },
});
