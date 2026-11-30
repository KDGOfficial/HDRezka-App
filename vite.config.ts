import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import './scripts/load-env-local.js';

export default defineConfig({
  plugins: [react()],
  root: path.resolve(__dirname, 'src/renderer'),
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@core': path.resolve(__dirname, 'src/core'),
      '@renderer': path.resolve(__dirname, 'src/renderer'),
      '@main': path.resolve(__dirname, 'src/main'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: path.resolve(__dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'esnext',
  },
  define: {
    __BUILD_GOOGLE_DRIVE_CLIENT_ID__: JSON.stringify(
      process.env.GOOGLE_DRIVE_CLIENT_ID || process.env.VITE_GOOGLE_DRIVE_CLIENT_ID || ''
    ),
    __BUILD_GOOGLE_DRIVE_CLIENT_SECRET__: JSON.stringify(
      process.env.GOOGLE_DRIVE_CLIENT_SECRET || ''
    ),
    __BUILD_GOOGLE_DRIVE_ANDROID_CLIENT_ID__: JSON.stringify(
      process.env.GOOGLE_DRIVE_ANDROID_CLIENT_ID || process.env.VITE_GOOGLE_DRIVE_ANDROID_CLIENT_ID || ''
    ),
  },
});
