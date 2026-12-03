import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
// Markdown cells import the Markdown engine next to this package.
const markdownRoot = resolve(root, '../markdown-engine');
const port = Number(process.env.PORT || 4174);
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.woff2': 'font/woff2' };

createServer(async (request, response) => {
  try {
    const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    // The playground uses relative paths, so it is served from its folder.
    if (path === '/' || path === '/playground') {
      response.writeHead(302, { Location: '/playground/' });
      response.end();
      return;
    }
    const markdown = path.startsWith('/markdown-engine/dist/');
    const base = markdown ? markdownRoot : root;
    const relative = markdown ? path.slice('/markdown-engine/'.length)
      : path === '/playground/' ? 'playground/index.html'
      : path.startsWith('/dist/') ? path.slice(1)
      : path.startsWith('/playground/') ? path.slice(1)
      : path === '/style.css' ? 'style.css' : '';
    const file = resolve(base, relative);
    if (!relative || !file.startsWith(base + sep)) throw new Error('Not found');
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
  console.log(`Meldrift table playground: http://127.0.0.1:${port}`);
});
