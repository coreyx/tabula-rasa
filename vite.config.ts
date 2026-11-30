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
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['src/core/**', 'src/background/**', 'src/ui/**'],
      exclude: ['**/*.test.*'],
      reporter: ['text-summary', 'text'],
    },
  },
});
