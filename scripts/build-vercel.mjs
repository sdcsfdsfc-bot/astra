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
  copyFile('web/document-editor.js', target + '/document-editor.js'),
  copyFile('web/document-formats.js', target + '/document-formats.js'),
  copyFile('web/pdf-layout.js', target + '/pdf-layout.js'),
  copyFile('web/figure-evidence.js', target + '/figure-evidence.js'),
  copyFile('web/layout-editor.js', target + '/layout-editor.js'),
  copyFile('worker/layout.js', target + '/layout-model.js'),
  copyFile('web/pdf-compact.js', target + '/pdf-compact.js'),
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
await build({
  entryPoints: ['web/pdf-upload-worker.js'],
  outfile: target + '/pdf-upload-worker.js',
  bundle: true,
  format: 'esm',
  minify: true,
  legalComments: 'external',
});

const pdfjs = 'node_modules/pdfjs-dist';
const pdfTarget = target + '/pdf';
await mkdir(pdfTarget, {recursive: true});
await Promise.all([
  copyFile(pdfjs + '/LICENSE', pdfTarget + '/LICENSE.txt'),
  copyFile('node_modules/pdf-lib/LICENSE.md', pdfTarget + '/PDF-LIB-LICENSE.md'),
  ...['pdf.mjs', 'pdf.worker.mjs'].map(name => copyFile(pdfjs + '/build/' + name, pdfTarget + '/' + name)),
  ...['cmaps', 'standard_fonts'].map(name => cp(pdfjs + '/' + name, pdfTarget + '/' + name, {recursive: true})),
]);

const ocr = target + '/ocr';
await mkdir(ocr + '/lang', {recursive: true});
await Promise.all([
  ...['tesseract.esm.min.js', 'worker.min.js'].map(name => copyFile('node_modules/tesseract.js/dist/' + name, ocr + '/' + name)),
  copyFile('node_modules/tesseract.js/LICENSE.md', ocr + '/LICENSE-tesseract.md'),
  ...['eng', 'kor'].map(code =>
    copyFile('node_modules/@tesseract.js-data/' + code + '/4.0.0_best_int/' + code + '.traineddata.gz', ocr + '/lang/' + code + '.traineddata.gz')),
  ...['', '-simd'].flatMap(infix => ['.wasm.js', '.wasm'].map(suffix => {
    const name = 'tesseract-core' + infix + '-lstm' + suffix;
    return copyFile('node_modules/tesseract.js-core/' + name, ocr + '/' + name);
  })),
]);
