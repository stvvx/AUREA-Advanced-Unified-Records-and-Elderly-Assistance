import { cp, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(target) : [target];
  }));
  return nested.flat();
}

await cp(
  path.join(root, 'assets', 'images', 'aurea-app-icon.png'),
  path.join(dist, 'pwa-icon.png')
);

const files = await listFiles(dist);
const urls = new Set(['/', '/manifest.json', '/pwa-icon.png']);

for (const file of files) {
  const relative = path.relative(dist, file).split(path.sep).join('/');
  if (relative.startsWith('_expo/static/') || relative.startsWith('assets/')) {
    urls.add(`/${relative}`);
  }
  if (
    relative.endsWith('.html') &&
    !relative.startsWith('+') &&
    !relative.includes('(') &&
    !relative.includes(')') &&
    !relative.includes('[') &&
    !relative.includes(']')
  ) {
    const route = relative.slice(0, -'.html'.length);
    if (route === 'index') urls.add('/');
    else urls.add(`/${route}`);
  }
}

const serviceWorkerTemplate = path.join(root, 'public', 'sw.js');
const source = await readFile(serviceWorkerTemplate, 'utf8');
const generatedUrls = [...urls]
  .sort()
  .map((url) => `  ${JSON.stringify(url)},`)
  .join('\n');
const cacheVersion = createHash('sha256')
  .update([...urls].sort().join('\n'))
  .digest('hex')
  .slice(0, 12);

if (!source.includes('/* PRECACHE_URLS */')) {
  throw new Error('Could not find the offline precache placeholder in public/sw.js.');
}

await writeFile(
  path.join(dist, 'sw.js'),
  source
    .replace('/* PRECACHE_URLS */', generatedUrls)
    .replace('aurea-shell-v1', `aurea-shell-${cacheVersion}`),
  'utf8'
);
console.log(`Prepared offline cache for ${urls.size} app files and routes.`);
