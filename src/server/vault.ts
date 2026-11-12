import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

export interface StoredSession { username: string; serialized: string }
export interface SessionVault {
  load(): Promise<StoredSession | null>;
  save(value: StoredSession): Promise<void>;
  clear(): Promise<void>;
}
interface KeyEntry { getPassword(): string | null; setPassword(value: string): void; deletePassword(): boolean }

export class WindowsVault implements SessionVault {
  private directory: string;
  private file: string;
  private customEntry?: () => Promise<KeyEntry>;
  constructor(options?: { directory: string; entry: () => Promise<KeyEntry> }) {
    this.directory = options?.directory ?? (process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'VisualJSON') : '');
    this.file = path.join(this.directory, 'wiki.session.enc');
    this.customEntry = options?.entry;
  }
  private async entry() {
    if (this.customEntry) return this.customEntry();
    if (process.platform !== 'win32' || !process.env.LOCALAPPDATA) throw new Error('当前环境不支持 Windows 安全存储');
    const { Entry } = await import('@napi-rs/keyring');
    return new Entry('VisualJSON.session-key', 'wum.hetonger.cn');
  }
  async load(): Promise<StoredSession | null> {
    if (!this.directory) throw new Error('安全存储目录不可用');
    let bytes: Buffer;
    try { bytes = await readFile(this.file); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    if (bytes.length < 29 || bytes.length > 1024 * 1024) throw new Error('登录存储文件无效');
    const password = (await this.entry()).getPassword();
    if (!password) throw new Error('系统凭据库缺少会话密钥');
    const key = Buffer.from(password, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(1, 13));
    if (bytes[0] !== 1) throw new Error('登录存储版本不受支持');
    decipher.setAAD(Buffer.from('VisualJSON:wum.hetonger.cn:v1'));
    decipher.setAuthTag(bytes.subarray(13, 29));
    const value = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString('utf8'));
    if (typeof value.username !== 'string' || typeof value.serialized !== 'string') throw new Error('登录存储格式无效');
    return { username: value.username, serialized: value.serialized };
  }
  async save(value: StoredSession) {
    const entry = await this.entry();
    let password = entry.getPassword();
    if (!password) { password = randomBytes(32).toString('base64'); entry.setPassword(password); }
    const key = Buffer.from(password, 'base64');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('VisualJSON:wum.hetonger.cn:v1'));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    const bytes = Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), encrypted]);
    await mkdir(this.directory, { recursive: true });
    const temporary = `${this.file}.${randomBytes(6).toString('hex')}.tmp`;
    try { await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' }); await rename(temporary, this.file); }
    finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  }
  async clear() {
    if (!this.directory) throw new Error('安全存储目录不可用');
    await unlink(this.file).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    // Nothing to remove is normal; genuine store errors must remain visible.
    const entry = await this.entry();
    if (entry.getPassword()) entry.deletePassword();
  }
}
