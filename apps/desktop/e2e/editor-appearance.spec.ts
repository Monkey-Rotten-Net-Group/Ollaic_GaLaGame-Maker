import { expect, test } from '@playwright/test';
import { openFlowBoard } from './fixtures/editor';

test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
});

for (const width of [390, 1100, 1280, 1440]) {
  test(`global navigation replaces the sidebar at ${width}px`, async ({ page }, testInfo) => {
    await openFlowBoard(page, { width, height: 900 }, 'draft');
    if (width < 640) await page.getByRole('button', { name: '收起 Agent 面板' }).click();
    const navigation = page.getByRole('navigation', { name: '工作区视图切换' });
    await expect(navigation.getByRole('button')).toHaveCount(4);
    await expect(page.locator('.ollaic-sidenav, .ollaic-avatar')).toHaveCount(0);
    const workspace = await page.locator('.ollaic-workspace').boundingBox();
    if (!workspace) throw new Error('Workspace is missing');
    expect(workspace.x).toBeLessThanOrEqual(18);
    expect(workspace.width).toBeGreaterThanOrEqual(width - 36);
    await expect(navigation.getByRole('button', { name: '工作流', exact: true })).toHaveAttribute('aria-current', 'page');
    await navigation.getByRole('button', { name: '资源库', exact: true }).click();
    await expect(page).toHaveURL(/\/editor\/alpha\/assets$/);
    await expect(navigation.getByRole('button', { name: '资源库', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await navigation.getByRole('button', { name: '剧本编辑', exact: true }).click();
    await expect(page).toHaveURL(/\/editor\/alpha$/);
    await expect(page.getByLabel('当前场景文件')).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath(`global-navigation-${width}.png`),
      animations: 'disabled',
    });
    await page
      .getByRole('button', { name: 'Ollaic GalGame Studio，返回首页', exact: true })
      .click();
    await expect(page).toHaveURL(/\/#\/$/);
  });
}

test('global navigation preserves the unsaved-edit confirmation', async ({ page }) => {
  await openFlowBoard(page, { width: 1440, height: 900 }, 'draft');
  await page.getByRole('button', { name: '文件与编辑操作' }).click();
  await page.getByRole('menuitemcheckbox', { name: '自动保存' }).uncheck();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '文件与编辑操作' }).click();
  await page.getByRole('menuitem', { name: '脚本源码', exact: true }).click();
  await page.getByLabel('WebGAL 脚本编辑器').fill('林夏:保留未保存的内容。;');
  await page
    .getByRole('navigation', { name: '工作区视图切换' })
    .getByRole('button', { name: '资源库', exact: true })
    .click();
  await expect(page.getByRole('alertdialog')).toContainText('有未保存的更改');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('WebGAL 脚本编辑器')).toHaveValue('林夏:保留未保存的内容。;');
  await page.getByRole('button', { name: 'Ollaic GalGame Studio，返回首页', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toContainText('有未保存的更改');
  await page.getByRole('button', { name: '直接离开', exact: true }).click();
  await expect(page).toHaveURL(/\/#\/$/);
});

test('scene selector and file menu remain keyboard accessible', async ({ page }) => {
  await openFlowBoard(page, { width: 1440, height: 900 }, 'draft');
  const scenes = page.getByRole('button', { name: '当前场景文件' });
  await scenes.click();
  await expect(page.getByRole('menuitem')).toHaveCount(2);
  await page.getByRole('menuitem', { name: /chapter2\.txt/ }).click();
  await expect(scenes).toContainText('chapter2.txt');
  await page.getByRole('button', { name: '文件与编辑操作' }).click();
  await expect(page.getByRole('menuitem', { name: '脚本源码' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
});

for (const width of [1100, 1280, 1440, 1599, 1600]) {
  test(`command search filters characters and content at ${width}px`, async ({
    page,
  }, testInfo) => {
    await openFlowBoard(page, { width, height: 900 }, 'draft');
    await page.getByRole('button', { name: '文件与编辑操作' }).click();
    await page.getByRole('menuitem', { name: '指令卡片', exact: true }).click();
    const search = page.getByRole('textbox', { name: '全局搜索', exact: true });
    await expect(search).toBeVisible();
    const commands = page.locator('[data-cmd-card]');
    await expect(commands).toHaveCount(1);
    await search.fill('林夏');
    await expect(commands).toHaveCount(1);
    await search.fill('没有这个人物');
    await expect(commands).toHaveCount(0);
    await search.fill('从这里开始');
    await expect(commands).toHaveCount(1);
    await search.clear();
    await expect(commands).toHaveCount(1);
    if (width === 1100 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`command-search-${width}.png`) });
    }
  });
}

test('editor toolbar labels stay on one line at desktop widths', async ({ page }, testInfo) => {
  await openFlowBoard(page, { width: 1280, height: 900 }, 'draft');
  await expect(page.locator('.ollaic-topbar')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [
    390, 768, 1024, 1099, 1100, 1101, 1279, 1280, 1440, 1599, 1600, 1799, 1800, 1920,
  ]) {
    await page.setViewportSize({ width, height: 900 });
    const wrappedLabels = await page.locator('.ollaic-topbar').evaluate((header) =>
      [...header.querySelectorAll('button span, .font-display-family, label span')]
        .filter((element) => {
          if (!element.getBoundingClientRect().width) return false;
          const range = document.createRange();
          range.selectNodeContents(element);
          const lineTops = new Set(
            [...range.getClientRects()].map((rect) => Math.round(rect.top)),
          );
          return lineTops.size > 1;
        })
        .map((element) => element.textContent),
    );
    expect(wrappedLabels, `Wrapped labels at ${width}px`).toEqual([]);
    const islands = await page.locator('.ollaic-topbar-start, .ollaic-topbar-end').evaluateAll((elements) =>
      elements
        .map((element) => element.getBoundingClientRect())
        .filter((bounds) => bounds.width > 0)
        .map((bounds) => ({ left: bounds.left, right: bounds.right })),
    );
    for (let index = 1; index < islands.length; index++) {
      expect(islands[index].left, `Toolbar overlap at ${width}px`).toBeGreaterThanOrEqual(
        islands[index - 1].right,
      );
    }
    expect(islands.length).toBeGreaterThan(0);
    expect(islands[islands.length - 1].right).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '绯樱酒红主题' }).click();
  const settings = page
    .getByRole('heading', { name: '编辑器设置' })
    .locator('..')
    .locator('..')
    .locator('..');
  await settings.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByLabel('AI 创作输入')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('editor-crimson-1440.png') });
});

test('assistant replies keep readable contrast across accent themes', async ({ page }) => {
  await openFlowBoard(page, { width: 1440, height: 900 }, 'draft');
  const input = page.getByLabel('AI 创作输入');
  await expect(input).toBeEnabled();
  const reply = page.locator('[data-message-role="assistant"]');
  await expect(reply).toHaveCount(0);
  await input.fill('/help');
  await input.press('Enter');
  await expect(reply).toBeVisible();
  await expect(reply).toContainText('/workflow');
  for (const appearance of ['light', 'dark']) {
    await page.evaluate((appearance) => {
      document.documentElement.classList.toggle('dark', appearance === 'dark');
    }, appearance);
    for (const seed of ['violet', 'crimson', 'teal', 'amber']) {
      await page.evaluate((seed) => {
        document.documentElement.dataset.seed = seed;
      }, seed);
      const contrast = await reply.evaluate((element) => {
        const style = getComputedStyle(element);
        const luminance = (color: string) => {
          const components = color.match(/[\d.]+/g);
          if (!components || components.length < 3) throw new Error(`Unsupported color: ${color}`);
          const channels = components
            .slice(0, 3)
            .map(Number)
            .map((value) => {
              const channel = value / 255;
              return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
            });
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        const foreground = luminance(style.color);
        const background = luminance(style.backgroundColor);
        return (
          (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
        );
      });
      expect(contrast, `Reply contrast for ${appearance}/${seed}`).toBeGreaterThanOrEqual(4.5);
    }
  }
});

for (const width of [390]) {
  test(`editor actions remain available in the overflow menu at ${width}px`, async ({ page }) => {
    await openFlowBoard(page, { width, height: 844 }, 'draft');
    await page.getByRole('button', { name: '文件与编辑操作' }).click();
    for (const name of [
      '撤销',
      '重做',
      '保存',
      '打开项目',
      '导入场景',
      '导出场景',
      '快照管理',
    ]) {
      await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '文件与编辑操作' }).click();
    await page.getByRole('menuitem', { name: '快照管理', exact: true }).click();
    await expect(page.getByRole('heading', { name: '历史版本' })).toBeVisible();
  });
}

for (const width of [1100, 1280, 1440, 1600]) {
  test(`common editor actions stay visible beside search at ${width}px`, async ({
    page,
  }, testInfo) => {
    await openFlowBoard(page, { width, height: 900 }, 'draft');
    const actions = page.getByRole('banner', { name: '编辑工具栏' });
    for (const name of ['撤销', '重做', '打包发布']) {
      await expect(actions.getByRole('button', { name, exact: true })).toBeInViewport();
    }
    await expect(page.getByRole('textbox', { name: '全局搜索', exact: true })).toBeInViewport();
    await actions.getByRole('button', { name: '文件与编辑操作' }).click();
    await page.getByRole('menuitem', { name: '保存', exact: true }).click();
    await expect(actions.getByRole('status')).toContainText('已保存');
    await expect(page.getByRole('textbox', { name: '全局搜索', exact: true })).toBeInViewport();
    await actions.getByRole('button', { name: '文件与编辑操作' }).click();
    for (const name of ['打开项目', '导入场景', '导出场景', '快照管理']) {
      await expect(page.getByRole('menuitem', { name, exact: true })).toBeVisible();
    }
    await expect(page.getByRole('menuitem', { name: '撤销', exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toBeHidden();
    if (width === 1100 || width === 1440) {
      await page.screenshot({ path: testInfo.outputPath(`toolbar-common-actions-${width}.png`) });
      await page.locator('.ollaic-topbar').screenshot({
        path: testInfo.outputPath(`toolbar-header-${width}.png`),
      });
    }
  });
}

test('settings stay inside narrow and short windows', async ({ page }, testInfo) => {
  await openFlowBoard(page, { width: 390, height: 600 }, 'draft');
  await page.evaluate(() => {
    const runtime = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__;
    const originalInvoke = runtime.invoke.bind(runtime);
    runtime.invoke = async (command, args) => {
      const option = {
        value: 'test',
        label: 'Test provider',
        defaultModel: 'test-model',
        models: ['test-model'],
        defaultBaseUrl: '',
        baseUrlPlaceholder: '',
        needsBaseUrl: false,
        requiresApiKey: false,
      };
      if (command === 'list_ai_providers') {
        return { chat: [option], image: [option], tts: [option], video: [option] };
      }
      if (/^get_ai.*config$/.test(command)) {
        return { provider: 'test', model: 'test-model', api_key: '', base_url: '' };
      }
      return originalInvoke(command, args);
    };
  });
  await page.getByRole('button', { name: '设置', exact: true }).click();
  const appSettings = page.locator('div.bg-card').filter({
    has: page.getByRole('heading', { name: '编辑器设置', exact: true }),
  });
  const expectFits = async (panel: typeof appSettings) => {
    const bounds = await panel.boundingBox();
    if (!bounds) throw new Error('Settings panel is not visible');
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(600);
    expect(
      await panel.evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBeLessThanOrEqual(1);
  };
  await expectFits(appSettings);
  await expect(appSettings.getByRole('button', { name: '保存', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('app-settings-narrow.png') });
  await appSettings.getByRole('button', { name: 'AI 模型服务', exact: true }).click();
  const aiSettings = appSettings;
  await expect(aiSettings.getByRole('button', { name: '测试连接' })).toBeVisible();
  await expectFits(aiSettings);
  await expect(aiSettings.getByRole('button', { name: '保存', exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('ai-settings-narrow.png') });
});
