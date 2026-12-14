import assert, { AssertionError } from 'node:assert/strict';
import { CookieJar } from 'tough-cookie';
import { ApiError, WikiClient } from '../src/server/wiki.js';
import { parseJson } from '../src/shared/json.js';
import { isObject, SITE } from '../src/shared/model.js';

interface InventoryItem {
  id: string;
  name: string;
  count: number;
  collection: number;
  descriptions: { level: number; text: string }[];
  image: string;
}

interface InventoryPage {
  items: InventoryItem[];
  page: number;
  pageSize: number;
  total: number;
}

async function probe() {
  let stage = 'Wiki 登录';
  try {
    const { usr: username, pwd: password } = process.env;
    assert(username && password, '缺少 .env 中的 usr 或 pwd');
    const wiki = new WikiClient();
    const login = await wiki.login({ username, password, rememberMe: false }, false);
    assert(login.status === 'PASS' && login.username, `clientlogin 状态为 ${login.status}`);
    const jar = await CookieJar.deserialize(await wiki.serialize());
    const gameApi = new URL('/game/api.php', SITE);

    async function get(url: URL, authenticated = true) {
      assert(url.origin === gameApi.origin && url.pathname === gameApi.pathname, '游戏接口地址已变化');
      const cookie = authenticated ? await jar.getCookieString(url.href) : '';
      return fetch(url, {
        headers: cookie ? { Cookie: cookie } : {},
        redirect: 'error',
        signal: AbortSignal.timeout(35_000),
      });
    }

    async function readInventory(stock: boolean, page: number, q = '') {
      const url = new URL(gameApi);
      url.search = new URLSearchParams({ action: 'game-state', resource: 'inventory', stock: String(stock), page: String(page) }).toString();
      if (q) url.searchParams.set('q', q);
      const response = await get(url);
      assert(response.ok, `库存返回 HTTP ${response.status}`);
      const { data }: { data?: InventoryPage } = await response.json();
      assert(data && Array.isArray(data.items) && data.page === page && Number.isInteger(data.pageSize) && data.pageSize > 0
        && Number.isInteger(data.total) && data.total >= 0, '库存分页结构已变化');
      return data;
    }

    stage = '游戏会话';
    const me = new URL('?action=me', gameApi);
    const anonymous = await get(me, false);
    await anonymous.body?.cancel();
    assert(anonymous.status === 401, `匿名游戏会话返回 HTTP ${anonymous.status}`);
    const authenticated = await get(me);
    assert(authenticated.ok, `游戏会话返回 HTTP ${authenticated.status}`);
    const session: { username?: string } = await authenticated.json();
    assert(session.username === login.username, '游戏会话与 Wiki 登录账号不一致');
    console.log('Wiki clientlogin 通过，游戏会话匿名返回 401，复用 Cookie 后返回 200');

    stage = '库存分页';
    const catalog = await readInventory(false, 1);
    const firstPage = await readInventory(true, 1);
    const items = [...firstPage.items];
    const pageCount = Math.max(1, Math.ceil(firstPage.total / firstPage.pageSize));
    for (let page = 2; page <= pageCount; page++) {
      const next = await readInventory(true, page);
      assert(next.total === firstPage.total && next.pageSize === firstPage.pageSize, '扫描期间库存分页发生变化');
      items.push(...next.items);
    }
    assert(items.every(item => typeof item.id === 'string' && item.id && typeof item.name === 'string' && item.name
      && item.count > 0 && Number.isFinite(item.collection) && Array.isArray(item.descriptions)
      && item.descriptions.every(entry => Number.isFinite(entry.level) && typeof entry.text === 'string')), '库存物品字段已变化');
    assert(items.length === firstPage.total && new Set(items.map(item => item.id)).size === items.length, '库存分页缺项或重复');
    console.log(`库存分页通过，全部可见物品 ${catalog.total} 条，持有物品 ${items.length} 条，扫描 ${pageCount} 页`);

    stage = '物品详情';
    const sample = items.find(item => item.descriptions.length > 0 && item.image);
    assert(sample, '本账号库存里没有同时具备描述和图片的样本');
    const search = await readInventory(false, 1, sample.name);
    assert(search.items.some(item => item.id === sample.id), '按名称搜索未返回样本');
    const tiers = items.flatMap(item => item.descriptions.map(entry => ({ entry, collection: item.collection })));
    const aboveCollection = tiers.filter(({ entry, collection }) => entry.level > collection).length;
    console.log(`按名称找到物品样本，库存有 ${tiers.length} 条描述档位，其中 ${aboveCollection} 条高于账号收集度`);

    stage = '物品图片';
    const imageUrl = new URL(sample.image, `${SITE}/gametest/`);
    assert(imageUrl.searchParams.get('action') === 'game-image' && imageUrl.searchParams.get('kind') === 'item'
      && imageUrl.searchParams.get('id') === sample.id, '样本图片地址格式已变化');
    const anonymousImage = await get(imageUrl, false);
    await anonymousImage.body?.cancel();
    assert(anonymousImage.status === 401, `匿名图片返回 HTTP ${anonymousImage.status}`);
    const image = await get(imageUrl);
    const mime = image.headers.get('content-type')?.split(';')[0];
    assert(image.ok && mime?.startsWith('image/'), `图片响应异常，HTTP ${image.status}`);
    const bytes = (await image.arrayBuffer()).byteLength;
    assert(bytes > 0, '样本图片响应没有字节');
    console.log(`图片匿名返回 401，复用 Cookie 后返回 200，${mime}，${bytes} 字节`);

    stage = 'Wiki 物品表对比';
    const snapshot = await wiki.read('items');
    const table = parseJson(snapshot.text);
    const records = isObject(table) && table.records;
    assert(isObject(records), 'Wiki 物品表缺少 records');
    const byId = items.filter(item => Object.hasOwn(records, item.id)).length;
    const byName = items.filter(item => Object.hasOwn(records, item.name)).length;
    const missing = items.filter(item => !Object.hasOwn(records, item.id) && !Object.hasOwn(records, item.name));
    const missingWithDescription = missing.filter(item => item.descriptions.length > 0).length;
    console.log(`Wiki 物品表修订 ${snapshot.revid}，共 ${Object.keys(records).length} 条记录，按 ID 匹配 ${byId} 条，按名称匹配 ${byName} 条`);
    console.log(`库存中有 ${missing.length} 条物品在表中无对应键，其中 ${missingWithDescription} 条有当前账号可读的描述`);

    const descriptions = { identical: 0, changed: 0, missing: 0 };
    for (const item of items) {
      const record = records[item.name];
      if (!isObject(record)) continue;
      for (const { level, text } of item.descriptions) {
        const current = record[String(level)];
        if (typeof current !== 'string') descriptions.missing++;
        else if (current === text) descriptions.identical++;
        else descriptions.changed++;
      }
    }
    console.log(`已有物品的可见描述档位逐字对比，${descriptions.identical} 条一致、${descriptions.changed} 条文本有差异、${descriptions.missing} 条缺档`);
  } catch (error) {
    const detail = error instanceof AssertionError || error instanceof ApiError ? `，${error.message}` : '';
    console.error(`${stage}验证失败${detail}`);
    process.exitCode = 1;
  }
}

await probe();
