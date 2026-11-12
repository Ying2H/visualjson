import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, writeFile, readdir, unlink, rmdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { WindowsVault } from '../src/server/vault.js';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    for (const name of await readdir(directory)) await unlink(path.join(directory, name));
    await rmdir(directory);
  }
});
async function setup() {
  const root = process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : os.tmpdir();
  const directory = await mkdtemp(path.join(root, 'visualjson-vault-')); directories.push(directory);
  let key: string | null = null;
  const entry = { getPassword: () => key, setPassword: (value: string) => { key = value; }, deletePassword: () => { key = null; return true; } };
  const vault = new WindowsVault({ directory, entry: async () => entry });
  return { vault, directory, entry };
}
describe('encrypted session storage', () => {
  it('round-trips encrypted cookies and removes both file and key on logout', async () => {
    const { vault, directory, entry } = await setup();
    const session = { username: 'Example', serialized: 'test-cookie-not-a-real-secret' };
    expect(await vault.load()).toBeNull();
    await vault.save(session);
    const bytes = await readFile(path.join(directory, 'wiki.session.enc'));
    expect(bytes.toString('utf8')).not.toContain(session.serialized);
    expect(bytes.toString('utf8')).not.toContain(entry.getPassword());
    expect(await vault.load()).toEqual(session);
    await vault.save(session); // atomically replaces the same user's stored session
    expect(await vault.load()).toEqual(session);
    await vault.clear();
    expect(entry.getPassword()).toBeNull();
    expect(await vault.load()).toBeNull();
  });
  it('rejects tampering rather than decrypting corrupted credentials', async () => {
    const { vault, directory } = await setup();
    await vault.save({ username: 'Example', serialized: 'fake-cookie' });
    const file = path.join(directory, 'wiki.session.enc');
    const bytes = await readFile(file); bytes[bytes.length - 1] ^= 1;
    await writeFile(file, bytes);
    await expect(vault.load()).rejects.toThrow();
  });
});
