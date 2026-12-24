import { cloudflare } from '@cloudflare/vite-plugin';
import { defineConfig } from 'vite';

// viewer.html, the page for judging models, is served in development only.
// The Cloudflare plugin runs the online rooms next to the game, so one command starts both.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'test' ? [] : [cloudflare()],
  server: { port: 5179, strictPort: true, host: true },
  build: { target: 'esnext', chunkSizeWarningLimit: 2500 },
}));
