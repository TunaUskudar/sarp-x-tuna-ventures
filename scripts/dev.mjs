// Local preview without the Vercel CLI: serves public/ and runs the api/ routes.
//   RADAR_PASSCODE=something npm run dev      then open http://localhost:3000
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
const port = Number(process.env.PORT || 3000);
if (!process.env.RADAR_PASSCODE) { process.env.RADAR_PASSCODE = 'dev'; console.log('RADAR_PASSCODE not set; using "dev" for this local run.'); }

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const route = url.pathname.match(/^\/api\/([a-z]+)$/);
  if (route) {
    // The same helpers Vercel adds to a function's request and response.
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
    res.send = (body) => res.end(body);
    let raw = ''; for await (const chunk of req) raw += chunk;
    try { req.body = raw ? JSON.parse(raw) : undefined; } catch { req.body = raw; }
    try {
      const mod = await import(pathToFileURL(path.join(root, 'api', route[1] + '.js')));
      await mod.default(req, res);
    } catch (e) { res.statusCode = e.code === 'ERR_MODULE_NOT_FOUND' ? 404 : 500; res.end(String(e.message)); }
    return;
  }
  try {
    const page = await readFile(path.join(root, 'public', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '')));
    res.setHeader('Content-Type', url.pathname.endsWith('.html') || url.pathname === '/' ? 'text/html; charset=utf-8' : 'application/octet-stream');
    res.end(page);
  } catch { res.statusCode = 404; res.end('Not found'); }
}).listen(port, () => console.log(`Deal radar on http://localhost:${port}`));
