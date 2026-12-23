import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const inRepo = (path) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: {
    // The dev server may read the page's own sources and nothing else in the
    // repository: keys/ holds the testnet secrets.
    fs: {
      strict: true,
      allow: [inRepo('.'), inRepo('../lib'), inRepo('../deployments'), inRepo('../node_modules')],
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.secret', '**/keys/**'],
    },
  },
});
