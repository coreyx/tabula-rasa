import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

const r = (p: string) => resolve(root, p);

export default defineConfig({
  root: r('src/pages'),
  publicDir: r('public'),
  plugins: [react()],
  base: '',
  build: {
    outDir: r('dist'),
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: true,
    modulePreload: false,
    rollupOptions: {
      input: {
        dashboard: r('src/pages/dashboard.html'),
        sidepanel: r('src/pages/sidepanel.html'),
        popup: r('src/pages/popup.html'),
        welcome: r('src/pages/welcome.html'),
        background: r('src/background/index.ts'),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js'),
      },
    },
  },
  test: {
    root,
    globals: true,
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}', 'mcp/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/agent/**', 'src/core/**', 'src/background/**', 'src/ui/**', 'mcp/src/**'],
      exclude: ['**/*.test.*', 'mcp/src/__tests__/**', 'mcp/src/index.ts'],
      reporter: ['text-summary', 'text'],
      // The build fails if coverage drops below these. Core logic and the service worker carry the
      // stricter bar because data loss lives there; the UI is held to the general target.
      thresholds: {
        lines: 70,
        statements: 70,
        branches: 60,
        functions: 60,
        'src/agent/**': { lines: 90, statements: 90, branches: 85, functions: 90 },
        'src/core/**': { lines: 90, statements: 90, branches: 85, functions: 90 },
        'src/background/**': { lines: 90, statements: 90, branches: 85, functions: 90 },
        // The connector guards the only way into the library from outside the browser.
        'mcp/src/**': { lines: 90, statements: 90, branches: 85, functions: 90 },
      },
    },
  },
});
