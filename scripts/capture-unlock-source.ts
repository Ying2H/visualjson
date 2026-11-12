import { writeFile } from 'node:fs/promises';
import { WikiClient } from '../src/server/wiki.js';
import { parseJson } from '../src/shared/json.js';

// One-time public read for the migration preview. No authentication or write API.
const snapshot = await new WikiClient().read('locations');
if (parseJson(snapshot.text).schemaVersion !== 1) throw new Error('The source format has changed; review before capturing a migration source');
await writeFile(new URL('../tests/fixtures/locations-unlock-source.json', import.meta.url), JSON.stringify(snapshot, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
console.log(`Captured migration source: ${snapshot.title}, revision ${snapshot.revid}. Existing snapshots were not overwritten.`);
