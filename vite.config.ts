// Vite builds the browser app into dist/. MapLibre goes into its own chunk (it has its own size
// budget) and the rest of the start-up code into one more. MapLibre's worker is published from
// this site under a versioned name, so a strict CSP with `worker-src 'self'` is enough. The map
// data is added to dist/ afterwards by scripts/build-data.ts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

import { securityHeaders } from './scripts/csp.ts';

const maplibreDir = join(import.meta.dirname, 'node_modules', 'maplibre-gl');
const maplibreVersion = (
  JSON.parse(readFileSync(join(maplibreDir, 'package.json'), 'utf8')) as { version: string }
).version;
const workerPath = `maplibre/maplibre-gl-worker.${maplibreVersion}.mjs`;
const workerSource = () => readFileSync(join(maplibreDir, 'dist', 'maplibre-gl-worker.mjs'));

function maplibreWorker(): Plugin {
  return {
    name: 'maplibre-worker',
    configureServer(server) {
      server.middlewares.use(`/${workerPath}`, (_req, res) => {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(workerSource());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: workerPath, source: workerSource() });
    },
  };
}

export default defineConfig({
  // Like the hosting, a missing file is a 404 rather than the page: the map reads a missing tile
  // (the open sea has none) as empty, but the page as a broken tile.
  appType: 'mpa',
  plugins: [maplibreWorker()],
  define: {
    __MAPLIBRE_WORKER_URL__: JSON.stringify(`/${workerPath}`),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    manifest: true,
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/]maplibre-gl/, priority: 2 },
            // Everything the page needs at start-up in one chunk: otherwise modules that the
            // start-up code shares with the code loaded later (texts, metric list) are split
            // into chunks of their own, which compress worse and cost extra requests.
            { name: 'app', tags: ['$initial'], priority: 1 },
          ],
        },
      },
    },
  },
  // The preview server sends the same security headers as the deployed site.
  preview: { port: 4173, strictPort: true, headers: securityHeaders() },
});
