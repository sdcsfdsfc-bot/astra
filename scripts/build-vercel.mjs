import {copyFile, cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {build} from 'esbuild';

const target = 'dist/vercel';
await mkdir(target + '/sample', {recursive: true});
await Promise.all([
  copyFile('web/index.html', target + '/index.html'),
  copyFile('web/style.css', target + '/style.css'),
  copyFile('web/source-links.css', target + '/source-links.css'),
  copyFile('web/markup.js', target + '/markup.js'),
  copyFile('web/source-links.js', target + '/source-links.js'),
  copyFile('web/source-draft.js', target + '/source-draft.js'),
  copyFile('web/figure-tools.js', target + '/figure-tools.js'),
  copyFile('web/figure-geometry.js', target + '/figure-geometry.js'),
  copyFile('web/read.html', target + '/read.html'),
  copyFile('web/public-reader.js', target + '/public-reader.js'),
  copyFile('web/public-reader.css', target + '/public-reader.css'),
  copyFile('web/assets/icon.svg', target + '/icon.svg'),
  copyFile('web/assets/frobenius.png', target + '/sample/frobenius.png'),
  readFile('web/app.js', 'utf8').then(source =>
    writeFile(target + '/app.js', "'use strict';\nconst ASTRA_SUPABASE = true;\n" + source)),
]);

await build({
  entryPoints: ['web/figure-editor.jsx'],
  outdir: target + '/figure-editor',
  bundle: true,
  format: 'esm',
  conditions: ['production'],
  splitting: true,
  minify: true,
  jsx: 'automatic',
  define: {'process.env.NODE_ENV': '"production"'},
  loader: {'.woff2': 'file', '.woff': 'file', '.ttf': 'file'},
  assetNames: 'assets/[name]-[hash]',
  legalComments: 'external',
});
await cp('node_modules/@excalidraw/excalidraw/dist/prod/fonts', target + '/figure-editor/fonts', {recursive: true});
