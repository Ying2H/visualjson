import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ request }) => {
  const session = await request.get('/api/session');
  await request.post('/api/logout', { headers: { 'x-visualjson-token': (await session.json()).csrfToken }, data: {} });
});
async function selectPlace(page: Page, name: string) {
  await page.locator('.entry-list').getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}
async function menu(page: Page, address: string, item: string) {
  await page.getByRole('button', { name: `条件操作 ${address}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}
async function exportDocument(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出草稿', exact: true }).click();
  const stream = await (await download).createReadStream();
  let content = ''; for await (const chunk of stream!) content += chunk.toString();
  return JSON.parse(JSON.parse(content).text);
}

test('edits modular nested conditions, shows Lua wording, and round-trips through raw JSON', async ({ page }, testInfo) => {
  await page.goto('/'); await selectPlace(page, '月宫');
  await page.getByLabel('收集度百分比').fill('');
  await expect(page.getByLabel('收集度百分比')).toBeFocused();
  await expect(page.getByLabel('解锁条件预览')).toContainText('收集度必须');
  await page.getByLabel('收集度百分比').fill('350');
  await expect(page.getByLabel('解锁条件预览')).toContainText('环形山收集度达到350%且（装备有放大镜或显微镜）');
  const root = page.locator('.unlock-node[data-address="根"]');
  await root.locator(':scope > .unlock-children > .unlock-add').getByRole('button', { name: '+ 条件', exact: true }).click();
  const added = page.locator('.unlock-node[data-address="3"]');
  await added.getByLabel('条件物品').fill('透明珠子');
  await added.getByLabel('持有数量').fill('2');
  await expect(page.getByLabel('解锁条件预览')).toContainText('持有至少2个透明珠子');
  await added.getByLabel('条件类型').selectOption('use');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByLabel('解锁条件预览')).toContainText('使用透明珠子');
  await expect(added.getByLabel('持有数量')).toHaveCount(0);
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect(page.locator('.cm-content')).toContainText('"percent": 350');
  await page.getByRole('button', { name: '表单', exact: true }).click();
  await expect(page.getByLabel('收集度百分比')).toHaveValue('350');
  const document = await exportDocument(page);
  expect(document.records['月宫'].unlock.and[2]).toEqual({ type: 'use', item: '透明珠子' });
  expect(document.records['月宫'].cost).toBe(95);
  await expect(page.getByLabel('解锁条件预览')).toContainText('使用透明珠子');
  await page.screenshot({ path: testInfo.outputPath('unlock-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 500, height: 850 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('unlock-mobile.png'), fullPage: true });
});

test('retains original branches under text overrides and scopes group additions correctly', async ({ page }) => {
  await page.goto('/'); await selectPlace(page, 'UFO');
  await menu(page, '1', '补充条件');
  await page.getByLabel('补充条件', { exact: true }).fill('活动期间');
  await expect(page.getByLabel('解锁条件预览')).toContainText('（（装备有土钥匙或便携式土钥匙）且活动期间）或');
  await menu(page, '1', '文字替代');
  await page.getByLabel('文字替代', { exact: true }).fill('完成指定科研');
  await expect(page.getByLabel('解锁条件预览')).toContainText('（完成指定科研且活动期间）或（持有塔顶钥匙且小型UFO收集度达到200%）');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload(); await selectPlace(page, 'UFO');
  await page.getByRole('button', { name: '展开原条件（不参与展示）', exact: true }).click();
  await expect(page.getByLabel('条件物品').first()).toHaveValue('土钥匙');
  await page.getByRole('button', { name: '移除文字替代', exact: true }).click();
  await expect(page.getByLabel('解锁条件预览')).toContainText('装备有土钥匙或便携式土钥匙');
  const document = await exportDocument(page);
  expect(document.records.UFO.unlock.or[0].addition).toBe('活动期间');
  expect(document.records.UFO.unlock.or[0].or).toHaveLength(2);
  expect(document.records.UFO.unlock.or[0].text).toBeUndefined();
});

test('moves, copies and reorders real nested nodes instead of exposing JSON internals', async ({ page }) => {
  await page.goto('/'); await selectPlace(page, 'UFO');
  await menu(page, '1.1', '移到条件组…');
  await page.getByRole('dialog').getByLabel('目标条件组').selectOption('["or",1]');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.locator('.unlock-node[data-address="2.3"]').getByLabel('条件物品')).toHaveValue('土钥匙');
  await menu(page, '2.3', '上移');
  await expect(page.locator('.unlock-node[data-address="2.2"]').getByLabel('条件物品')).toHaveValue('土钥匙');
  await menu(page, '2.2', '移到条件组…');
  await page.getByRole('dialog').getByLabel('目标条件组').selectOption('["or",0]');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await menu(page, '1.2', '复制');
  const document = await exportDocument(page);
  expect(document.records.UFO.unlock.or[0].or.map((node: { item: string }) => node.item)).toEqual(['便携式土钥匙', '土钥匙', '土钥匙']);
  expect(document.records.UFO.unlock.or[1].and).toHaveLength(2);
});

test('requires confirmation to remove a group and never treats empty or invalid groups as no unlock', async ({ page }) => {
  await page.goto('/'); await selectPlace(page, '北月');
  await menu(page, '1', '删除条件');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('条件物品')).toHaveCount(2);
  await menu(page, '1', '删除条件');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await menu(page, '1', '删除条件');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByLabel('解锁条件预览')).toContainText('条件组至少需要');
  await expect(page.getByText('此组为空，请添加条件或删除整组。', { exact: true })).toBeVisible();
  await menu(page, '根', '设为无需解锁');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByRole('button', { name: '添加条件', exact: true })).toBeVisible();
  expect((await exportDocument(page)).records['北月'].unlock).toBeUndefined();
});

test('discards only the selected page and restores current online data without resurrecting an autosave', async ({ page }) => {
  let updated = false;
  await page.route('**/api/pages/locations', async (route) => {
    const response = await route.fetch(); const snapshot = await response.json();
    if (updated) { const value = JSON.parse(snapshot.text); value.records['地球'].cost += 17; snapshot.text = JSON.stringify(value); snapshot.revid += 1000; }
    await route.fulfill({ response, json: snapshot });
  });
  await page.goto('/');
  const onlineCost = await page.getByLabel('消耗', { exact: true }).inputValue();
  await page.getByRole('navigation').getByRole('button', { name: /^配方/ }).click();
  await page.getByLabel('产出数量').fill('4');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: '地点', exact: true }).click();
  await page.getByLabel('消耗', { exact: true }).fill(String(Number(onlineCost) + 5));
  await page.getByRole('button', { name: '放弃草稿', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue(String(Number(onlineCost) + 5));
  await page.getByRole('button', { name: '放弃草稿', exact: true }).click();
  updated = true;
  await page.getByRole('dialog').getByRole('button', { name: '放弃并重新读取', exact: true }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue(String(Number(onlineCost) + 17));
  await expect(page.getByText(/已放弃地点草稿/)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue(String(Number(onlineCost) + 17));
  await page.getByRole('navigation').getByRole('button', { name: /^配方/ }).click();
  await expect(page.getByLabel('产出数量')).toHaveValue('4');
});

test('keeps a draft when reading online data fails during discard', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('消耗', { exact: true }).fill('81');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.route('**/api/pages/locations', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'transport', message: '模拟断网' }) }));
  await page.getByRole('button', { name: '放弃草稿', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '放弃并重新读取', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('当前草稿已保留');
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('81');
});

test('does not discard a newer draft written by another tab during the online fetch', async ({ page, context }) => {
  await page.goto('/');
  await page.getByLabel('消耗', { exact: true }).fill('81');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  const other = await context.newPage(); await other.goto('/');
  await expect(other.getByLabel('消耗', { exact: true })).toHaveValue('81');
  let release!: () => void; let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fetched = new Promise<void>((resolve) => { started = resolve; });
  await page.route('**/api/pages/locations', async (route) => { const response = await route.fetch(); started(); await gate; await route.fulfill({ response }); });
  await page.getByRole('button', { name: '放弃草稿', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '放弃并重新读取', exact: true }).click();
  await fetched;
  await other.getByLabel('消耗', { exact: true }).fill('82');
  await expect(other.getByText('已暂存', { exact: true })).toBeVisible();
  release();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('其他标签页');
  await expect(other.getByLabel('消耗', { exact: true })).toHaveValue('82');
});
