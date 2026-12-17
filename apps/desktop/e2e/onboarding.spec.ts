import { expect, test } from '@playwright/test';
import { installEditorFixture } from './fixtures/editor';

test.beforeEach(async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort());
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort());
});

test('first-launch home tour steps forward/back, persists completion, and replays from settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const dialog = page.getByRole('dialog', { name: '欢迎使用 Ollaic' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('1 / 4');

  await dialog.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '创建或打开项目' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '创建或打开项目' })).toContainText('2 / 4');
  // Empty library renders the create button inside the empty state; spotlight should still attach.
  await expect(page.locator('.ollaic-onboarding-ring')).toBeVisible();

  await page.getByRole('button', { name: '上一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '欢迎使用 Ollaic' })).toBeVisible();

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置 AI 服务与运行环境' })).toBeVisible();

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '管理作品列表' })).toBeVisible();
  await expect(page.locator('.ollaic-onboarding-ring')).toBeVisible();
  await page.getByRole('button', { name: '开始创作', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: '新建项目', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Replay from AppSettingsDialog -> 常规设置
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByRole('button', { name: '常规设置', exact: true }).click();
  await page.getByRole('button', { name: '重新查看操作指引', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '欢迎使用 Ollaic' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('skipping home phase suppresses home while workspace tour navigates across views and assets', async ({
  page,
}) => {
  await installEditorFixture(page, { width: 1440, height: 900 }, 'draft', {
    onboardingCompleted: false,
  });
  await page.goto('/');

  await expect(page.getByRole('dialog', { name: '欢迎使用 Ollaic' })).toBeVisible();
  await page.getByRole('button', { name: '跳过', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole('button', { name: '新建项目', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Start from workflow URL (same as newly created project): Step 1 should switch to 剧本编辑.
  await page.goto('/#/editor/alpha?view=workflow');
  const step1 = page.getByRole('dialog', { name: '切换四大创作视图' });
  await expect(step1).toBeVisible();
  await expect(step1).toContainText('1 / 9');
  await expect(page).toHaveURL(/\/editor\/alpha$/);

  await step1.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '剧本编辑区' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha$/);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  const worldlineDialog = page.getByRole('dialog', { name: '场景关系图' });
  await expect(worldlineDialog).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\?view=worldline$/);
  // Step counter stays on a single line (never wraps "3 / 9" into two lines).
  const counterBox = await worldlineDialog.locator('.ollaic-onboarding-counter').boundingBox();
  expect(counterBox?.height).toBeLessThanOrEqual(24);
  // Spotlight targets the main stage immediately rather than flashing a small topbar tab.
  const worldlineRing = await page.locator('.ollaic-onboarding-ring').boundingBox();
  expect(worldlineRing?.height).toBeGreaterThan(300);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'AI 生产工作流' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\?view=workflow$/);
  const workflowRing = await page.locator('.ollaic-onboarding-ring').boundingBox();
  expect(workflowRing?.height).toBeGreaterThan(300);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'AI 创作助手与工作流指令' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Agent 面板' })).toBeVisible();
  await expect(page.locator('.ollaic-onboarding-ring')).toBeVisible();

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '资源库与素材管理' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\/assets$/);

  // Verify backward navigation crosses cleanly from assets back to workflow.
  await page.getByRole('button', { name: '上一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'AI 创作助手与工作流指令' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\?view=workflow$/);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '资源库与素材管理' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\/assets$/);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '角色档案与立绘库' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '角色档案与立绘库' })).toContainText('7 / 9');

  // Steps 8 and 9 highlight the shared topbar actions in place without a redundant route bounce.
  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '实时运行预览' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha\/assets$/);

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '打包发布与再次查看' })).toBeVisible();
  await page.getByRole('button', { name: '开始创作', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/editor\/alpha$/);

  await page.reload();
  await expect(page.getByLabel('当前场景文件')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Replay workspace tour from overflow menu (even while on workflow view, jumps back to 剧本编辑).
  await page.getByRole('navigation', { name: '工作区视图切换' }).getByRole('button', { name: '工作流', exact: true }).click();
  await expect(page).toHaveURL(/view=workflow/);
  await page.getByRole('button', { name: '文件与编辑操作' }).click();
  await page.getByRole('menuitem', { name: '操作指引', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '切换四大创作视图' })).toBeVisible();
  await expect(page).toHaveURL(/\/editor\/alpha$/);
  await page.getByRole('button', { name: '关闭引导' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('single-project home tour spotlights the continue card on step 4', async ({ page }) => {
  await installEditorFixture(page, { width: 1280, height: 800 }, 'draft', {
    onboardingCompleted: false,
  });
  await page.goto('/');

  const dialog = page.getByRole('dialog', { name: '欢迎使用 Ollaic' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '创建或打开项目' })).toBeVisible();
  await expect(page.locator('.ollaic-onboarding-ring')).toBeVisible();

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '配置 AI 服务与运行环境' })).toBeVisible();

  await page.getByRole('button', { name: '下一步', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '管理作品列表' })).toBeVisible();
  const heroRing = await page.locator('.ollaic-onboarding-ring').boundingBox();
  expect(heroRing?.height).toBeGreaterThan(100);
});

test('onboarding card stays within viewport bounds on narrow mobile screens', async ({ page }) => {
  await installEditorFixture(page, { width: 390, height: 844 }, 'draft', {
    onboardingCompleted: false,
  });
  await page.goto('/#/editor/alpha');

  const dialog = page.getByRole('dialog', { name: '切换四大创作视图' });
  await expect(dialog).toBeVisible();

  for (let step = 0; step < 9; step++) {
    const activeDialog = page.getByRole('dialog');
    await expect(activeDialog).toContainText(`${step + 1} / 9`);
    const box = await activeDialog.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(box.x).toBeGreaterThanOrEqual(8);
      expect(box.y).toBeGreaterThanOrEqual(8);
      expect(box.x + box.width).toBeLessThanOrEqual(390 - 8);
      expect(box.y + box.height).toBeLessThanOrEqual(844 - 8);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    if (step < 8) {
      await activeDialog.getByRole('button', { name: '下一步', exact: true }).click();
    } else {
      await activeDialog.getByRole('button', { name: '开始创作', exact: true }).click();
    }
  }
});
