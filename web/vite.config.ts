import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { labAssetFiles } from '../cases/lab-cases.js';

const root = fileURLToPath(new URL('./', import.meta.url));
const directory = fileURLToPath(new URL('../lab/assets/', import.meta.url));

function demoImages(assetDir: string): Plugin {
  return {
    name: 'pixelguard-demo-images',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split('?')[0];
        const name = labAssetFiles.find((item) => url === server.config.base + assetDir + '/' + item);
        if (!name || !['GET', 'HEAD'].includes(request.method ?? '')) return next();
        const image = readFileSync(resolve(directory, name));
        response.setHeader('Content-Type', 'image/png');
        response.setHeader('Content-Length', image.length);
        response.end(request.method === 'HEAD' ? undefined : image);
      });
    },
    generateBundle() {
      for (const name of labAssetFiles) {
        this.emitFile({ type: 'asset', fileName: assetDir + '/' + name, source: readFileSync(resolve(directory, name)) });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  const base = process.env.VITE_BASE_PATH || '/';
  const routerMode = process.env.VITE_ROUTER_MODE || 'browser';
  const apiMode = process.env.VITE_API_MODE || (mode === 'mock' ? 'mock' : 'http');
  return {
    root,
    base,
    envDir: false,
    publicDir: false,
    plugins: [react(), tailwindcss(), demoImages(routerMode === 'hash' ? 'lab-assets' : 'demo-assets')],
    define: {
      'import.meta.env.VITE_API_MODE': JSON.stringify(apiMode),
      'import.meta.env.VITE_ROUTER_MODE': JSON.stringify(routerMode),
    },
    server: {
      host: '127.0.0.1', port: 5174, strictPort: true,
      proxy: apiMode === 'mock' ? undefined : {
        '/api': {
          target: 'http://127.0.0.1:3456', changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (forwarded, original) => {
              // Only bridge the exact Vite origin. Foreign origins retain their header and fail backend validation.
              const host = original.headers.host;
              if (host && /^(?:127\.0\.0\.1|localhost):5174$/.test(host) && original.headers.origin === 'http://' + host) {
                forwarded.setHeader('Origin', 'http://127.0.0.1:3456');
              }
            });
          },
        },
      },
    },
    preview: { host: '127.0.0.1' },
    build: { outDir: resolve(root, '../dist/web'), emptyOutDir: true },
  };
});
