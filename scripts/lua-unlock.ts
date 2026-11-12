import { readFile } from 'node:fs/promises';
import { isObject, MAX_TEXT_BYTES } from '../src/shared/model.js';
import { parseJson } from '../src/shared/json.js';
import { runLua } from './lua-runtime.js';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: npm run lua:demo -- [file.json] [--wiki]');
  console.log('Only schemaVersion 2 is supported. Default: Moon Palace / UFO / Saturn examples.');
} else {
  const paths = args.filter((argument) => !argument.startsWith('--'));
  if (paths.length > 1 || args.some((argument) => argument.startsWith('--') && argument !== '--wiki')) throw new Error('Invalid arguments; use --help');
  const input = paths[0] ?? new URL('../tests/fixtures/unlock-cases.json', import.meta.url);
  const bytes = await readFile(input);
  if (bytes.length > MAX_TEXT_BYTES) throw new Error('Input JSON exceeds 2 MiB');
  const document = parseJson(bytes.toString('utf8'));
  if (!isObject(document.records) || document.schemaVersion !== 2) throw new Error('Input must contain place records and schemaVersion 2; convert old data before deployment');
  for (const [name, record] of Object.entries(document.records)) {
    const result = runLua('describe', record, document.schemaVersion, { format: args.includes('--wiki') ? 'wiki' : 'plain' });
    console.log(`${name}：${result.status === 'error' ? `[${result.code}] ${result.path} ${result.message}` : result.text}`);
    if (result.status === 'error') process.exitCode = 1;
  }
}
