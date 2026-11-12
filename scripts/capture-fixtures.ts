import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PAGES } from '../src/shared/model.js';
import { WikiClient } from '../src/server/wiki.js';
import { validateText } from '../src/shared/schema.js';

// Public reads only. Never authenticate, edit, or overwrite existing fixtures.
const wiki = new WikiClient();
const directory = path.resolve('tests/fixtures');
await mkdir(directory, { recursive: true });
for (const page of PAGES) {
  const snapshot = await wiki.read(page.id);
  validateText(page.id, snapshot.text);
  await writeFile(path.join(directory, `${page.id}.json`), JSON.stringify(snapshot, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
  console.log(`Captured ${page.id}: revision ${snapshot.revid}`);
}
