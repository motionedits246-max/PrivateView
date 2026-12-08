import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const svg = (content) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
const icons = {
  shield: '<path d="M12 22s7-3.3 7-9.4V5l-7-3-7 3v7.6C5 18.7 12 22 12 22Z"/><path d="m9.2 12 1.9 2 3.7-4"/>',
  lock: '<rect width="15" height="11" x="4.5" y="10" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4.5v2.2"/>',
  user: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20v-1.5a4.5 4.5 0 0 1 4.5-4.5h5a4.5 4.5 0 0 1 4.5 4.5V20"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  eye: '<path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.8"/>',
  link: '<path d="M10 13.5a4.5 4.5 0 0 0 6.8.5l3-3a4.5 4.5 0 0 0-6.3-6.4l-1.7 1.7m2.2 4.2a4.5 4.5 0 0 0-6.8-.5l-3 3a4.5 4.5 0 0 0 6.3 6.4l1.7-1.7"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 3 3m-5-1 2 2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  message: '<path d="M20.5 11.5A8.5 8.5 0 0 1 8 19l-4 1 1.1-3.8A8.5 8.5 0 1 1 20.5 11.5Z"/><path d="M9 9h6m-6 4h4"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  trash: '<path d="M4 7h16m-14 0 1 13h10l1-13M9 7V4h6v3m-5 4v5m4-5v5"/>',
  image: '<rect x="3.5" y="4" width="17" height="16" rx="2"/><circle cx="9" cy="9" r="1.4"/><path d="m4 17 5-5 3 3 3.5-4 5 6"/>'
};

const assets = Object.create(null);
async function add(file, path, type, binary = false) {
  const body = await readFile(`src/${file}`, binary ? undefined : 'utf8');
  assets[path] = { type, base64: binary, body: binary ? body.toString('base64') : body.replace(/\{\{icon-([a-z]+)\}\}/g, (_, name) => {
    if (!icons[name]) throw new Error(`Unknown icon: ${name}`);
    return svg(icons[name]);
  }) };
}

await Promise.all([
  add('home.html', '/', 'text/html; charset=utf-8'),
  add('view.html', '/view', 'text/html; charset=utf-8'),
  add('style.css', '/style.css', 'text/css; charset=utf-8'),
  add('home.js', '/home.js', 'text/javascript; charset=utf-8'),
  add('view.js', '/view.js', 'text/javascript; charset=utf-8'),
  add('crypto.js', '/crypto.js', 'text/javascript; charset=utf-8'),
  add('mountain.webp', '/mountain.webp', 'image/webp', true)
]);
assets['/mark.svg'] = { type: 'image/svg+xml', body: svg(icons.shield).replace('currentColor', '#e9cf9a') };
const worker = await readFile('src/worker.mjs', 'utf8');
await Promise.all([mkdir('dist/server', { recursive: true }), mkdir('dist/.openai', { recursive: true })]);
await Promise.all([
  writeFile('dist/server/index.js', `const embeddedAssets = JSON.parse(${JSON.stringify(JSON.stringify(assets))});\n${worker}`),
  copyFile('.openai/hosting.json', 'dist/.openai/hosting.json')
]);
