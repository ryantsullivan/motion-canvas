import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [react()],
  // The page is at /k/motion/, on a port that another canvas's engine may have.
  base: './',
  build: {
    outDir: 'dist',
    // Everything the page needs ships with the plugin.
    assetsInlineLimit: 0,
  },
  server: { host: '127.0.0.1' },
  test: {
    include: ['test/**/*.test.ts'],
    // What a scene's charts import, which the engine and the preview give them otherwise.
    alias: {
      '@motion': '@canvas/design/motion/scene',
      '@kit': path('test/stubs/kit.ts'),
      '@data': path('test/stubs/data.ts'),
    },
  },
});
