import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  server: {
    // Rust build output and its crate cache hold thousands of files; watching them exhausts the
    // system's file watchers and stops the dev server reloading changes.
    watch: { ignored: ['**/target/**'] },
  },
  plugins: [
    VitePWA({
      // The app asks before reloading into a new version (PWA-4).
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Prunus Domestic Sewing Pattern CAD',
        short_name: 'PD S.CAD',
        description: 'Parametric sewing pattern drafting',
        start_url: './',
        scope: './',
        display: 'standalone',
        theme_color: '#9236a4',
        background_color: '#ffffff',
        icons: [
          { src: 'pwa/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{html,js,css,svg,png,wasm,ttf,json}'],
        // Fonts and the geometry kernel are over Workbox's 2 MiB default.
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
});
