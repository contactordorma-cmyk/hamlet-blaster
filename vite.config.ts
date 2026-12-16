import { defineConfig } from 'vite';

export default defineConfig({
  // GitHub Pages serves the game from /<repo>/; the deploy workflow sets BASE_PATH. Local dev uses /.
  base: process.env.BASE_PATH || '/',
  server: { host: 'localhost', port: 5173 },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
} as any);
