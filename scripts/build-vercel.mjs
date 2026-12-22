import {copyFile, mkdir, readFile, writeFile} from 'node:fs/promises';

const target = 'dist/vercel';
await mkdir(target + '/sample', {recursive: true});
await Promise.all([
  copyFile('web/index.html', target + '/index.html'),
  copyFile('web/style.css', target + '/style.css'),
  copyFile('web/assets/icon.svg', target + '/icon.svg'),
  copyFile('web/assets/frobenius.png', target + '/sample/frobenius.png'),
  readFile('web/app.js', 'utf8').then(source =>
    writeFile(target + '/app.js', "'use strict';\nconst ASTRA_SUPABASE = true;\n" + source)),
]);
