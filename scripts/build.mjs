import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';
const assets = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
  '/source-links.css': ['web/source-links.css', 'text/css; charset=utf-8'],
  '/markup.js': ['web/markup.js', 'text/javascript; charset=utf-8'],
  '/source-links.js': ['web/source-links.js', 'text/javascript; charset=utf-8'],
  '/source-draft.js': ['web/source-draft.js', 'text/javascript; charset=utf-8'],
  '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['web/assets/icon.svg', 'image/svg+xml'],
  '/sample/frobenius.png': ['web/assets/frobenius.png', 'image/png'],
};
const packed = {};
for (const [url, [source, type]] of Object.entries(assets)) {
  const bytes = await readFile(source);
  packed[url] = [type, type === 'image/png' ? bytes.toString('base64') : bytes.toString('utf-8')];
}
const sample = {
  body: await readFile('web/assets/frobenius.md', 'utf8'),
  board: JSON.parse(await readFile('web/assets/frobenius-board.json', 'utf8')),
};
await mkdir('dist/server', {recursive:true});
await copyFile('worker/board.js', 'dist/server/board.js');
await copyFile('worker/region.js', 'dist/server/region.js');
await copyFile('worker/layout.js', 'dist/server/layout.js');
await writeFile('dist/server/index.js', 'const ASSETS = '+JSON.stringify(packed)+';\nconst SAMPLE = '+JSON.stringify(sample)+';\n'+await readFile('worker/index.js','utf8'));
