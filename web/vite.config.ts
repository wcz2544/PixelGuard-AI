import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const root = fileURLToPath(new URL('./', import.meta.url));
const names = ['input.png', 'good.png', 'bad-anatomy.png', 'ref-scene.png'];
const directory = fileURLToPath(new URL('../lab/assets/', import.meta.url));

function demoImages(): Plugin {
  return {
    name: 'pixelguard-demo-images',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const url = request.url?.split('?')[0];
        const name = names.find((item) => url === '/demo-assets/' + item);
        if (!name || !['GET', 'HEAD'].includes(request.method ?? '')) return next();
        const image = readFileSync(resolve(directory, name));
        response.setHeader('Content-Type', 'image/png');
        response.setHeader('Content-Length', image.length);
        response.end(request.method === 'HEAD' ? undefined : image);
      });
    },
    generateBundle() {
      for (const name of names) {
        this.emitFile({ type: 'asset', fileName: 'demo-assets/' + name, source: readFileSync(resolve(directory, name)) });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  root,
  envDir: false,
  publicDir: false,
  plugins: [react(), tailwindcss(), demoImages()],
  define: { 'import.meta.env.VITE_API_MODE': JSON.stringify(mode === 'mock' ? 'mock' : 'http') },
  server: {
    host: '127.0.0.1', port: 5174, strictPort: true,
    proxy: mode === 'mock' ? undefined : {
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
}));
