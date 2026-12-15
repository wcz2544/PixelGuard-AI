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

export default defineConfig({
  root,
  envDir: false,
  publicDir: false,
  plugins: [react(), tailwindcss(), demoImages()],
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
  preview: { host: '127.0.0.1' },
  build: { outDir: resolve(root, '../dist/web'), emptyOutDir: true },
});
