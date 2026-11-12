import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { equal, parseJson } from '../src/shared/json.js';
import { isObject, type Snapshot } from '../src/shared/model.js';
import { DEPLOY_TARGETS, DeploymentWiki, type DeployPage } from './wiki-deploy-client.js';
import { simulateMigration } from './unlock-migration.js';

const apply = process.argv.includes('--apply');
if (process.argv.slice(2).some((argument) => argument !== '--apply')) throw new Error('Only --apply is supported; default is read-only preflight');
const wiki = new DeploymentWiki();
const pages = new Map<string, DeployPage>();
const contents = new Map<string, string>();
const results: { title: string; before?: number; after?: number; status: string }[] = [];
let backupDirectory = '';
let loggedIn = false;
try {
  for (const target of DEPLOY_TARGETS) {
    const page = await wiki.read(target.title);
    if ((target.expectedRevid === null && !page.missing) || (target.expectedRevid !== null && (page.missing || page.revid !== target.expectedRevid))) throw new Error(`${target.title} 不再是已审阅的源修订，停止部署`);
    if (!page.missing && page.model !== target.model) throw new Error(`${target.title} 内容模型已改变`);
    pages.set(target.title, page);
    contents.set(target.title, await readFile(path.resolve(target.file), 'utf8'));
  }
  const common = await wiki.read('模块:物品通用');
  if (common.missing || common.revid !== 786) throw new Error('模块:物品通用已变化，请重新核验解锁解析依赖');
  const sourcePage = pages.get('模板:地点信息/json')!;
  const storedSource: Snapshot = JSON.parse(await readFile(new URL('../tests/fixtures/locations-unlock-source.json', import.meta.url), 'utf8'));
  if (!equal(parseJson(sourcePage.text), parseJson(storedSource.text))) throw new Error('线上地点源内容与已审阅快照不一致');
  const preview = simulateMigration({ ...storedSource, text: sourcePage.text });
  if (!equal(parseJson(contents.get('模板:地点信息/json')!), preview.document)) throw new Error('本地候选数据不是已确认转换方案，停止部署');
  const document = parseJson(contents.get('模板:地点信息/json')!);
  if (document.schemaVersion !== 2 || !isObject(document.records)) throw new Error('目标地点数据不是版本 2');
  console.log(`Preflight passed: ${preview.entries.length} places and four fixed pages; source revisions unchanged.`);
  if (apply) {
    const environment = parseEnv(await readFile('.env', 'utf8'));
    const username = environment.wikiUser, password = environment.wikiKey;
    if (!username || !password) throw new Error('.env 必须包含 wikiUser 和 wikiKey，值不会输出');
    await wiki.loginBot(username, password); loggedIn = true;
    console.log('BotPassword authenticated; credentials and tokens are not persisted.');
    backupDirectory = path.resolve('.local', `wiki-unlock-deploy-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
    await mkdir(backupDirectory, { recursive: true });
    await writeFile(path.join(backupDirectory, 'before.json'), JSON.stringify([...pages.values(), common], null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    const writeResults = () => writeFile(path.join(backupDirectory, 'results.json'), JSON.stringify({ timestamp: new Date().toISOString(), results }, null, 2) + '\n', { encoding: 'utf8' });
    for (const target of DEPLOY_TARGETS) {
      const before = pages.get(target.title)!;
      try {
        const saved = await wiki.edit(target.title, before, contents.get(target.title)!);
        results.push({ title: target.title, before: before.revid, after: saved.revid, status: 'verified' });
        await writeResults();
        console.log(`Verified ${target.title}: revision ${saved.revid}.`);
      } catch (error) {
        results.push({ title: target.title, before: before.revid, status: error instanceof Error ? error.message : 'failed' });
        await writeResults(); throw error;
      }
    }
    const html = await wiki.renderRoutes(preview.entries.map((entry) => entry.name));
    await writeFile(path.join(backupDirectory, 'rendered.html'), html, { encoding: 'utf8', flag: 'wx' });
    const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    const visible = html.replace(/<[^>]*>/g, '').replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_match, entity: string) => entity.startsWith('#x') ? String.fromCodePoint(parseInt(entity.slice(2), 16)) : entity.startsWith('#') ? String.fromCodePoint(Number(entity.slice(1))) : entities[entity.toLowerCase()]);
    if (/class=["'][^"']*\berror\b/.test(html) || preview.entries.some((entry) => !visible.includes(entry.phrase))) throw new Error('Wiki 实际渲染有错误或与本地结果不一致，请查看部署备份；不自动回滚');
    console.log('Verified all 18 place routes in native MediaWiki/Scribunto rendering; parse requests did not create a test page.');
    console.log(`Public-content backup and revision results: ${path.relative(process.cwd(), backupDirectory)}`);
  } else console.log('Read-only plan completed; no login or Wiki edits were made.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Deployment failed');
  if (results.length) console.error(`Deployment stopped after ${results.filter((result) => result.status === 'verified').length} verified page(s); remaining pages were not submitted. Backup: ${path.relative(process.cwd(), backupDirectory)}`);
  process.exitCode = 1;
} finally {
  if (loggedIn) await wiki.logout().catch(() => { console.error('Local deployment session cleared; remote logout was not confirmed.'); });
}
