import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const assets = {};
async function collect(folder) {
  for (const entry of await readdir('dist' + folder, { withFileTypes: true })) {
    const path = folder + '/' + entry.name;
    if (/^\/(?:scenes|content|packs)(?:\/|$)/.test(path) || /\/(?:scene|pack|catalog)\.json$/.test(path) || /\/waveform[^/]*\.json$/.test(path)) {
      throw new Error('Keep content packs in object storage, outside the application bundle: ' + path);
    }
    if (entry.isDirectory()) await collect(path);
    else {
      const type = types[extname(entry.name)];
      if (!type) throw new Error('Keep media in object storage, outside the function bundle: ' + path);
      const text = await readFile('dist' + path, 'utf8');
      const body = extname(entry.name) === '.json' ? JSON.stringify(JSON.parse(text)) : text;
      const gzip = gzipSync(body, { level: 9 });
      assets[path] = gzip.length * 4 / 3 < Buffer.byteLength(JSON.stringify(body))
        ? { type, body: gzip.toString('base64'), encoding: 'base64', contentEncoding: 'gzip' }
        : { type, body, encoding: 'utf8' };
    }
  }
}
await collect('');
await mkdir('build', { recursive: true });
const code = await readFile('server/worker.mjs', 'utf8');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const output = `const assets = ${JSON.stringify(assets)};\n${code}\nexport default createWorker(assets, ${JSON.stringify(revision)});\n`;
const bytes = Buffer.byteLength(output), budget = 4 * 1024 * 1024;
if (bytes > budget) throw new Error('ESA application exceeds the 4 MiB code budget; review the application assets.');
await writeFile('build/edge-worker.mjs', output);
await writeFile('build/cloudflare-worker.mjs', `import { createWebsiteWorker } from '../server/cloudflare.mjs';\nexport default createWebsiteWorker(${JSON.stringify(revision)});\n`);
console.log(`Built ESA application: ${Object.keys(assets).length} assets, ${(bytes / 1024 / 1024).toFixed(2)} / 4.00 MiB (${((budget - bytes) / 1024 / 1024).toFixed(2)} MiB free). Content packs and media load separately from OSS.`);
