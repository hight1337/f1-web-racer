import { bindings, defineConfig, exports } from 'cf/config';

import * as entrypoint from './server/index.ts' with { type: 'cf-worker' };

// Cloudflare serves the built game as static files; the worker only runs the online rooms.
export default defineConfig({
  worker: {
    name: 'f1-web-racer',
    compatibilityDate: '2026-12-01',
    entrypoint,
    assets: { runWorkerFirst: ['/api/*'] },
    exports: { Room: exports.durableObject({ storage: 'sqlite' }) },
    env: { ROOM: bindings.durableObject({ worker: 'f1-web-racer', exportName: 'Room' }) },
  },
});
