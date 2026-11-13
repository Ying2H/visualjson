import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';
import { buildItemDocumentation } from './item-documentation-content.js';
import { DOCUMENTATION_REFERENCES, DOCUMENTATION_TITLE, ItemDocumentationWiki } from './item-documentation-wiki.js';
import { verifyDocumentationExamples, verifyDocumentationHtml } from './verify-item-documentation.js';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--apply') || args.length > 1) throw new Error('Only --apply is supported; default is read-only verification');
const apply = args.includes('--apply');
const wiki = new ItemDocumentationWiki();
let loggedIn = false;
let publishedRevision: number | undefined;
try {
  const pages = await wiki.preflight();
  const before = pages.get(DOCUMENTATION_TITLE)!;
  const placeSection = await readFile(new URL('../wiki/item-documentation-place.wikitext', import.meta.url), 'utf8');
  const text = buildItemDocumentation(before.text, placeSection);
  const verified = verifyDocumentationExamples(text, pages);
  const html = await wiki.render(text);
  verifyDocumentationHtml(html);
  const locations = JSON.parse(pages.get('模板:地点信息/json')!.text);
  const routeNames = ['月宫', 'UFO', '北月', '太阳'];
  const routes = await wiki.render(routeNames.map((name) => `== ${name} ==\n{{地点前往|地点名=${name}|分类=否}}`).join('\n'));
  assert(!/class=["'][^"']*\berror\b/.test(routes), 'Live route rendering failed');
  for (const phrase of ['300%', '便携式土钥匙', '阿波罗？号S', '回溯之钟']) assert(routes.includes(phrase), `Missing actual route wording: ${phrase}`);
  const directory = path.resolve('.local', `item-documentation-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`);
  await mkdir(directory, { recursive: true });
  const save = (name: string, content: string) => writeFile(path.join(directory, name), content, { encoding: 'utf8', flag: 'wx' });
  await save('before.wikitext', before.text);
  await save('candidate.wikitext', text);
  await save('preview.html', html);
  await save('routes.html', routes);
  const evidence = {
    title: DOCUMENTATION_TITLE, before: before.revid, verified,
    references: [...pages.values()].map(({ title, revid, model, text }) => ({ title, revid, model, sha256: createHash('sha256').update(text).digest('hex') })),
    candidateSha256: createHash('sha256').update(text).digest('hex'),
    routeNames, placeCount: Object.keys(locations.records).length,
  };
  await save('verification.json', JSON.stringify(evidence, null, 2) + '\n');
  console.log(`Verified ${verified.examples} JSON examples with actual live Lua sources, ${verified.unlocks} unlock examples, and four native Scribunto routes.`);
  console.log(`Public-content backup/preview: ${path.relative(process.cwd(), directory)}`);
  if (apply) {
    const environment = parseEnv(await readFile('.env', 'utf8'));
    if (!environment.wikiUser || !environment.wikiKey) throw new Error('.env requires wikiUser/wikiKey; values are not printed');
    await wiki.loginBot(environment.wikiUser, environment.wikiKey); loggedIn = true;
    const saved = await wiki.editDocument(before, text); publishedRevision = saved.revid;
    await save('publication.json', JSON.stringify({ title: saved.title, before: before.revid, after: saved.revid, timestamp: saved.timestamp, sha256: createHash('sha256').update(saved.text).digest('hex') }, null, 2) + '\n');
    verifyDocumentationHtml(await wiki.render(saved.text));
    // Confirm this task did not change any referenced Lua/template/data revisions.
    const afterReferences = await wiki.readPages(DOCUMENTATION_REFERENCES.map(([title]) => title));
    for (const [title, revision] of DOCUMENTATION_REFERENCES) assert.equal(afterReferences.get(title)!.revid, revision, `${title} changed during documentation publication`);
    console.log(`Published and verified ${DOCUMENTATION_TITLE}: ${before.revid} -> ${saved.revid}; all 40 reference revisions unchanged.`);
  } else console.log('Read-only verification completed; no login or Wiki edit request was sent.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Documentation update failed');
  if (publishedRevision) console.error(`Documentation was already saved as revision ${publishedRevision}; do not repeat the edit or revert automatically.`);
  process.exitCode = 1;
} finally {
  if (loggedIn) await wiki.logout().catch(() => { console.error('Local session cleared; remote logout not confirmed.'); process.exitCode = 1; });
}
