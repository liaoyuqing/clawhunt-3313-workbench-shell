import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

// Build metadata is baked into the bundle only; runtime settings come from config.js.
const buildTime = process.env.BUILD_TIME ?? new Date().toISOString();
const version = process.env.APP_VERSION ?? pkg.version;

export default defineConfig({
  // Relative base keeps one artifact usable behind any APP_BASE_PATH prefix.
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_BUILD_TIME__: JSON.stringify(buildTime),
  },
  build: {
    target: 'es2020',
    sourcemap: false,
    reportCompressedSize: true,
  },
  server: {
    port: 5173,
  },
  preview: {
    port: 4173,
  },
});
