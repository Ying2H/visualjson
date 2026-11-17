import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.beforeEach(async ({ request }) => {
  const session = await request.get('/api/session');
  await request.post('/api/logout', { headers: { 'x-visualjson-token': (await session.json()).csrfToken }, data: {} });
});
async function fishing(page: Page) {
  await page.goto('/');
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^钓鱼(?: |$)/ }).click();
  await expect(page.getByRole('group', { name: '钓鱼数据分类' })).toBeVisible();
}
async function section(page: Page, name: '钓场' | '分解') { await page.getByRole('group', { name: '钓鱼数据分类' }).getByRole('button', { name, exact: true }).click(); }
async function exported(page: Page) {
  const promise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出草稿', exact: true }).click();
  const download = await promise;
  const stream = await download.createReadStream();
  let text = ''; for await (const chunk of stream!) text += chunk.toString();
  expect(text).not.toMatch(/password|csrfToken|serialized|Cookie/);
  const draft = JSON.parse(text);
  expect(draft.id).toBe('fishing');
  return JSON.parse(draft.text);
}
async function login(page: Page) {
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByLabel('用户名', { exact: true }).fill('FishingDemo');
  await page.getByLabel('密码', { exact: true }).fill('offline-only');
  await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: 'FishingDemo', exact: true })).toBeVisible();
}

test('preserves all eight baits, mixed acquisition routes and WUM through drafts and export', async ({ page }) => {
  await fishing(page);
  await page.getByRole('button', { name: '月饼钓场', exact: true }).click();
  await expect(page.getByLabel('取得方式 1', { exact: true })).toHaveValue('branch');
  await page.locator('.fishing-baits summary').click();
  await expect(page.locator('.fishing-bait-row')).toHaveCount(8);
  await expect(page.getByLabel('钓获 1 对应饵 8', { exact: true })).toHaveValue('蜂蜜月饼');
  await page.getByLabel('取得方式 1', { exact: true }).selectOption('both');
  await page.getByLabel('钓获 1 对应饵 1', { exact: true }).fill('莲蓉月饼（测试）');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^钓鱼(?: |$)/ }).click();
  await page.getByRole('button', { name: '月饼钓场', exact: true }).click();
  await expect(page.getByLabel('取得方式 1', { exact: true })).toHaveValue('both');
  await page.locator('.fishing-baits summary').click();
  await expect(page.getByLabel('钓获 1 对应饵 1', { exact: true })).toHaveValue('莲蓉月饼（测试）');
  const value = await exported(page);
  expect(value.grounds.月饼钓场[0].smallToBigBaits).toHaveLength(8);
  expect(value.grounds.月饼钓场[0].ordinaryCatch).toBe(true);
  await page.getByRole('button', { name: '云海钓场', exact: true }).click();
  await expect(page.getByLabel('钓获类别 3', { exact: true })).toHaveValue('wum');
  expect(value.grounds.云海钓场[2].rewardType).toBe('wum');
  expect(value.grounds.云海钓场[2].smallToBigBaits).toEqual(['大气能量']);
  await page.setViewportSize({ width: 500, height: 850 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator('.fishing-list').evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
});

test('edits unknown probability and omitted/null/fuzzy quantities without inventing values', async ({ page }) => {
  await fishing(page); await section(page, '分解');
  await page.getByRole('button', { name: '海鳅', exact: true }).click();
  await expect(page.getByLabel('分解百分比 3', { exact: true })).toHaveValue('48');
  await expect(page.getByLabel('产物类别 3', { exact: true })).toHaveValue('currency');
  await page.getByLabel('分解概率状态 1', { exact: true }).selectOption('unknown');
  await page.getByLabel('最小数量 1形式', { exact: true }).selectOption('null');
  await page.getByLabel('最大数量 1', { exact: true }).fill('>10');
  await page.getByLabel('最小数量 2', { exact: true }).fill('0');
  await page.getByLabel('最大数量 2形式', { exact: true }).selectOption('omit');
  await expect(page.locator('.validation-details')).toHaveCount(0);
  await expect(page.getByLabel('分解概率合计')).toContainText('50%（含未知项）');
  const value = await exported(page);
  expect(value.disassembly.海鳅[0].probability).toBeUndefined();
  expect(value.disassembly.海鳅[0].minQuantity).toBeNull();
  expect(value.disassembly.海鳅[0].maxQuantity).toBe('>10');
  expect(value.disassembly.海鳅[1].minQuantity).toBe(0);
  expect(value.disassembly.海鳅[1].maxQuantity).toBeUndefined();
  expect(value.disassembly.海鳅[2].probability).toBe(0.48);
});

test('explicit no-output conversion removes only forbidden name/quantity fields and keeps its probability', async ({ page }) => {
  await fishing(page); await section(page, '分解');
  await page.getByRole('button', { name: '海鳅', exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByLabel('产物类别 2', { exact: true }).selectOption('none');
  await expect(page.getByLabel('产物名称 2', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('最小数量 2形式', { exact: true })).toHaveCount(0);
  const value = await exported(page);
  expect(value.disassembly.海鳅[1]).toEqual({ rewardType: 'none', probabilityStatus: 'known', probability: 0.02 });
  expect(value.disassembly.海鳅[0].item).toBe('鱼骨头');
});

test('create/copy/rename/delete operate only on the selected fishing section', async ({ page }) => {
  await fishing(page);
  await page.getByRole('button', { name: '新增条目', exact: true }).click();
  await page.getByRole('dialog').getByLabel('名称', { exact: true }).fill('海鳅');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await page.getByRole('button', { name: '添加钓获', exact: true }).click();
  await page.getByLabel('钓获名称 1', { exact: true }).fill('河神');
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByRole('heading', { name: '海鳅（副本）', exact: true })).toBeVisible();
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '改名', exact: true }).click();
  await page.getByRole('dialog').getByLabel('名称', { exact: true }).fill('临时钓场');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await section(page, '分解');
  await page.getByRole('button', { name: '海鳅', exact: true }).click();
  await expect(page.getByLabel('产物名称 1', { exact: true })).toHaveValue('鱼骨头');
  const value = await exported(page);
  expect(value.grounds.海鳅).toEqual([{ item: '河神' }]);
  expect(value.grounds.临时钓场).toBeUndefined();
  expect(value.disassembly.海鳅).toHaveLength(3);
});

test('invalid complete pool totals block publication and retain the editable draft', async ({ page }) => {
  await fishing(page); await login(page); await section(page, '分解');
  await page.getByRole('button', { name: '海鳅', exact: true }).click();
  await page.getByLabel('分解百分比 1', { exact: true }).fill('90');
  await expect(page.locator('.validation-details')).toContainText('数据需要检查');
  let writes = 0;
  await page.route('**/api/publish', async (route) => { writes++; await route.abort(); });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布结果' })).toContainText('100%');
  expect(writes).toBe(0);
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByLabel('分解百分比 1', { exact: true })).toHaveValue('90');
});

test('fishing draft discard restores only fishing and keeps other page drafts', async ({ page }) => {
  await fishing(page);
  await page.getByLabel('钓获名称 1', { exact: true }).fill('本地钓获');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^地点(?: |$)/ }).click();
  await page.getByLabel('消耗', { exact: true }).fill('81');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^钓鱼(?: |$)/ }).click();
  await page.getByRole('button', { name: '放弃草稿', exact: true }).click();
  await page.getByRole('button', { name: '放弃并重新读取', exact: true }).click();
  await expect(page.getByLabel('钓获名称 1', { exact: true })).toHaveValue('海鳅');
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^地点(?: |$)/ }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('81');
});

test('previews a diff and publishes the sixth JSON only to the offline adapter', async ({ page }) => {
  await fishing(page); await login(page); await section(page, '分解');
  await page.getByRole('button', { name: '海鳅', exact: true }).click();
  await page.getByLabel('最小数量 1', { exact: true }).fill('2');
  const requests: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith('/api/publish')) requests.push(request.postDataJSON().id); });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布 · 钓鱼' })).toBeVisible();
  await expect(page.locator('.cm-mergeView')).toBeVisible();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布结果' })).toContainText('已发布 · 修订');
  expect(requests).toEqual(['fishing']);
});

test('renders the captured published fishing JSON including every ground and pool', async ({ page }) => {
  const fixture = JSON.parse(readFileSync('tests/fixtures/fishing.json', 'utf8'));
  await page.route('**/api/pages/fishing', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), text: fixture.text } });
  });
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await fishing(page);
  await expect(page.locator('.validation-details')).toHaveCount(0);
  const data = JSON.parse(fixture.text);
  for (const [name, catches] of Object.entries(data.grounds)) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.fishing-row')).toHaveCount((catches as unknown[]).length);
  }
  await section(page, '分解');
  for (const [name, products] of Object.entries(data.disassembly)) {
    await page.locator('.entry-list').getByRole('button', { name, exact: true }).click();
    await expect(page.locator('.fishing-row')).toHaveCount((products as unknown[]).length);
    await expect(page.getByLabel('分解概率合计')).toContainText('100%');
  }
  expect(errors).toEqual([]);
});

test('keeps invalid fishing JSON recoverable with its last valid form after reload', async ({ page }) => {
  await fishing(page);
  await page.getByLabel('钓获名称 1', { exact: true }).fill('暂存钓获');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await page.locator('.cm-content').fill('{unfinished');
  await expect(page.getByRole('alert')).toContainText('JSON 语法错误');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: /^钓鱼(?: |$)/ }).click();
  await expect(page.getByLabel('钓获名称 1', { exact: true })).toHaveValue('暂存钓获');
  await expect(page.getByLabel('钓获名称 1', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('{unfinished');
});

test('requires manual choice for concurrent catch-array edits and preserves drafts on a revision race', async ({ page }) => {
  await fishing(page); await login(page);
  await page.getByLabel('钓获名称 1', { exact: true }).fill('我的钓获');
  await page.route('**/api/pages/fishing', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const value = JSON.parse(snapshot.text); value.grounds.海洋钓场[0].item = '线上钓获';
    await route.fulfill({ response, json: { ...snapshot, revid: snapshot.revid + 10, text: JSON.stringify(value, null, 2) } });
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布 · 钓鱼' })).toBeVisible();
  await expect(page.getByRole('button', { name: '确认发布', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: /我的修改/ }).click();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布结果' })).toContainText('演示修订冲突');
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByLabel('钓获名称 1', { exact: true })).toHaveValue('我的钓获');
});
