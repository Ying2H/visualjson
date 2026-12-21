import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.beforeEach(async ({ request }) => {
  const session = await request.get('/api/session');
  await request.post('/api/logout', { headers: { 'x-visualjson-token': (await session.json()).csrfToken }, data: {} });
});

test('edits all five domain forms, recovers drafts and exports no credentials', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  await page.getByLabel('消耗', { exact: true }).fill('80');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('80');
  await page.getByRole('navigation', { name: '数据页面' }).getByRole('button', { name: '配方', exact: true }).click();
  await expect(page.getByLabel('产出数量')).toHaveValue('3');
  await page.getByLabel('产出数量').fill('');
  await page.getByLabel('产出数量').fill('4');
  await expect(page.getByLabel('材料 1', { exact: true })).toHaveValue('氢原子');
  await page.getByRole('button', { name: '十万伏特刺激器', exact: true }).click();
  await expect(page.getByText('需持有，不消耗', { exact: true })).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: '掉落', exact: true }).click();
  await expect(page.getByLabel('百分比（%）')).toHaveValue('25');
  await page.getByLabel('百分比（%）').fill('29');
  await page.getByRole('navigation').getByRole('button', { name: '物品信息', exact: true }).click();
  await expect(page.getByLabel('收集度 10000', { exact: true })).toBeVisible();
  await page.getByRole('navigation').getByRole('button', { name: 'SB洪', exact: true }).click();
  await expect(page.getByLabel('可购买状态')).toHaveValue('能');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出草稿' }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toMatch(/visualjson-draft\.json$/);
  const stream = await exported.createReadStream();
  let data = ''; for await (const chunk of stream!) data += chunk.toString();
  expect(data).not.toMatch(/password|csrfToken|serialized|Cookie/);
});

test('can create, copy, rename and delete only local records', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '新增条目', exact: true }).click();
  await page.getByRole('dialog').getByLabel('名称', { exact: true }).fill('新地点');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByRole('heading', { name: '新地点', exact: true })).toBeVisible();
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByRole('heading', { name: '新地点（副本）', exact: true })).toBeVisible();
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '改名', exact: true }).click();
  await page.getByRole('dialog').getByLabel('名称', { exact: true }).fill('另一地点');
  await page.getByRole('dialog').getByRole('button', { name: '确定', exact: true }).click();
  await expect(page.getByRole('heading', { name: '另一地点', exact: true })).toBeVisible();
  await page.locator('.more-menu summary').click();
  await page.getByRole('button', { name: '删除', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  await expect(page.getByRole('button', { name: '另一地点', exact: true })).toHaveCount(0);
});

test('logs in locally, previews diff, and publishes only to the offline adapter', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByLabel('用户名', { exact: true }).fill('DemoUser');
  await page.getByLabel('密码', { exact: true }).fill('not-a-real-password');
  await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: 'DemoUser', exact: true })).toBeVisible();
  await page.getByLabel('消耗', { exact: true }).fill('90');
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布 · 地点' })).toBeVisible();
  await expect(page.locator('.cm-mergeView')).toBeVisible();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布结果' })).toBeVisible();
  await expect(page.getByText(/已发布 · 修订/)).toBeVisible();
});

test('warns instead of overwriting drafts from another tab', async ({ page, context }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  const other = await context.newPage(); await other.goto('/');
  await expect(other.getByLabel('消耗', { exact: true })).toBeVisible();
  await page.getByLabel('消耗', { exact: true }).fill('82');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await expect(other.getByText('其他标签页已更新草稿。请先导出当前内容，再', { exact: false })).toBeVisible();
  await expect(other.getByLabel('消耗', { exact: true })).toBeDisabled();
});

test('keeps the last valid form when raw JSON is temporarily invalid', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByLabel('消耗', { exact: true })).toBeVisible();
  await page.getByLabel('消耗', { exact: true }).fill('83');
  await page.getByRole('button', { name: 'JSON', exact: true }).click();
  const source = page.locator('.cm-content');
  await expect(source).toBeVisible();
  await source.fill('{invalid');
  await expect(page.getByRole('alert')).toContainText('JSON 语法错误');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('83');
  await expect(page.getByLabel('消耗', { exact: true })).toBeDisabled();
});

test('shows modular nested conditions and keeps the layout compact', async ({ page }, testInfo) => {
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '月宫', exact: true }).click();
  await expect(page.getByLabel('解锁条件编辑器')).toBeVisible();
  await expect(page.getByLabel('条件物品').first()).toHaveValue('环形山');
  await expect(page.getByLabel('解锁条件预览')).toContainText('环形山收集度达到300%');
  await page.screenshot({ path: testInfo.outputPath('desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 500, height: 850 });
  await expect(page.getByLabel('消耗', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('offers manual conflict resolution and preserves the draft if a new revision races publication', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByLabel('消耗', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByLabel('用户名', { exact: true }).fill('ConflictUser');
  await page.getByLabel('密码', { exact: true }).fill('demo-only');
  await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByRole('button', { name: 'ConflictUser', exact: true })).toBeVisible();
  await page.getByLabel('消耗', { exact: true }).fill('84');
  await page.route('**/api/pages/locations', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const value = JSON.parse(snapshot.text); value.records['地球'].cost = 99;
    await route.fulfill({ response, json: { ...snapshot, text: JSON.stringify(value, null, 2), revid: snapshot.revid + 10 } });
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByRole('button', { name: '确认发布', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: /我的修改/ }).click();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '发布结果' })).toBeVisible();
  await expect(page.getByText('演示修订冲突', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '完成', exact: true }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('84');
});

test('syncs all pages, silently merges independent edits and lets conflicts be resolved locally', async ({ page, request }) => {
  await page.goto('/');
  const sync = page.getByRole('button', { name: '同步', exact: true });
  await expect(sync).toBeEnabled();
  const tabs = page.getByRole('navigation', { name: '数据页面' });
  await page.getByLabel('消耗', { exact: true }).fill('111');
  await tabs.getByRole('button', { name: '物品信息', exact: true }).click();
  const description = page.getByRole('textbox', { name: '收集度 100', exact: true });
  await description.fill('本地草稿的描述');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();

  const locations = await (await request.get('/api/pages/locations')).json();
  const items = await (await request.get('/api/pages/items')).json();
  const onlineLocations = JSON.parse(locations.text);
  onlineLocations.records['地球'].hours = 12;
  const onlineItems = JSON.parse(items.text);
  onlineItems.records['淡水']['100'] = '线上更新的描述';
  onlineItems.records['淡水']['300'] = '线上新增档位';
  const locationRevision = locations.revid + 200;
  const itemRevision = items.revid + 300;
  await page.route('**/api/pages/locations', (route) => route.fulfill({ json: { ...locations, text: JSON.stringify(onlineLocations), revid: locationRevision } }));
  await page.route('**/api/pages/items', (route) => route.fulfill({ json: { ...items, text: JSON.stringify(onlineItems), revid: itemRevision } }));
  const reads: string[] = [];
  page.on('request', (entry) => {
    const id = new URL(entry.url()).pathname.match(/^\/api\/pages\/([^/]+)$/)?.[1];
    if (entry.method() === 'GET' && id) reads.push(id);
  });

  await sync.click();
  const problem = page.getByRole('list', { name: '同步待处理' });
  await expect(problem).toContainText('1 处冲突需要处理');
  expect(reads.sort()).toEqual(['drops', 'fishing', 'items', 'locations', 'recipes', 'shops']);
  await expect(description).toHaveValue('本地草稿的描述');
  await expect(page.getByRole('link', { name: `基准修订 ${items.revid}`, exact: true })).toBeVisible();
  await tabs.getByRole('button', { name: /^地点/ }).click();
  await expect(page.getByLabel('消耗', { exact: true })).toHaveValue('111');
  await expect(page.getByLabel('时间（小时）', { exact: true })).toHaveValue('12');
  await expect(page.getByRole('link', { name: `基准修订 ${locationRevision}`, exact: true })).toBeVisible();

  const open = problem.getByRole('button', { name: '处理物品信息冲突' });
  await open.click();
  const review = page.getByRole('dialog', { name: '同步冲突 · 物品信息' });
  const apply = review.getByRole('button', { name: '应用到本地草稿' });
  await expect(apply).toBeDisabled();
  await review.getByRole('button', { name: '稍后处理' }).click();
  await expect(description).toHaveValue('本地草稿的描述');
  await description.fill('更新后的本地草稿');
  await open.click();
  await review.getByRole('button', { name: /我的修改/ }).click();
  await apply.click();
  await expect(review.getByRole('alert')).toHaveText('草稿已变化，请重新同步');
  await review.getByRole('button', { name: '稍后处理' }).click();
  await expect(description).toHaveValue('更新后的本地草稿');
  await sync.click();
  await open.click();
  await review.getByRole('button', { name: /我的修改/ }).click();
  await apply.click();
  await expect(problem).toHaveCount(0);
  await expect(page.getByRole('link', { name: `基准修订 ${itemRevision}`, exact: true })).toBeVisible();
  await expect(description).toHaveValue('更新后的本地草稿');
  await expect(page.getByRole('textbox', { name: '收集度 300', exact: true })).toHaveValue('线上新增档位');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  expect((await (await request.get('/api/pages/items')).json()).text).toBe(items.text);
});

test('automatically syncs an existing draft on the first load after a local service restart', async ({ page, request }) => {
  await page.goto('/');
  const sync = page.getByRole('button', { name: '同步', exact: true });
  await expect(sync).toBeEnabled();
  const cost = page.getByLabel('消耗', { exact: true });
  const hours = page.getByLabel('时间（小时）', { exact: true });
  await cost.fill('112');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  const originalHours = await hours.inputValue();
  const snapshot = await (await request.get('/api/pages/locations')).json();
  const updated = JSON.parse(snapshot.text);
  updated.records['地球'].hours = 14;
  await page.route('**/api/pages/locations', (route) => route.fulfill({ json: { ...snapshot, text: JSON.stringify(updated), revid: snapshot.revid + 400 } }));

  await page.reload();
  await expect(sync).toBeEnabled();
  await expect(hours).toHaveValue(originalHours);
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), instanceId: 'restarted-local-server' } });
  });
  await page.reload();
  await expect(hours).toHaveValue('14');
  await expect(cost).toHaveValue('112');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `基准修订 ${snapshot.revid + 400}`, exact: true })).toBeVisible();
});

test('keeps optional location fields selected while clearing and replacing zero', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '地球', exact: true })).toBeVisible();
  for (const label of ['距离', '经验']) {
    await page.getByRole('button', { name: `移除${label}`, exact: true }).click();
    await page.getByRole('button', { name: `+ ${label}`, exact: true }).click();
    const field = page.getByLabel(label, { exact: true });
    await expect(field).toHaveValue('0');
    await field.fill('');
    await expect(field).toBeVisible();
    await expect(field).toBeFocused();
    await expect(page.getByRole('button', { name: `+ ${label}`, exact: true })).toHaveCount(0);
    await field.fill('12');
    await expect(field).toHaveValue('12');
  }
  await page.getByLabel('距离', { exact: true }).fill('');
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('距离', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: '+ 距离', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '移除距离', exact: true }).click();
  await expect(page.getByLabel('距离', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '+ 距离', exact: true })).toBeVisible();
  await expect(page.getByLabel('经验', { exact: true })).toHaveValue('12');
});

test('edits and restores literal drop quantities in both columns', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: '掉落', exact: true }).click();
  const row = page.locator('.drop-row').first();
  await row.getByLabel('最小数量', { exact: true }).fill('约 1 个');
  await row.getByLabel('最大数量', { exact: true }).fill('>10');
  await expect(page.locator('.validation-details')).toHaveCount(0);
  await expect(page.getByText('已暂存', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('navigation').getByRole('button', { name: '掉落', exact: true }).click();
  await expect(row.getByLabel('最小数量', { exact: true })).toHaveValue('约 1 个');
  await expect(row.getByLabel('最大数量', { exact: true })).toHaveValue('>10');
  const secondRow = page.locator('.drop-row').nth(1);
  await secondRow.getByLabel('最小数量', { exact: true }).fill('001');
  await secondRow.getByLabel('最大数量', { exact: true }).fill('3');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出草稿', exact: true }).click();
  const stream = await (await download).createReadStream();
  let content = ''; for await (const chunk of stream!) content += chunk.toString();
  const exported = JSON.parse(JSON.parse(content).text);
  expect(exported.pools[0].drops[0]).toMatchObject({ minQuantity: '约 1 个', maxQuantity: '>10' });
  expect(exported.pools[0].drops[1]).toMatchObject({ minQuantity: '001', maxQuantity: 3 });
});

test('shows dense one-line drop rows with horizontal scrolling on narrow screens', async ({ page }, testInfo) => {
  await page.route('**/api/pages/drops', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    const value = JSON.parse(snapshot.text);
    value.pools[0].drops = Array.from({ length: 20 }, (_, index) => ({ item: `物品 ${index + 1}`, probabilityStatus: 'known', probability: 0.25, minQuantity: index === 0 ? '未知' : 0, maxQuantity: 3, note: `备注 ${index + 1}` }));
    await route.fulfill({ response, json: { ...snapshot, text: JSON.stringify(value, null, 2) } });
  });
  await page.goto('/');
  await page.getByRole('navigation').getByRole('button', { name: '掉落', exact: true }).click();
  await expect(page.locator('.drop-row')).toHaveCount(20);
  const dimensions = await page.locator('.drop-row').first().evaluate((row) => {
    const controls = [...row.querySelectorAll('input, select, button')].map((control) => control.getBoundingClientRect());
    return { height: row.getBoundingClientRect().height, topDifference: Math.max(...controls.map((control) => control.top)) - Math.min(...controls.map((control) => control.top)) };
  });
  expect(dimensions.height).toBeLessThanOrEqual(42);
  expect(dimensions.topDifference).toBeLessThanOrEqual(1);
  const visibleRows = await page.locator('.drop-row').evaluateAll((rows) => {
    const viewport = document.querySelector('.editor-content')!.getBoundingClientRect();
    return rows.filter((row) => { const bounds = row.getBoundingClientRect(); return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom; }).length;
  });
  expect(visibleRows).toBeGreaterThanOrEqual(10);
  await page.screenshot({ path: testInfo.outputPath('drops-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 500, height: 850 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(await page.locator('.drop-list').evaluate((table) => table.scrollWidth > table.clientWidth)).toBe(true);
  const narrowRow = await page.locator('.drop-row').first().boundingBox();
  expect(narrowRow!.height).toBeLessThanOrEqual(42);
  await page.locator('.drop-list').evaluate((table) => { table.scrollLeft = table.scrollWidth; });
  await expect(page.locator('.drop-row').first().getByLabel('备注', { exact: true })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('drops-mobile.png'), fullPage: true });
});

test('loads migrated v2 locations without exposing obsolete entry equipment fields', async ({ page }) => {
  const text = readFileSync(new URL('../../lua/simulation/locations-v2.json', import.meta.url), 'utf8');
  await page.route('**/api/pages/locations', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), text } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '北月', exact: true }).click();
  await expect(page.getByRole('heading', { name: '北月', exact: true })).toBeVisible();
  await expect(page.locator('.validation-details')).toHaveCount(0);
  await expect(page.getByText('进入装备', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('条件物品').first()).toHaveValue('阿波罗？号');
  await expect(page.getByLabel('条件类型').first()).toHaveValue('use');
  await expect(page.getByLabel('解锁条件预览')).toContainText('使用阿波罗？号或阿波罗？号S');
});
