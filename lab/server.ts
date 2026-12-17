import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { labAssetFiles } from '../cases/lab-cases.js';
import { extendedReplay } from '../cases/extended-replay.js';

const labDir = fileURLToPath(new URL('./', import.meta.url));
const pngRoutes = labAssetFiles.map((file) => '/assets/' + file);

export async function startLabServer(): Promise<{ url: string; close: () => Promise<void> }> {
  // 固定路由只提供靶场文件，请求路径不参与本地文件寻址。
  const routes = new Map([
    ['/', {
      body: Buffer.from((await readFile(join(labDir, 'index.html'), 'utf8')).replace(
        '/* SCENARIO_ASSETS */ {}',
        JSON.stringify(Object.fromEntries(Object.entries(extendedReplay).map(([scenario, { file }]) => [scenario, '/assets/' + file]))),
      )),
      contentType: 'text/html; charset=utf-8',
    }],
    ...await Promise.all(pngRoutes.map(async (route) => [route, {
      body: await readFile(join(labDir, route.slice(1))),
      contentType: 'image/png',
    }] as const)),
  ]);
  const server = createServer((request, response) => {
    const pathname = request.url?.split('?')[0];
    const asset = routes.get(pathname === '/index.html' ? '/' : pathname ?? '');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    } else if (!asset) {
      response.writeHead(404).end();
    } else {
      response.writeHead(200, {
        'Content-Type': asset.contentType,
        'Content-Length': asset.body.length,
        'X-Content-Type-Options': 'nosniff',
      }).end(request.method === 'HEAD' ? undefined : asset.body);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  let closing: Promise<void> | undefined;
  return {
    url: 'http://127.0.0.1:' + (server.address() as import('node:net').AddressInfo).port,
    close: () => closing ??= new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
