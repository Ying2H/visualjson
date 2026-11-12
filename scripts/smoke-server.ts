import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { PAGES } from '../src/shared/model.js';

const port = 4321;
const live = process.argv.includes('--live');
const development = process.argv.includes('--dev');
const child = spawn('node', development ? ['--import', 'tsx', 'src/server/index.ts', '--dev'] : ['dist/server/server/index.js'], {
  shell: false, env: { ...process.env, PORT: String(port), VISUALJSON_DEMO: live ? '' : '1' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
child.stderr.on('data', (data: Buffer) => { output += data.toString(); });
let exited = false;
child.on('exit', () => { exited = true; });
child.on('error', (error) => { output += error.message; exited = true; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (exited) throw new Error(`Server exited before readiness:\n${output}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) });
      if (response.status === 200 && (await response.text()).includes('id="root"')) { ready = true; break; }
    } catch { /* Retry readiness, not a Wiki edit. */ }
    await setTimeout(500);
  }
  if (!ready) throw new Error(`Frontend did not become ready:\n${output}`);
  console.log('PASS: HTML frontend served.');
  const session = await fetch(`http://127.0.0.1:${port}/api/session`);
  if (!session.ok) throw new Error(`Session endpoint returned ${session.status}`);
  const cookie = session.headers.getSetCookie()[0]?.split(';')[0];
  await session.json();
  for (const page of PAGES) {
    const response = await fetch(`http://127.0.0.1:${port}/api/pages/${page.id}`, { headers: { Cookie: cookie ?? '' } });
    if (!response.ok) throw new Error(`Read-only ${page.id} probe returned ${response.status}`);
    const snapshot = await response.json() as { revid: number };
    console.log(`PASS: ${page.id} read, revision ${snapshot.revid}.`);
    const history = await fetch(`http://127.0.0.1:${port}/api/pages/${page.id}/revisions/${snapshot.revid}`, { headers: { Cookie: cookie ?? '' } });
    if (!history.ok || (await history.json() as { revid: number }).revid !== snapshot.revid) throw new Error(`Historical revision verification failed for ${page.id}`);
  }
  console.log(live ? 'Read-only live Wiki smoke test passed; no login or edit request sent.' : 'Offline server smoke test passed.');
} finally {
  if (!exited) {
    const completed = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    child.kill();
    await completed;
  }
}
