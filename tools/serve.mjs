// リポジトリを配信するだけの小さな静的サーバー（Node の標準ライブラリだけ。依存を増やさない）。
// scripts/serve.sh（手元で見る）と tools/e2e.mjs（画面の確認）から使う。
//
// 直接起動: node tools/serve.mjs [配信するディレクトリ] [ポート]
import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.md': 'text/plain; charset=utf-8',
};
// 配信するのは、アプリが読むものだけ（.git・.claude・scripts などは返さない）
const ALLOWED = /^\/(?:index\.html|css\/|js\/|vendor\/|data\/|textures\/|tools\/dev\/)/;

/** root の中のファイルを配信するサーバーを作る（まだ待ち受けない） */
export function createStaticServer(root) {
  const rootDir = resolve(root);
  return createServer((request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(body);
    };
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') return send(405, 'Method Not Allowed');
      let path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (path === '/') path = '/index.html';
      const file = resolve(rootDir, '.' + path);
      const type = TYPES[extname(file)];
      if (!ALLOWED.test(path) || !file.startsWith(rootDir + sep) || !type) return send(404, 'Not Found');
      const size = statSync(file).size;
      response.writeHead(200, {
        'Content-Type': type, 'Content-Length': size,
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
      if (request.method === 'HEAD') return response.end();
      createReadStream(file).pipe(response);
    } catch {
      send(404, 'Not Found');
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? '.';
  const port = Number(process.argv[3] ?? 8000);
  createStaticServer(root).listen(port, '0.0.0.0', () => {
    console.log(`http://127.0.0.1:${port}/ で配信中（Ctrl+C で止める）`);
  });
}
