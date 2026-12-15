import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { createApp, defaultWebDir } from './app.js';

try {
  await access(join(defaultWebDir, 'index.html')).catch(() => {
    throw new Error('前端尚未构建。请先执行 npm.cmd run web:build，也可直接执行 npm.cmd run web:start。');
  });
  const raw = process.env.PIXELGUARD_WEB_PORT ?? '3456';
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port > 65535) throw new Error('PIXELGUARD_WEB_PORT 必须是 0 至 65535 的整数。');
  const app = await createApp();
  try {
    const address = await app.listen({ host: '127.0.0.1', port });
    console.log('PixelGuard AI 质检平台已启动：' + address);
    const close = () => { void app.close().catch(() => { process.exitCode = 1; }); };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  } catch {
    await app.close();
    throw new Error('无法监听本机端口，请检查端口占用或更换 PIXELGUARD_WEB_PORT。');
  }
} catch (error) {
  const safeMessages = ['前端尚未构建。', 'PIXELGUARD_WEB_PORT', '无法监听本机端口'];
  const message = (error as Error).message;
  console.error(safeMessages.some((prefix) => message.startsWith(prefix)) ? message : '无法启动本机服务，请检查运行目录和锁目录。');
  process.exitCode = 1;
}
