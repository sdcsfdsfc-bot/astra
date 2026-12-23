import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {basename, join} from 'node:path';
import {AnnotationMode, getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {extractPdfLayout, layoutMarkdown, mergeRecognizedLayout} from '../dist/vercel/pdf-layout.js';
import {requestTranscription, selectedRegion, transcriptionProvider} from '../worker/region.js';

const [input, output, mode] = process.argv.slice(2);
const modes = [undefined, '--local-ollama', '--layout-only', '--paddle-ocr', '--local-paddle-ocr'];
if (!input || !output || process.argv.length > 5 || !modes.includes(mode)) {
  throw new Error('Usage: node scripts/check-qwen-document.mjs INPUT.pdf OUTPUT_DIR [--local-ollama|--layout-only|--paddle-ocr|--local-paddle-ocr]');
}

const localOllama = mode === '--local-ollama';
const localPaddle = mode === '--local-paddle-ocr';
const paddle = localPaddle || mode === '--paddle-ocr';
const layoutOnly = mode === '--layout-only';
const env = paddle ? {
  ASTRA_PADDLE_OCR_URL: localPaddle ? 'https://paddle-local.invalid/layout-parsing' : process.env.ASTRA_PADDLE_OCR_URL,
  ASTRA_PADDLE_OCR_API_KEY: localPaddle ? 'local-paddle' : process.env.ASTRA_PADDLE_OCR_API_KEY,
} : {
  ASTRA_VISION_MODEL: process.env.ASTRA_VISION_MODEL || (localOllama ? 'qwen3-vl:4b-instruct' : 'Qwen/Qwen3-VL-4B-Instruct'),
  ASTRA_VISION_URL: localOllama ? 'https://ollama-local.invalid/v1/chat/completions' : process.env.ASTRA_VISION_URL,
  ASTRA_VISION_API_KEY: localOllama ? 'ollama' : process.env.ASTRA_VISION_API_KEY,
};
const provider = transcriptionProvider(env);
if (!layoutOnly && !provider) {
  throw new Error(paddle ? 'Set ASTRA_PADDLE_OCR_URL and ASTRA_PADDLE_OCR_API_KEY, or use --local-paddle-ocr.'
    : 'Set ASTRA_VISION_URL and ASTRA_VISION_API_KEY, or start Ollama and use --local-ollama.');
}

// Only this standalone CLI uses loopback. Astra's deployed API still requires authenticated HTTPS.
const localUrl = localPaddle ? 'http://127.0.0.1:8080/layout-parsing'
  : localOllama ? 'http://127.0.0.1:11434/v1/chat/completions' : null;
const send = localUrl ? (_url, options) => fetch(localUrl, {
  ...options, signal: AbortSignal.timeout(300_000),
}) : fetch;
const bytes = await readFile(input);
await mkdir(output, {recursive: true});
const task = getDocument({data: Uint8Array.from(bytes), isEvalSupported: false, useWasm: false, verbosity: 0});

const summary = {
  input: basename(input), sha256: createHash('sha256').update(bytes).digest('hex'),
  mode: mode ? mode.slice(2) : 'https',
  model: layoutOnly ? null : provider.model,
  pages: [],
};
const counts = blocks => Object.fromEntries(['text', 'math', 'figure', 'ink'].map(kind =>
  [kind, blocks.filter(block => block.kind === kind).length]));

async function rasterize(document, page, scale, annotationMode, round = Math.round) {
  const viewport = page.getViewport({scale});
  const raster = document.canvasFactory.create(round(viewport.width), round(viewport.height));
  await page.render({canvas: raster.canvas, canvasContext: raster.context, viewport, annotationMode}).promise;
  return raster;
}

async function recognize(image) {
  const request = new Request('https://astra.test/transcribe', {
    method: 'POST', headers: {'content-type': 'image/jpeg', 'x-astra-region-kind': 'layout'}, body: image,
  });
  const region = await selectedRegion(request);
  const reply = region instanceof Response ? region : await requestTranscription(env, region, send);
  const data = await reply.json();
  return reply.ok ? {status: 'recognized', blocks: data.blocks}
    : {status: 'provider-failed', code: reply.status, error: data.error};
}

try {
  const document = await task.promise;
  for (let number = 1; number <= document.numPages; number++) {
    const page = await document.getPage(number);
    const viewport = page.getViewport({scale: 1});
    const [text, annotations, layoutRaster] = await Promise.all([
      page.getTextContent(), page.getAnnotations(),
      rasterize(document, page, Math.min(1.1, 610 / viewport.width), AnnotationMode.DISABLE, Math.ceil),
    ]);
    const layout = extractPdfLayout(viewport, text.items, annotations,
      layoutRaster.context.getImageData(0, 0, layoutRaster.canvas.width, layoutRaster.canvas.height));
    document.canvasFactory.destroy(layoutRaster);

    const capture = await rasterize(document, page, Math.min(6, 1900 / Math.max(viewport.width, viewport.height)), AnnotationMode.ENABLE);
    let image;
    for (const quality of [93, 82, 69]) {
      const candidate = capture.canvas.toBuffer('image/jpeg', quality);
      if (candidate.byteLength <= 2_000_000) {
        image = candidate;
        break;
      }
    }
    document.canvasFactory.destroy(capture);
    if (!image) throw new Error(`Page ${number} exceeds Astra's image size limit.`);

    console.log(`Page ${number} of ${document.numPages} · ${summary.model || 'PDF layout'}`);
    const result = layoutOnly ? {status: 'layout-only'} : await recognize(image);
    const blocks = mergeRecognizedLayout(layout, result.blocks);
    const pageResult = {page: number, ...result, native: counts(layout), final: counts(blocks)};
    summary.pages.push({page: number, status: result.status, native: pageResult.native, final: pageResult.final});
    const stem = join(output, `page-${String(number).padStart(3, '0')}`);
    await Promise.all([
      writeFile(`${stem}.jpg`, image),
      writeFile(`${stem}.md`, layoutMarkdown(blocks) + '\n'),
      writeFile(`${stem}.json`, JSON.stringify({...pageResult, modelBlocks: result.blocks, nativeBlocks: layout, blocks}, null, 2) + '\n'),
    ]);
    if (result.status === 'provider-failed') {
      process.exitCode = 1;
      console.error(`Page ${number}: ${result.error}`);
    }
  }
  await writeFile(join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
} finally {
  await task.destroy();
}
