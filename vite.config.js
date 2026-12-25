import { defineConfig } from 'vite';

// Relative base ('./') so the same production bundle works from a web server
// and from Electron's file:// protocol. All dependencies are bundled into
// dist/; the desktop app never contacts the network.
export default defineConfig({
  base: './',
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    sourcemap: false,
  },
});
