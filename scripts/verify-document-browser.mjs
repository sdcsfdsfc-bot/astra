import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright';

const site = resolve('dist/vercel');
const account = {id: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test'};
const source = {type: 'application/pdf', name: 'lecture.pdf', url: '/api/astra?route=notes%2Fpdftest%2Ffile'};
const note = {
  id: 'pdftest', title: 'Lecture PDF', subject: 'Calculus', body: '', revision: 1,
  board: {cards: [], edges: [], strokes: [], sourceBlocks: []}, attachment: source,
};
const pdf = samplePdf();
const pageDraft = '수식 $y=x^2$를 비교한다. [판독 확인]';
const csp = JSON.parse(await readFile('vercel.json', 'utf8')).headers[0].headers
  .find(header => header.key === 'Content-Security-Policy').value;
const types = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'};
const errors = [];
let visionBytes = 0;
let visionShape;
let layoutRequests = 0;
let rejectLayoutRequest = 0;
let rejectNextSave = false;

function jpegShape(image) {
  for (let offset = 2; offset + 8 < image.length;) {
    const marker = image.readUInt16BE(offset);
    if (marker === 0xffc0 || marker === 0xffc2) {
      return [image.readUInt16BE(offset + 7), image.readUInt16BE(offset + 5)];
    }
    offset += 2 + image.readUInt16BE(offset + 2);
  }
  return [];
}

function samplePdf() {
  const stream = value => '<< /Length ' + value.length + ' >>\nstream\n' + value + '\nendstream';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 650] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 650] /Resources << >> /Contents 7 0 R /Annots [8 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    stream('BT /F1 30 Tf 40 540 Td (CALCULUS NOTES) Tj 0 -52 Td (Lecture transcript) Tj ET'),
    stream('0.05 0.05 0.05 RG 3 w 30 180 m 110 350 l 190 180 l h S'),
    '<< /Type /Annot /Subtype /Ink /Rect [255 350 342 390] /InkList [[257 356 265 382 277 355 297 383 316 358 336 380]] /C [0 0 0] /BS << /W 2 >> >>',
  ];
  let content = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(content.length);
    content += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  const xref = content.length;
  content += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(
    offset => String(offset).padStart(10, '0') + ' 00000 n \n',
  ).join('') + 'trailer\n<< /Root 1 0 R /Size ' + offsets.length + ' >>\nstartxref\n' + xref + '\n%%EOF\n';
  return Buffer.from(content);
}

async function bytes(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const server = createServer(async (request, response) => {
  function send(body, type = 'application/json', status = 200) {
    response.writeHead(status, {'Content-Type': type, 'Content-Security-Policy': csp, 'X-Content-Type-Options': 'nosniff'});
    response.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }
  try {
    const url = new URL(request.url, 'http://localhost');
    const route = url.searchParams.get('route');
    if (route === 'notes') return send({account, notes: [note], subjects: ['Calculus'], aiAvailable: true});
    if (route === 'notes/pdftest/file') return send(pdf, 'application/pdf');
    if (route === 'notes/pdftest' && request.method === 'PATCH') {
      assert.equal(request.headers['x-astra-account'], account.id);
      const body = JSON.parse(await bytes(request));
      assert.equal(body.revision, note.revision);
      if (rejectNextSave) {
        rejectNextSave = false;
        return send({error: 'Save unavailable'}, 'application/json', 503);
      }
      note.board = body.board;
      note.revision++;
      return send(note);
    }
    if (route === 'notes/pdftest/transcribe' && request.method === 'POST') {
      const kind = request.headers['x-astra-region-kind'];
      assert.ok(kind === 'page' || kind === 'layout');
      assert.equal(request.headers['content-type'], 'image/jpeg');
      const image = await bytes(request);
      assert.deepEqual(image.subarray(0, 3), Buffer.from([255, 216, 255]));
      assert.ok(image.length < 2_000_000);
      if (kind === 'layout') {
        layoutRequests++;
        if (layoutRequests === rejectLayoutRequest) return send({error: 'Model unavailable'}, 'application/json', 502);
        return send({model: 'PaddleOCR-VL-1.8', blocks: [{kind: 'math', body: 'P_2(x)=x^2',
          rect: {x: .47, y: .36, w: .25, h: .12}}]});
      }
      visionBytes = image.length;
      visionShape = jpegShape(image);
      return send({body: pageDraft});
    }
    if (url.pathname === '/api/figure_extract') {
      assert.ok((await bytes(request)).length > 0);
      return send({nodes: [], edges: [{points: [[8, 80], [55, 10], [120, 80]], end: true}]});
    }
    const file = resolve(site, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(site + sep)) { response.writeHead(404).end(); return; }
    return send(await readFile(file), types[extname(file)] || 'application/octet-stream');
  } catch (error) {
    if (error.code !== 'ENOENT') errors.push(error.message);
    response.writeHead(404).end();
  }
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({viewport: {width: 820, height: 1180}, isMobile: true, hasTouch: true});
  await context.route('https://cdn.jsdelivr.net/**', async route => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/dist/')[1];
    if (!name || name.includes('..')) return route.abort();
    const data = await readFile('node_modules/katex/dist/' + name);
    await route.fulfill({body: data, contentType: types[extname(name)] || 'application/octet-stream'});
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', confirmation => confirmation.accept());
  const fixture = 'http://127.0.0.1:' + server.address().port;
  const origin = process.env.ASTRA_LIVE_ORIGIN || fixture;
  if (origin !== fixture) {
    let ready = false;
    for (let i = 0; i < 36; i++) {
      const result = await fetch(origin + '/document-editor.js', {cache: 'no-store', signal: AbortSignal.timeout(6000)}).catch(() => null);
      if (result?.ok && (await result.text()).includes('PaddleOCR 전사를 노트에 자동 저장했어요.')) { ready = true; break; }
      await delay(5000);
    }
    assert.ok(ready, 'The new layout editor was not served by the production domain.');
    await context.route(url => url.origin === origin && ['/api/astra','/api/figure_extract'].includes(url.pathname), async route => {
      const remote = new URL(route.request().url());
      const local = await route.fetch({url: fixture + remote.pathname + remote.search});
      await route.fulfill({response: local});
    });
  }
  await page.goto(origin);
  const compacted = await page.evaluate(async () => {
    const {compactPdf} = await import('/pdf-compact.js');
    const pdf = await (await fetch('/api/astra?route=notes%2Fpdftest%2Ffile')).arrayBuffer();
    const large = new File([pdf, '\n%', 'x'.repeat(8_100_000)], 'large.pdf', {type: 'application/pdf'});
    return (await compactPdf(large)).size;
  });
  assert.ok(compacted > 100 && compacted < 8_000_000);
  await page.getByRole('button', {name: '문서 전사', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: '문서 전사'});
  const field = dialog.getByRole('textbox', {name: '이 쪽의 전사 내용'});
  const waitStatus = (text, timeout) => dialog.getByText(text, {exact: false}).waitFor({timeout});
  const run = dialog.getByRole('button', {name: '전사하기', exact: true});
  const options = dialog.locator('[data-doc=options]');
  async function openOptions() {
    if (!await options.evaluate(element => element.open)) await options.locator('summary').click();
  }
  async function setMode(method, target = 'page') {
    await openOptions();
    await dialog.locator('[data-doc=target]').selectOption(target);
    await dialog.locator('[data-doc=method]').selectOption(method);
  }
  await run.waitFor();
  await page.waitForFunction(() => !document.querySelector('[data-doc=transcribe]').disabled);
  assert.equal(await run.count(), 1);
  assert.equal(await options.evaluate(element => element.open), false);
  assert.equal(await dialog.getByRole('button', {name: /배치 자동 전사|PDF 텍스트 읽기|인쇄 글자 OCR|손글씨·수식 인식|범위 변환/}).count(), 0);
  await setMode('text');
  await run.click({timeout: 15000});
  await page.waitForFunction(() => document.querySelector('[data-doc=editor]').value.includes('CALCULUS NOTES'));
  assert.equal(await field.inputValue(), 'CALCULUS NOTES\nLecture transcript');
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'iPad layout stays in the viewport');

  await setMode('printed');
  await run.click();
  await waitStatus('인쇄 글자를 읽었어요.', 35_000);
  assert.match(await field.inputValue(), /CALCULUS NOTES/i);

  const xml = '<PcGts xmlns="http://schema.primaresearch.org/PAGE/gts/pagecontent/2019-07-15"><Page imageWidth="500" imageHeight="650"><TextRegion id="t1"><TextLine><Coords points="30,90 320,90 320,130 30,130"/><TextEquiv><Unicode>PAGE로 고친 글자</Unicode></TextEquiv></TextLine></TextRegion></Page></PcGts>';
  await openOptions();
  await dialog.getByLabel('PAGE XML 가져오기').setInputFiles({name: 'page.xml', mimeType: 'application/xml', buffer: Buffer.from(xml)});
  await waitStatus('eScriptorium에서 전사한 줄을 읽었어요.');
  const canvas = dialog.locator('[data-doc=canvas]');
  const area = await canvas.boundingBox();
  await canvas.click({position: {x: area.width * .25, y: area.height * .17}});
  assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'PAGE로 고친 글자');
  await dialog.locator('[data-doc=line-overlay]').waitFor();
  await dialog.getByRole('button', {name: '이 쪽 저장'}).click();
  await waitStatus('1쪽 전사를 노트에 저장했어요.');
  assert.equal(note.board.sourceBlocks[0].body, 'PAGE로 고친 글자');
  assert.equal(note.board.sourceBlocks[0].documentLines[0].text, 'PAGE로 고친 글자');

  await dialog.getByRole('button', {name: '다음 쪽'}).click();
  await setMode('text');
  await run.click();
  await waitStatus('이 쪽에는 PDF 텍스트가 없어요.');
  await setMode('vision', 'crop');
  await dialog.getByRole('button', {name: '구역 선택'}).click();
  const cropArea = await canvas.boundingBox();
  await canvas.click({position: {x: cropArea.width * .14, y: cropArea.height * .09}});
  await canvas.click({position: {x: cropArea.width * .67, y: cropArea.height * .28}});
  await waitStatus('선택한 구역만 인식해요.');
  await run.click();
  await page.waitForFunction(expected => document.querySelector('[data-doc=editor]').value === expected, pageDraft);
  await dialog.getByRole('button', {name: '수식 미리보기'}).click();
  await dialog.locator('[data-doc="preview-output"] .katex').waitFor();
  await dialog.getByRole('button', {name: '다음 판독 확인'}).click();
  assert.equal(await field.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '[판독 확인]');
  await field.fill('수식 $y=x^2$');
  await dialog.getByRole('button', {name: '이 쪽 저장'}).click();
  await waitStatus('2쪽 전사를 노트에 저장했어요.');
  assert.deepEqual(note.board.sourceBlocks.map(block => [block.page, block.body]), [[1, 'PAGE로 고친 글자'], [2, '수식 $y=x^2$']]);
  assert.ok(visionBytes > 0);
  assert.ok(visionShape[0] > visionShape[1] * 2 && visionShape[0] > 1000, 'Vision receives a fresh high-resolution crop, not the full page.');
  await setMode('layout', 'all');
  await run.click();
  await waitStatus('기존 초안 2쪽 유지');
  await dialog.getByText('Markdown 내보내기', {exact: true}).click();
  const [exported] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByRole('button', {name: '문서 Markdown 저장'}).click(),
  ]);
  const markdown = await readFile(await exported.path(), 'utf8');
  assert.match(markdown, /^## 1쪽\n\nPAGE로 고친 글자\n\n## 2쪽\n\n수식 \$y=x\^2\$/);
  await setMode('layout');
  await run.click();
  await waitStatus('2쪽 PaddleOCR 전사를 노트에 자동 저장했어요.');
  assert.equal(await dialog.locator('[data-doc=model-state]').textContent(), 'PaddleOCR 전사 적용');
  assert.equal(layoutRequests, 1);
  assert.equal(note.board.documentLayout.pages[2].find(block => block.kind === 'math').body, 'P_2(x)=x^2');
  assert.ok(!await dialog.getByRole('button', {name: '이 쪽 저장'}).isEnabled());
  const layoutMath = dialog.locator('.doc-layout-math');
  const layoutFigure = dialog.locator('.doc-layout-figure');
  await layoutMath.locator('.katex').waitFor();
  await layoutFigure.locator('canvas').waitFor();
  await layoutMath.click();
  await dialog.getByLabel('블록 내용').fill('P_2(x)=\\frac{3x^2-1}{2}');
  await dialog.getByRole('button', {name: '블록 적용', exact: true}).click();
  await layoutFigure.click();
  await dialog.getByRole('button', {name: '편집 가능한 선으로', exact: true}).click();
  const figureEditor = page.locator('#figure-dialog');
  await figureEditor.locator('.excalidraw canvas').first().waitFor();
  await figureEditor.getByRole('button', {name: '노트에 넣기', exact: true}).click();
  await layoutFigure.locator('img').waitFor();
  await dialog.getByRole('button', {name: '이 쪽 저장'}).click();
  await waitStatus('2쪽 전사를 노트에 저장했어요.');
  const stored = note.board.documentLayout.pages[2];
  assert.equal(stored.find(block => block.kind === 'math').body, 'P_2(x)=\\frac{3x^2-1}{2}');
  assert.equal(stored.find(block => block.kind === 'figure').drawing.elements[0].type, 'arrow');
  if (origin === fixture) {
    rejectLayoutRequest = layoutRequests + 1;
    await run.click();
    await waitStatus('기존 초안을 유지했어요.');
    assert.equal(await dialog.locator('[data-doc=model-state]').textContent(), 'AI 전사 실패');
    assert.ok(await layoutFigure.locator('img').count());
    assert.ok(!await dialog.getByRole('button', {name: '이 쪽 저장'}).isEnabled());
  }
  await dialog.getByRole('button', {name: '닫기', exact: true}).click();
  await page.reload();
  await page.getByRole('button', {name: '문서 전사', exact: true}).click();
  await dialog.getByRole('button', {name: '다음 쪽'}).click();
  await dialog.locator('.doc-layout-figure img').waitFor();
  await dialog.getByRole('button', {name: '닫기', exact: true}).click();
  await page.getByRole('tab', {name: '읽기'}).click();
  await page.locator('#reading-document').getByText('PAGE로 고친 글자', {exact: true}).waitFor();

  if (origin === fixture) {
    note.board.sourceBlocks = [];
    delete note.board.documentLayout;
    rejectLayoutRequest = layoutRequests + 2;
    await page.reload();
    await page.getByRole('button', {name: '문서 전사', exact: true}).click();
    await setMode('layout', 'range');
    await dialog.locator('[data-doc=first]').fill('1');
    await dialog.locator('[data-doc=last]').fill('2');
    await run.click();
    await waitStatus('전사 결과 2쪽 · AI 전사 1쪽 · 자동 저장 1쪽 · 원본 배치만 2쪽');
    assert.equal(await dialog.locator('[data-doc=model-state]').textContent(), 'AI 전사 실패');
    assert.equal(layoutRequests, rejectLayoutRequest);
    assert.ok(await dialog.locator('.doc-layout-figure canvas').count());
    assert.deepEqual(Object.keys(note.board.documentLayout.pages), ['1']);

    rejectNextSave = true;
    await setMode('layout');
    await run.click();
    await waitStatus('전사 초안은 이 화면에 있어요.');
    assert.equal(await dialog.locator('[data-doc=model-state]').textContent(), '전사 완료 · 저장 실패');
    assert.equal(await dialog.locator('.doc-layout-math').count(), 1);
    assert.deepEqual(Object.keys(note.board.documentLayout.pages), ['1']);
    await dialog.getByRole('button', {name: '이 쪽 저장'}).click();
    await waitStatus('2쪽 전사를 노트에 저장했어요.');
    assert.deepEqual(Object.keys(note.board.documentLayout.pages), ['1', '2']);
  }
  assert.deepEqual(errors, []);
  console.log('Document editor verified at ' + origin + ' for PDF compression, layout math and figures, Excalidraw, reloading, browser OCR and Markdown export.');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
