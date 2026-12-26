import { defineConfig } from 'vitest/config';
import { offline } from './offline/plugin';

/**
 * The built script in parts, along the folders: the 3D library (its two own
 * files), the rules, the map, the money windows with the small pieces every
 * window shares (Rollup adds what a part uses), and the rest with main.ts.
 * They load side by side, and an update only sends the parts that changed.
 * Each part may use the ones before it, never the other way round. The styles
 * stay one file, in the order they are imported: later ones win.
 */
function part(id: string): string | undefined {
  if (id.includes('/node_modules/three/')) return id.endsWith('/three.core.js') ? 'three-core' : 'three';
  if (id.includes('/src/sim/')) return 'rules';
  if (id.includes('/src/render/')) return 'map';
  if (id.endsWith('.css')) return 'styles';
  if (/\/src\/ui\/(bankPanel|briefing|panel|pricingPanel)\.ts$/.test(id)) return 'money';
  return undefined;
}

export default defineConfig({
  // Relative base so the build works when served from a subpath (e.g. GitHub Pages).
  base: './',
  plugins: [offline()],
  server: { port: 5173 },
  preview: { port: 4173, strictPort: true },
  build: { rollupOptions: { output: { manualChunks: part } } },
  test: {
    include: ['src/**/*.test.ts', 'offline/**/*.test.ts'],
    environment: 'node',
  },
});
