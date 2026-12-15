import { mkdir, mkdtemp, rename, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { assertAuthStatePath } from '../config.js';
import type { Config } from '../config.js';
import { withMeituPage } from './meitu-browser.js';

const instructions = '请在弹出的浏览器窗口中手动扫码登录美图设计室，并建议直接打开「AI 商品图」工作台确认已登录；完成后回到此终端按回车键保存登录态。';

export async function runMeituLogin(config: Config): Promise<void> {
  assertAuthStatePath(config.authStatePath);
  assertAuthStatePath(config.meituProfileDir);
  const directory = dirname(config.authStatePath);
  await mkdir(directory, { recursive: true });
  assertAuthStatePath(config.authStatePath);
  const entryUrl = new URL(config.meituEntryUrl);
  const temporaryDir = await mkdtemp(join(directory, '.meitu-login-'));
  const temporaryState = join(temporaryDir, 'meitu.json');
  let stage = '打开美图设计室';
  try {
    const workbench = await withMeituPage(config, entryUrl, true, undefined, async (page, context) => {
      await page.goto(entryUrl.href, { waitUntil: 'domcontentloaded' });
      stage = '等待终端确认并保存登录态';
      const terminal = createInterface({ input: stdin, output: stdout });
      const confirmation = new AbortController();
      terminal.once('close', () => confirmation.abort());
      terminal.once('SIGINT', () => confirmation.abort());
      try {
        await terminal.question(instructions + '\n', { signal: confirmation.signal });
      } finally {
        terminal.close();
      }
      const active = context.pages().filter((tab) => /^https?:/.test(tab.url())).at(-1);
      if (!active) throw new Error('没有可用的工作台页面。');
      const current = new URL(active.url());
      const saved = await context.storageState({ path: temporaryState, indexedDB: true });
      if (!saved.cookies.length && !saved.origins.length) throw new Error('浏览器登录态为空。');
      const path = current.pathname.replace(/\/(token|access_token|code|ticket)\/[^/]+/gi, '/$1/[REDACTED]')
        .replace(/\/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '/[REDACTED]');
      console.log('当前页面 ' + current.host + path);
      return current;
    });

    stage = '在新浏览器上下文中验证登录态';
    await withMeituPage({ ...config, meituUsePersistentProfile: false }, entryUrl, false, temporaryState,
      async (page, context) => {
        const loaded = await context.storageState({ indexedDB: true });
        if (!loaded.cookies.length && !loaded.origins.length) throw new Error('新上下文未加载登录态。');
        const response = await page.goto(workbench.href, { waitUntil: 'domcontentloaded' });
        if (response && !response.ok()) throw new Error('新浏览器上下文无法打开原页面。');
      });
    stage = '写入最终登录态文件';
    assertAuthStatePath(config.authStatePath);
    await rename(temporaryState, config.authStatePath);
    console.log('登录态已保存，并通过新浏览器上下文的读取验证。请运行 npm.cmd run real -- --case MT-01');
  } catch {
    // Playwright 的异常详情可能带认证跳转地址。终端仅打印失败阶段。
    throw new Error(`美图登录流程未完成（${stage}）。请确认浏览器已登录，再运行 npm.cmd run login。`);
  } finally {
    try {
      await unlink(temporaryState);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    } finally {
      await rmdir(temporaryDir);
    }
  }
}
