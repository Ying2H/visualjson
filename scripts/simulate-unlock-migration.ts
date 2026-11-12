import { access, readFile, writeFile } from 'node:fs/promises';
import type { Snapshot } from '../src/shared/model.js';
import { migrationReport, simulateMigration } from './unlock-migration.js';

// Offline preview only. No Wiki client is loaded and no publishing is performed.
const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--write')) throw new Error('Only --write is supported; the default prints a read-only preview');
const source: Snapshot = JSON.parse(await readFile(new URL('../tests/fixtures/locations-unlock-source.json', import.meta.url), 'utf8'));
const preview = simulateMigration(source);
const report = migrationReport(source, preview);
if (args.includes('--write')) {
  const targets = [new URL('../lua/simulation/locations-v2.json', import.meta.url), new URL('../docs/UNLOCK_MIGRATION_PREVIEW.md', import.meta.url)];
  for (const target of targets) {
    try { await access(target); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue; throw error; }
    throw new Error(`Preview output already exists and will not be overwritten: ${target.pathname}`);
  }
  // Exclusive writes still guard against changes after the existence checks.
  await writeFile(targets[0], preview.text, { encoding: 'utf8', flag: 'wx' });
  await writeFile(targets[1], report, { encoding: 'utf8', flag: 'wx' });
}
for (const entry of preview.entries) console.log(`${entry.name}：${entry.phrase}`);
console.log(`Local migration preview from revision ${source.revid}. ${args.includes('--write') ? 'New files were created.' : 'No files were changed.'} No Wiki edits were made.`);
