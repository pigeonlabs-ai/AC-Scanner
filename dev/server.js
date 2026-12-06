import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = join(root, 'public');
const port = Number(process.env.PORT || 4173);
const scanId = '00000000-0000-4000-8000-000000000001';
const python = `import importlib.util,json,pathlib
root=pathlib.Path(${JSON.stringify(root)})
spec=importlib.util.spec_from_file_location('worker',root/'worker'/'index.py')
worker=importlib.util.module_from_spec(spec);spec.loader.exec_module(worker)
sample=root/'qubitac.com'/'2026-03-17_17-58-19'
print(json.dumps(worker.summarize(json.loads((sample/'cbom'/'crypto-bom.json').read_text()),json.loads((sample/'reports'/'scan_stats.json').read_text()))))`;
const report = JSON.parse(execFileSync('python3', ['-c', python], { encoding: 'utf8' }));
let startedAt = 0;

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/scan' && req.method === 'POST') {
    startedAt = Date.now();
    return json(res, 202, { id: scanId, target: 'qubitac.com', status: 'queued', demo: true });
  }
  if (url.pathname === '/api/result' && req.method === 'GET') {
    if (url.searchParams.get('id') !== scanId) return json(res, 404, { error: 'Sample scan not found.' });
    const elapsed = Date.now() - startedAt;
    const status = !startedAt || elapsed > 5000 ? 'completed' : elapsed > 1500 ? 'running' : 'queued';
    return json(res, 200, { id: scanId, target: 'qubitac.com', status, report: status === 'completed' ? report : null, demo: true });
  }
  if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Demo mode does not save data.' });
  const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const file = resolve(publicDir, name);
  if (!file.startsWith(`${publicDir}/`)) return json(res, 403, { error: 'Forbidden.' });
  try {
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    res.end(content);
  } catch { json(res, 404, { error: 'Not found.' }); }
});

server.listen(port, '127.0.0.1', () => console.log(`Local demo: http://localhost:${port}/?demo=1`));
