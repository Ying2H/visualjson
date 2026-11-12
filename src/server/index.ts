import path from 'node:path';
import { createApp } from './app.js';
import { WikiClient } from './wiki.js';
import { WindowsVault } from './vault.js';
import { DemoWiki, MemoryVault } from './demo.js';

const port = Number(process.env.PORT ?? 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be an integer from 1024 to 65535');
const demo = process.env.VISUALJSON_DEMO === '1';
const development = process.argv.includes('--dev');
const app = await createApp(demo ? new DemoWiki() : new WikiClient(), demo ? new MemoryVault() : new WindowsVault(), port, demo);
if (development) {
  const { createServer } = await import('vite');
  await app.register((await import('@fastify/middie')).default);
  const vite = await createServer({ server: { middlewareMode: true, hmr: { server: app.server } }, appType: 'spa' });
  app.use((request, response, next) => {
    if (request.url?.startsWith('/api/')) return next();
    vite.middlewares(request, response, next);
  });
  app.addHook('onClose', async () => { await vite.close(); });
} else {
  await app.register((await import('@fastify/static')).default, { root: path.resolve('dist/client'), index: 'index.html' });
}
await app.listen({ host: '127.0.0.1', port });
console.log(`VisualJSON${demo ? ' (offline demo)' : ''}: http://127.0.0.1:${port}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close().then(() => process.exit(0)); });
