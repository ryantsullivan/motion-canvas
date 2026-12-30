// `@chart` as the one file that the engine builds in and the preview has too, so that a chart is the same
// in both. It is checked in, because the engine is built without JavaScript tools: after a change in
// `charts/`, run `pnpm charts`. A test fails when it is not current.
import { defineConfig } from 'vite';

export default defineConfig({
  logLevel: 'warn',
  build: {
    outDir: '../crates/motion-canvas/js',
    emptyOutDir: false,
    minify: false,
    target: 'es2022',
    lib: { entry: 'charts/index.ts', formats: ['es'], fileName: () => 'charts.js' },
    rollupOptions: { external: ['react', 'react/jsx-runtime', '@motion', '@kit', '@data'] },
  },
});
