import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

const appVersion = (
  JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as {version: string}
).version;

export default defineConfig(() => {
  return {
    // Версия из package.json и день сборки попадают в приложение: см. src/version.ts.
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifestFilename: 'manifest.webmanifest',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
        ],
        manifest: {
          id: '/',
          name: 'Pi Control — Домашний сервер',
          short_name: 'Pi Control',
          description:
            'Мобильный PWA-пульт управления домашним сервером на Raspberry Pi 4',
          lang: 'ru',
          theme_color: '#ffffff',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
          // Быстрые действия по долгому нажатию на значок.
          shortcuts: [
            {name: 'Помощник', url: '/#/assistant', icons: [{src: '/pwa-192x192.png', sizes: '192x192'}]},
            {name: 'Камера', url: '/#/camera', icons: [{src: '/pwa-192x192.png', sizes: '192x192'}]},
            {name: 'Климат', url: '/#/climate', icons: [{src: '/pwa-192x192.png', sizes: '192x192'}]},
            {name: 'Поиск', url: '/#/search', icons: [{src: '/pwa-192x192.png', sizes: '192x192'}]},
          ],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Показ push-уведомлений: public/push-sw.js.
          importScripts: ['push-sw.js'],
          // Адреса API никогда не подменяются страницей приложения из кэша.
          navigateFallbackDenylist: [/^\/api\//, /^\/s\//],
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,svg,woff,woff2}'],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'recharts'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // В режиме разработки запросы к API уходят на локальный сервер (npm run server).
      proxy: {'/api': process.env.API_URL ?? 'http://127.0.0.1:5060'},
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
