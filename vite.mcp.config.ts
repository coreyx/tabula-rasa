// Builds the connector (mcp/) into one self-contained Node file, dist-mcp/tabula-rasa-mcp.mjs, with every dependency
// bundled in, so the installer can copy it anywhere and it keeps working after the checkout moves (AC 2.3).
import { defineConfig } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root,
  publicDir: false,
  build: {
    ssr: resolve(root, 'mcp/src/index.ts'),
    outDir: resolve(root, 'dist-mcp'),
    emptyOutDir: true,
    target: 'node22',
    sourcemap: false,
    minify: false,
    rollupOptions: {
      output: { format: 'es', entryFileNames: 'tabula-rasa-mcp.mjs', codeSplitting: false },
    },
  },
  // Bundle every package instead of leaving imports for an npm install that the target folder won't have.
  ssr: { noExternal: true, target: 'node' },
});
