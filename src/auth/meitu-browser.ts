import { chromium } from 'playwright';
import type { BrowserContext, Page } from 'playwright';
import { assertAuthStatePath } from '../config.js';
import type { Config } from '../config.js';

export async function withMeituPage<T>(
  config: Config, entryUrl: URL, headed: boolean, storageState: string | undefined,
  run: (page: Page, context: BrowserContext) => Promise<T>,
): Promise<T> {
  const local = entryUrl.hostname === '127.0.0.1' || entryUrl.hostname === 'localhost' || entryUrl.hostname === '[::1]';
  const options = { serviceWorkers: local ? 'block' as const : 'allow' as const };
  const open = async (context: BrowserContext) => {
    try {
      if (local) {
        await context.route(/^https?:\/\//, (route) => (
          new URL(route.request().url()).origin === entryUrl.origin ? route.continue() : route.abort()
        ));
      }
      const page = context.pages()[0] ?? await context.newPage();
      try {
        return await run(page, context);
      } finally {
        await page.close();
      }
    } finally {
      await context.close();
    }
  };

  if (config.meituUsePersistentProfile) {
    assertAuthStatePath(config.meituProfileDir);
    return open(await chromium.launchPersistentContext(config.meituProfileDir, { ...options, headless: !headed }));
  }

  const browser = await chromium.launch({ headless: !headed });
  try {
    if (storageState) assertAuthStatePath(storageState);
    return await open(await browser.newContext({ ...options, storageState }));
  } finally {
    await browser.close();
  }
}
