import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Serves the tab page and each package's playground, build and styles.
const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const port = Number(process.env.PORT || 4170);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
const packageFile = /^\/packages\/(?:markdown-engine|table-engine|diagram-engine|code-engine)\/(?:dist\/|playground\/|grammars\/|style\.css$)/;

createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const relative = path === '/' ? 'playground/index.html'
      : packageFile.test(path) ? `${path.slice(1)}${path.endsWith('/') ? 'index.html' : ''}` : '';
    const file = resolve(root, relative);
    if (!relative || !file.startsWith(root + sep)) throw new Error('Not found');
    const extension = file.slice(file.lastIndexOf('.'));
    if (!mime[extension]) throw new Error('Not found');
    const content = await readFile(file);
    response.writeHead(200, { 'Content-Type': mime[extension], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    response.end(content);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`Meldrift playground: http://127.0.0.1:${port}`);
});
