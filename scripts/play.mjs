import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildServer } from '../apps/server/dist/index.js';

const host = '127.0.0.1';
const port = 3180;
const dbPath = fileURLToPath(new URL('../apps/server/veka.sqlite', import.meta.url));
const { app } = await buildServer({ host, port, dbPath });
try {
  const url = await app.listen({ host, port });
  console.log('Века · ' + url + ' · Для остановки нажмите Ctrl+C');
  if (process.platform === 'win32' && !process.env.VEKA_NO_BROWSER) {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], err => {
      if (err) console.log('Откройте в браузере ' + url);
    });
  }
  process.once('SIGINT', async () => { await app.close(); });
} catch (err) {
  await app.close();
  if (err.code !== 'EADDRINUSE') throw err;
  console.error('Порт 3180 занят. Проверьте, не запущена ли уже игра.');
  process.exitCode = 1;
}
