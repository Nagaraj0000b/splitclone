import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Vite + Vitest configuration for SplitClone PWA.
 * Uses relative `./` base path so the production bundle works seamlessly
 * on both GitHub Pages (subpath hosting) and Vercel (root hosting).
 */
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
