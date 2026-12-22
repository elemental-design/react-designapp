import { chromium } from 'playwright';

export async function connectPlugin(
  token,
  {
    restart = false,
    browser: suppliedBrowser,
    page: suppliedPage,
    pluginName = process.env.FIGMA_PLUGIN_NAME || 'react-designapp live probe',
    onProgress = () => {},
  } = {},
) {
  const browser =
    suppliedBrowser ||
    (await chromium.connectOverCDP(process.env.FIGMA_CDP_URL || 'http://127.0.0.1:9222'));
  try {
    const pages = browser.contexts().flatMap((c) => c.pages());
    const page =
      suppliedPage ||
      pages.find((p) =>
        process.env.FIGMA_DRAFT_URL
          ? p.url().split('?')[0] === process.env.FIGMA_DRAFT_URL.split('?')[0]
          : p.url().includes('/design/'),
      );
    if (!page) throw Error('Open a disposable Figma Draft in the test-mode app');
    onProgress('Focusing the target Figma design…');
    await page.bringToFront();
    const modal = page.getByTestId('pluginModalWindow');
    if (restart && (await modal.isVisible())) {
      await modal.getByLabel('Close', { exact: true }).click();
      await modal.waitFor({ state: 'hidden' });
    }
    if (!(await modal.isVisible())) {
      onProgress(`Launching the registered plugin: ${pluginName}…`);
      const search = page.getByTestId('quick-actions-search-input');
      // Do not toggle an already-open Quick Actions dialog closed. Figma's
      // active native tab can change while the bridge is being built.
      for (let attempt = 0; attempt < 3; attempt++) {
        await page.bringToFront();
        if (!(await search.isVisible())) {
          if (attempt) await page.keyboard.press('Escape');
          await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
        }
        try {
          await search.waitFor({ state: 'visible', timeout: 3000 });
          break;
        } catch (error) {
          if (attempt === 2)
            throw Error('Figma Quick Actions did not open. Focus the design editor and retry.', {
              cause: error,
            });
        }
      }
      await search.fill(pluginName);
      const item = page.getByTestId('plugins-menu-item').filter({ hasText: pluginName });
      try {
        await item.waitFor({ state: 'visible', timeout: 8000 });
      } catch (error) {
        throw Error(
          `Registered development plugin "${pluginName}" was not found in Figma. Import its generated manifest once.`,
          { cause: error },
        );
      }
      await item.click();
    }
    onProgress('Filling the bridge token and connecting the live plugin automatically…');
    await connectUI(page, token);
    return { browser, page };
  } catch (error) {
    if (!suppliedBrowser) await browser.close();
    throw error;
  }
}

export async function connectUI(page, token) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      try {
        if (!(await frame.locator('#connect').isVisible())) continue;
        if (!(await frame.locator('#focus').isVisible())) {
          throw Error(
            'The registered plugin is the old HTTP probe. Import the generated live-plugin manifest.',
          );
        }
        await frame.locator('#token').fill(token, { timeout: 1500 });
        await frame.locator('#connect').click({ timeout: 1500 });
        return;
      } catch (error) {
        if (!frame.isDetached() && !String(error).includes('Frame was detached')) throw error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw Error('Live plugin UI missing');
}
