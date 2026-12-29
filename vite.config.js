import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  base: './',
  plugins: [svelte()],
  worker: { format: 'es' }, // the label reader's worker loads its recogniser as a module
  test: { include: ['tests/**/*.test.js'] },
});
