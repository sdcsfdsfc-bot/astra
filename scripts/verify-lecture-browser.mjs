import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname, extname, resolve, sep} from 'node:path';
import {chromium} from 'playwright';

const siteRoot = resolve(fileURLToPath(new URL('../dist/vercel/', import.meta.url)));
const originalBytes = await readFile(resolve(siteRoot, 'sample/frobenius.png'));
const account = {id: '10000000-0000-4000-8000-000000000001', email: 'owner@example.test'};
const otherAccount = {id: '10000000-0000-4000-8000-000000000002', email: 'other@example.test'};
const share = '20000000-0000-4000-8000-000000000001';
const typesetShare = '20000000-0000-4000-8000-000000000002';
const typesetTitle = '폭이 긴 수식과 인라인 수식';
const alignedTerms = Array.from({length: 18}, (_, index) => 'a_{' + index + '}x^{' + index + '}').join('+');
const typesetBody = '\\begin{aligned} P(x)&=' + alignedTerms + '\\end{aligned}';
const noteTitle = '미분방정식 7강';
const mathTitle = '라플라스 핵심식';
const initialMath = '\\frac{F(s)}{s}';
const generatedMath = '\\int_0^\\infty e^{-st}f(t)\\,dt';
const approvedMath = '\\int_0^\\infty e^{-st}f(t)\\,dt = F(s)';
const textTitle = '복습 순서 요약';
const privateTitle = '공개 뒤 비공개 메모';
const searchTerm = '적분천이규칙';
const routeUrl = route => '/api/astra?' + new URLSearchParams({route});
const googleCallbackPath = '/api/auth/google/callback';
const googleLogo = 'https://developers.google.com/static/identity/images/g-logo.png';
const source = {type: 'image/png', name: '패드 필기.png', url: routeUrl('notes/lecture/file')};
const draft = {
  id: 'lecture',
  title: noteTitle,
  subject: '미분방정식',
  body: '## 읽기 전 확인\n\n수식과 손필기 원본을 함께 읽어 보세요.',
  board: {
    cards: [{id: 'example-card', title: '핵심 메모', text: '처음부터 끝까지', x: 50, y: 34, w: 224, h: 106, color: 'mint'}],
    edges: [],
    strokes: [],
  },
  revision: 1,
  attachment: {...source},
};
const decoy = {
  id: 'practice', title: '연습장', subject: '미분방정식', body: '', revision: 1,
  board: {cards: [], edges: [], strokes: []}, attachment: null,
};
const subjects = new Set();
const addedNotes = [];
let preferDecoy = false;
let publication = null;
let snapshot = null;
let nextGoogleResult = 'owner';
const googleHandoffs = new Map();
const evidence = {requests: [], googleStarts: [], persisted: [], published: [], regions: []};
const serverErrors = [];
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const katexPath = '/npm/katex@0.19.1/dist/';
const katexMime = {
  ...mime, '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const staticHeaders = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

function send(response, status, value, extra = {}) {
  response.writeHead(status, {
    ...staticHeaders,
    'content-type': 'application/json; charset=utf-8',
    ...extra,
  });
  response.end(Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

async function bodyOf(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function api(request, response, url) {
  const route = url.pathname === googleCallbackPath ? 'auth/google/callback' : url.searchParams.get('route');
  const method = request.method;
  const cookies = String(request.headers.cookie || '').split(/;\s*/);
  const owner = cookies.includes('astra-browser-fixture=owner');
  const other = cookies.includes('astra-browser-fixture=other');
  evidence.requests.push({route, method, owner});

  if (route === 'auth/google' && method === 'POST') {
    assert.equal(request.headers['x-astra-google'], 'start');
    const link = await bodyOf(request);
    evidence.googleStarts.push(link);
    const state = String(evidence.googleStarts.length);
    googleHandoffs.set(state, {link, result: nextGoogleResult});
    nextGoogleResult = 'owner';
    return send(response, 200, {url: 'http://' + request.headers.host + googleCallbackPath + '?state=' + state});
  }
  if (route === 'auth/google/callback' && method === 'GET') {
    const state = url.searchParams.get('state');
    const {link, result} = googleHandoffs.get(state);
    googleHandoffs.delete(state);
    const query = new URLSearchParams(link);
    const signedIn = result === 'owner' || result === 'other';
    if (!signedIn) query.set('auth', 'google-' + result);
    const headers = {location: '/' + (query.size ? '?' + query : '')};
    if (signedIn) headers['set-cookie'] = 'astra-browser-fixture=' + result + '; HttpOnly; SameSite=Lax; Path=/';
    return send(response, 303, {}, headers);
  }

  if (route === 'public/' + typesetShare && method === 'GET') {
    return send(response, 200, {note: {
      id: typesetShare, title: typesetTitle, subject: draft.subject, body: '함수 $g(t)=t^2$를 대입합니다.',
      board: {sourceBlocks: [{id: 'display', title: '다항식 전개', type: 'math', body: typesetBody}]},
    }});
  }
  if (route === 'public/' + share || route === 'public/' + share + '/original') {
    if (method !== 'GET') return send(response, 405, {error: '읽기 전용입니다.'});
    if (!publication) return send(response, 404, {error: '공개본을 찾을 수 없어요.'});
    if (route.endsWith('/original')) {
      if (!publication.hasOriginal) return send(response, 404, {error: '공개 원본을 찾을 수 없어요.'});
      return send(response, 200, originalBytes, {'content-type': 'image/png'});
    }
    return send(response, 200, {note: snapshot});
  }

  if (other) {
    if (route === 'notes' && method === 'GET') return send(response, 200, {account: otherAccount, aiAvailable: false, notes: []});
    assert.equal(request.headers['x-astra-account'], account.id);
    return send(response, 409, {error: '로그인 계정이 바뀌었어요.'});
  }
  if (!owner) return send(response, 401, {code: 'AUTH_REQUIRED'});
  if (route === 'notes' && method === 'GET') {
    const notes = preferDecoy ? [decoy, draft] : [draft, decoy];
    return send(response, 200, {account, aiAvailable: true, subjects: [...subjects], notes: [...notes, ...addedNotes]});
  }
  if (route === 'subjects' && method === 'POST') {
    assert.equal(request.headers['x-astra-account'], account.id);
    const {name} = await bodyOf(request);
    subjects.add(name);
    return send(response, 200, {name});
  }
  if (route === 'notes' && method === 'POST') {
    assert.equal(request.headers['x-astra-account'], account.id);
    const {title, subject} = await bodyOf(request);
    const note = {
      id: 'added-note', title, subject, body: '', revision: 0, attachment: null,
      board: {cards: [], edges: [], strokes: []},
    };
    addedNotes.push(note);
    return send(response, 201, note);
  }
  if (route === 'notes/lecture' && method === 'GET') return send(response, 200, draft);
  if (route === 'notes/lecture/file' && method === 'GET') {
    return send(response, 200, originalBytes, {'content-type': 'image/png'});
  }
  if (route === 'notes/lecture/transcribe' && method === 'POST') {
    assert.equal(request.headers['x-astra-account'], account.id);
    assert.equal(request.headers['x-astra-region-kind'], 'math');
    const type = request.headers['content-type'];
    assert.match(type, /^image\/(png|jpeg)$/);
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      assert.ok(size <= 2_000_000, 'crop upload must stay within the request byte limit');
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, size);
    assert.ok(bytes.length > 0 && !bytes.equals(originalBytes), 'the request contains a non-empty crop');
    evidence.regions.push({type, bytes});
    return send(response, 200, {body: generatedMath});
  }
  if (route === 'notes/lecture' && method === 'PATCH') {
    assert.equal(request.headers['x-astra-account'], account.id);
    const changes = await bodyOf(request);
    if (draft.revision !== changes.revision) return send(response, 409, {error: '저장 충돌'});
    for (const key of ['title', 'subject', 'body', 'board']) draft[key] = changes[key];
    draft.revision++;
    evidence.persisted.push(structuredClone(draft));
    return send(response, 200, draft);
  }
  if (route === 'notes/lecture/publication') {
    assert.equal(request.headers['x-astra-account'], account.id);
    if (method === 'GET') return send(response, 200, {publication});
    if (method === 'POST') {
      const {revision, includeOriginal} = await bodyOf(request);
      if (revision !== draft.revision) return send(response, 409, {error: '공개할 저장 버전이 다릅니다.'});
      assert.equal(typeof includeOriginal, 'boolean');
      const publishedAt = '2026-01-04T08:00:00Z';
      publication = {id: share, revision, publishedAt, hasOriginal: includeOriginal};
      snapshot = {
        ...structuredClone(draft), id: share, publishedAt,
        attachment: includeOriginal ? {...source, url: routeUrl('public/' + share + '/original')} : null,
      };
      evidence.published.push({revision, includeOriginal});
      return send(response, 200, {publication});
    }
    if (method === 'DELETE') {
      publication = snapshot = null;
      return send(response, 200, {publication});
    }
  }
  return send(response, 404, {error: '테스트에 정의되지 않은 요청이에요.'});
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/api/astra' || url.pathname === googleCallbackPath) return await api(request, response, url);
    if (url.pathname === '/api/figure_extract') {
      assert.equal(request.headers['x-astra-account'], account.id);
      assert.equal(request.headers['x-astra-figure'], 'extract');
      assert.equal(request.method, 'POST');
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const image = Buffer.concat(chunks);
      assert.ok(image.length && !image.equals(originalBytes), 'recognition receives only the selected crop');
      const points = [[100, 195], [260, 195], [415, 235]];
      return url.searchParams.get('mode') === 'trace'
        ? send(response, 200, {paths: [{points: [...points, points[0]], color: '#16161a'}]})
        : send(response, 200, {nodes: [], edges: [{points, start: false, end: true}]});
    }
    const path = resolve(siteRoot, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
    const contentType = mime[extname(path)];
    if (!path.startsWith(siteRoot + sep) || !contentType) {
      return send(response, 404, {error: '파일을 찾을 수 없어요.'});
    }
    return send(response, 200, await readFile(path), {'content-type': contentType});
  } catch (error) {
    serverErrors.push(error);
    if (!response.headersSent) send(response, 500, {error: error.message});
    else response.end();
  }
});

async function start() {
  await new Promise((fulfill, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', fulfill);
  });
  return 'http://127.0.0.1:' + server.address().port;
}

async function browserContext(browser, options, errors, label, cdn = route => route.abort()) {
  const context = await browser.newContext(options);
  await context.route('https://cdn.jsdelivr.net/**', cdn);
  await context.route(googleLogo, route => route.abort());
  context.setDefaultTimeout(8000);
  context.on('page', opened => opened.on('pageerror', error => errors.push(label + ': ' + error.message)));
  const page = await context.newPage();
  return {context, page};
}

async function renderedMathReader(browser, origin, errors) {
  // Let Chromium check the production links' integrity against the exact local release.
  const require = createRequire(import.meta.url);
  const distribution = dirname(require.resolve('katex'));
  const served = new Set();
  const serveKatex = async route => {
    const path = new URL(route.request().url()).pathname;
    const file = path.startsWith(katexPath) ? path.slice(katexPath.length) : '';
    const contentType = katexMime[extname(file)];
    if (!contentType || !/^(?:katex\.min\.(?:js|css)|fonts\/[a-z0-9_-]+\.(?:woff2?|ttf))$/i.test(file)) {
      return route.abort();
    }
    try {
      const bytes = await readFile(resolve(distribution, file));
      await route.fulfill({status: 200, headers: {
        'content-type': contentType, 'access-control-allow-origin': '*',
      }, body: bytes});
      served.add(file);
    } catch (error) {
      errors.push('Rendered math fixture could not serve ' + file + ': ' + error.message);
      await route.abort();
    }
  };
  const {context, page} = await browserContext(browser, {
    viewport: {width: 320, height: 800}, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  }, errors, 'rendered math reader', serveKatex);

  try {
    await page.goto(origin + '/read.html?share=' + typesetShare);
    await page.getByRole('heading', {name: typesetTitle, level: 1, exact: true}).waitFor({state: 'visible'});
    const display = page.locator('#reader-section-list .katex-display');
    await display.locator('math[display="block"]').waitFor({state: 'attached'});
    assert.equal(await display.locator('annotation[encoding="application/x-tex"]').textContent(), typesetBody);
    const inline = page.locator('#reader-transcript-body .katex');
    assert.equal(await inline.locator('math').count(), 1);
    assert.equal(await inline.locator('annotation[encoding="application/x-tex"]').textContent(), 'g(t)=t^2');

    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts).filter(font => font.status === 'loaded').map(font => font.family);
    });
    assert.ok(fonts.some(name => name.includes('KaTeX_')), 'Chromium loads a typesetting font');
    assert.ok(served.has('katex.min.js') && served.has('katex.min.css'), 'pinned production KaTeX assets loaded');
    assert.ok([...served].some(name => name.startsWith('fonts/')), 'KaTeX font comes from its distribution');

    for (const width of [320, 390]) {
      await page.setViewportSize({width, height: 800});
      const rendered = await display.locator('.katex-html').evaluate(node => {
        const box = node.getBoundingClientRect();
        const pane = node.closest('.math-block');
        return {
          width: box.width, height: box.height, fontSize: parseFloat(getComputedStyle(node).fontSize),
          paneWidth: pane.clientWidth, paneScroll: pane.scrollWidth, paneOverflow: getComputedStyle(pane).overflowX,
        };
      });
      assert.ok(rendered.width > 0 && rendered.height > 0 && rendered.fontSize > 8, 'formula layout remains readable at ' + width + 'px');
      if (rendered.paneScroll > rendered.paneWidth + 1) {
        assert.match(rendered.paneOverflow, /^(auto|scroll)$/, 'wide formula scrolls within the math pane');
      }
      await assertNoHorizontalOverflow(page, width + 'px rendered reader');
    }
  } finally {
    await context.close();
  }
}

async function sourceSection(page) {
  await page.getByRole('tab', {name: '원본 연결', exact: true}).click();
  const section = page.locator('#view-source');
  await section.waitFor({state: 'visible'});
  return section;
}

function action(scope, name) {
  return scope.getByRole('button', {name, exact: true});
}

async function titles(section) {
  return section.getByRole('list', {name: '정리 순서'}).locator('.sl-list-name').allTextContents();
}

async function assertNoHorizontalOverflow(page, viewport) {
  const dimensions = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  assert.ok(dimensions.document <= dimensions.viewport + 1, viewport + ' overflows horizontally: ' + JSON.stringify(dimensions));
}

async function clickAt(target, x, y) {
  const bounds = await target.boundingBox();
  assert.ok(bounds && bounds.width > 25 && bounds.height > 25, 'photo overlay has usable dimensions');
  await target.click({position: {x: Math.floor(bounds.width * x), y: Math.floor(bounds.height * y)}});
}

function closeTo(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 0.025, label + ' expected ' + expected + ', received ' + actual);
}

async function saveOwner(page) {
  await page.waitForFunction(() => document.getElementById('save-status')?.textContent === '저장됨');
}

async function signIn(page, origin) {
  await page.goto(origin);
  const login = page.getByRole('region', {name: '로그인', exact: true});
  await login.getByText('Google 계정으로 가입하거나 로그인해 주세요.', {exact: true}).waitFor({state: 'visible'});
  assert.equal(await login.getByRole('textbox').count(), 0);
  const google = action(login, 'Google로 계속하기');
  assert.equal(await google.locator('img').getAttribute('src'), googleLogo);
  await google.click();
  await page.getByRole('heading', {name: noteTitle, exact: true, level: 1}).waitFor({state: 'visible'});
  await page.getByText(account.email, {exact: true}).waitFor({state: 'visible'});
  assert.deepEqual(evidence.googleStarts.at(-1), {});
}

async function googleReturn(browser, origin, errors) {
  const {context, page} = await browserContext(browser, {}, errors, 'Google deep link');
  const link = {note: draft.id, block: draft.board.sourceBlocks[1].id};
  const destination = origin + '/?' + new URLSearchParams(link);
  const login = page.getByRole('region', {name: '로그인', exact: true});
  try {
    await page.goto(destination);
    for (const [result, message] of [
      ['cancelled', 'Google 로그인이 취소됐어요. 다시 시도할 수 있어요.'],
      ['error', 'Google 로그인에 실패했어요. 다시 시도해 주세요.'],
    ]) {
      nextGoogleResult = result;
      await action(login, 'Google로 계속하기').click();
      await login.getByText(message, {exact: true}).waitFor({state: 'visible'});
      assert.equal(page.url(), destination, 'return marker is removed and private link preserved');
      assert.deepEqual(evidence.googleStarts.at(-1), link);
    }
    await action(login, 'Google로 계속하기').click();
    const math = page.locator('#view-source').getByLabel('LaTeX 수식');
    await math.waitFor({state: 'visible'});
    assert.equal(await math.inputValue(), approvedMath);
    assert.equal(page.url(), destination);
  } finally {
    nextGoogleResult = 'owner';
    await context.close();
  }
}

async function googleReauthentication(page, context) {
  const login = page.getByRole('region', {name: '로그인', exact: true});
  const source = page.locator('#view-source');
  const field = source.getByLabel('내용', {exact: true});
  const drafted = (await field.inputValue()) + '\n로그인 이후 저장 확인';
  await context.clearCookies();
  await field.fill(drafted);
  await action(page, '저장').click();
  await login.waitFor({state: 'visible'});
  const link = page.url();
  for (const [result, email] of [['other', otherAccount.email], ['owner', account.email]]) {
    nextGoogleResult = result;
    const [tab] = await Promise.all([context.waitForEvent('page'), action(login, 'Google로 계속하기').click()]);
    await tab.getByText(email, {exact: true}).waitFor({state: 'visible'});
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();
    assert.equal(page.url(), link, 'reauthentication leaves the editing tab in place');
    assert.equal(await field.inputValue(), drafted);
    await action(page, '저장').click();
    if (result === 'other') {
      await page.getByText('로그인 계정이 바뀌었어요.', {exact: true}).waitFor({state: 'visible'});
      assert.notEqual(draft.board.sourceBlocks[0].body, drafted);
    }
  }
  await saveOwner(page);
  assert.equal(draft.board.sourceBlocks[0].body, drafted);
}

async function checkCropImage(page, rect) {
  assert.equal(evidence.regions.length, 1, 'exactly one selected region reaches the mocked service');
  const {bytes, type} = evidence.regions[0];
  const dimensions = await page.evaluate(async ({base64, type}) => {
    const bytes = Uint8Array.from(atob(base64), value => value.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], {type}));
    const dimensions = {width: bitmap.width, height: bitmap.height};
    bitmap.close();
    return dimensions;
  }, {base64: bytes.toString('base64'), type});
  const width = originalBytes.readUInt32BE(16);
  const height = originalBytes.readUInt32BE(20);
  assert.ok(dimensions.width > 0 && dimensions.width < width, 'encoded width belongs to the crop');
  assert.ok(dimensions.height > 0 && dimensions.height < height, 'encoded height belongs to the crop');
  assert.ok(Math.max(dimensions.width, dimensions.height) <= 1900, 'crop stays within the pixel limit');
  const expectedWidth = Math.ceil((rect.x + rect.w) * width) - Math.floor(rect.x * width);
  const expectedHeight = Math.ceil((rect.y + rect.h) * height) - Math.floor(rect.y * height);
  assert.ok(Math.abs(dimensions.width - expectedWidth) <= 1, 'encoded width matches the selected rectangle');
  assert.ok(Math.abs(dimensions.height - expectedHeight) <= 1, 'encoded height matches the selected rectangle');
}

async function addSubject(page) {
  const name = '선형대수';
  const subjectList = page.getByRole('navigation', {name: '과목', exact: true});
  const subject = subjectList.getByRole('button', {name: new RegExp(name)});
  await action(subjectList, '과목 추가').click();
  const form = page.getByRole('dialog', {name: '과목 추가'});
  await form.getByLabel('과목 이름').fill(name);
  await action(form, '추가').click();
  await subject.waitFor({state: 'visible'});
  assert.equal(await subject.getAttribute('aria-pressed'), 'true');
  await page.locator('#notes').getByText('해당 노트가 없어요.', {exact: true}).waitFor({state: 'visible'});

  await page.reload();
  await subject.click();
  await action(page, '새 노트').click();
  const noteForm = page.locator('#note-dialog');
  assert.equal(await noteForm.getByLabel('과목', {exact: true}).inputValue(), name);
  await noteForm.getByLabel('제목', {exact: true}).fill('벡터공간 첫 강의');
  await action(noteForm, '확인').click();
  await page.getByRole('heading', {name: '벡터공간 첫 강의', level: 1}).waitFor({state: 'visible'});
  assert.equal(addedNotes[0].subject, name);
  assert.equal(await subject.getAttribute('aria-pressed'), 'true');
}

async function reviewCropDraft(page, source) {
  await saveOwner(page);
  const original = structuredClone(draft.board.sourceBlocks[0]);
  const savedRevision = draft.revision;
  assert.equal(original.body, initialMath);
  const preview = action(source, '선택 구역 AI 초안');
  await preview.click();
  const dialog = page.getByRole('dialog', {name: '선택 구역 AI 초안'});
  const draftField = dialog.getByLabel('전사 초안', {exact: true});
  assert.equal(await draftField.inputValue(), initialMath);
  await action(dialog, '구역 전사').click();
  await page.waitForFunction(text => document.getElementById('ai-result')?.value === text, generatedMath);
  await checkCropImage(page, original.rect);
  await draftField.fill(approvedMath);
  assert.equal(await draftField.inputValue(), approvedMath);
  assert.equal(draft.revision, savedRevision);
  assert.deepEqual(draft.board.sourceBlocks[0], original, 'reviewing a draft preserves the stored math');

  await action(dialog, '닫기').click();
  await dialog.waitFor({state: 'hidden'});
  assert.equal(await source.getByLabel('LaTeX 수식').inputValue(), initialMath);
  await preview.click();
  assert.equal(await draftField.inputValue(), initialMath, 'a dismissed draft does not replace the block');
  await draftField.fill(approvedMath);
  await action(dialog, '이 블록에 적용').click();
  await dialog.waitFor({state: 'hidden'});
  assert.equal(await source.getByLabel('LaTeX 수식').inputValue(), approvedMath);
  await saveOwner(page);
  assert.equal(draft.board.sourceBlocks[0].body, approvedMath);
  assert.deepEqual(draft.board.sourceBlocks[0].rect, original.rect);
}

async function editAndAnchor(page) {
  const source = await sourceSection(page);
  const sourceTab=page.getByRole('tab',{name:'원본 연결',exact:true});
  await sourceTab.press('End');
  await page.getByRole('tabpanel',{name:'읽기',exact:true}).waitFor({state:'visible'});
  await page.getByRole('tab',{name:'읽기',exact:true}).press('Home');
  await page.getByRole('tabpanel',{name:'보드',exact:true}).waitFor({state:'visible'});
  await page.getByRole('tab',{name:'보드',exact:true}).press('ArrowRight');
  await source.waitFor({state:'visible'});
  await action(source, '수식 추가').click();
  await source.getByLabel('구역 제목').fill(mathTitle);
  await action(source, '분수').click();
  assert.equal(await source.getByLabel('LaTeX 수식').inputValue(), '\\frac{a}{b}');
  await source.getByLabel('LaTeX 수식').fill(initialMath);
  assert.equal(await source.locator('.sl-math-preview').innerText(), initialMath);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable:true, value:{async writeText(value){document.body.dataset.testMathCopy=value;}},
  }));
  await action(source, 'LaTeX 복사').click();
  await page.waitForFunction(formula => document.body.dataset.testMathCopy===formula,initialMath);
  assert.equal(await action(source, '선택 구역 AI 초안').isEnabled(), false);

  await action(source, '사진에서 범위 지정').click();
  const picker = action(source, '사진에서 모서리 선택');
  await clickAt(picker, 0.67, 0.72);
  await clickAt(picker, 0.15, 0.20);
  await source.locator('.sl-region').waitFor({state: 'visible'});
  await reviewCropDraft(page, source);

  await action(source, '텍스트 추가').click();
  await source.getByLabel('구역 제목').fill(textTitle);
  await source.getByLabel('내용', {exact: true}).fill(searchTerm + '을 다시 확인한다.');
  await action(source, '앞으로').click();
  assert.deepEqual(await titles(source), [textTitle, mathTitle]);
  await saveOwner(page);

  const blocks = draft.board.sourceBlocks;
  assert.deepEqual(blocks.map(block => block.title), [textTitle, mathTitle]);
  assert.equal(blocks[0].body, searchTerm + '을 다시 확인한다.');
  assert.equal(blocks[1].body, approvedMath);
  assert.equal(blocks[1].page, 1);
  closeTo(blocks[1].rect.x, 0.15, 'anchor x');
  closeTo(blocks[1].rect.y, 0.20, 'anchor y');
  closeTo(blocks[1].rect.w, 0.52, 'anchor width');
  closeTo(blocks[1].rect.h, 0.52, 'anchor height');
}

async function reloadAndSearch(page) {
  await page.reload();
  await page.locator('#view-source').waitFor({state: 'visible'});
  assert.deepEqual(await titles(page.locator('#view-source')), [textTitle, mathTitle]);
  await page.getByRole('tab', {name: '보드', exact: true}).click();

  await page.getByRole('searchbox', {name: '노트 검색'}).fill(searchTerm);
  const match = page.locator('#notes').getByRole('button', {name: new RegExp(textTitle)});
  assert.match(await match.innerText(), new RegExp(textTitle));
  await match.click();
  const region = page.locator('#view-source');
  await region.waitFor({state: 'visible'});
  assert.equal(await region.getByLabel('구역 제목').inputValue(), textTitle);
  assert.equal(await region.getByLabel('내용', {exact: true}).inputValue(), searchTerm + '을 다시 확인한다.');
}

async function reloadPrivateLink(page) {
  const source = page.locator('#view-source');
  const blockId = draft.board.sourceBlocks[1].id;
  await source.getByRole('list', {name: '정리 순서'}).getByRole('button', {name: new RegExp(mathTitle)}).click();
  const isMathLink = url => url.searchParams.get('note') === draft.id && url.searchParams.get('block') === blockId;
  await page.waitForURL(isMathLink);
  const link = page.url();
  preferDecoy = true;
  try {
    await page.reload();
    await page.getByRole('heading', {name: noteTitle, exact: true, level: 1}).waitFor({state: 'visible'});
    assert.equal(await source.getByLabel('구역 제목').inputValue(), mathTitle);
    assert.equal(await source.getByLabel('LaTeX 수식').inputValue(), approvedMath);
    assert.equal(page.url(), link, 'the saved note and non-default block survive reload');
  } finally {
    preferDecoy = false;
  }
  await source.getByRole('list', {name: '정리 순서'}).getByRole('button', {name: new RegExp(textTitle)}).click();
}

async function openPublication(page) {
  await action(page, '공유').click();
  const dialog = page.getByRole('dialog', {name: '읽기 링크 공유'});
  await dialog.waitFor({state: 'visible'});
  return dialog;
}

async function publish(page, origin) {
  const dialog = await openPublication(page);
  await dialog.getByText('현재 비공개예요.', {exact: true}).waitFor({state: 'visible'});
  const includeOriginal = dialog.getByRole('checkbox', {name: '원본 파일 전체도 포함', exact: true});
  assert.equal(await includeOriginal.isChecked(), false, 'original publication is opt-in');
  await includeOriginal.check();
  await action(dialog, '읽기 링크 만들기').click();
  const address = dialog.getByLabel('공개본 주소');
  await address.waitFor({state: 'visible'});
  const url = origin + '/read.html?share=' + share;
  assert.equal(await address.inputValue(), url);
  assert.equal(await dialog.getByRole('link', {name: '공개본 보기'}).getAttribute('href'), url);
  assert.equal(await dialog.getByRole('link', {name: '공개본 보기'}).getAttribute('target'), '_blank');
  assert.deepEqual(evidence.published, [{revision: draft.revision, includeOriginal: true}]);
  await action(dialog, '닫기').click();
  return url;
}

async function readPublication(viewer, url) {
  await viewer.goto(url);
  await viewer.getByRole('heading', {name: noteTitle, exact: true, level: 1}).waitFor({state: 'visible'});
  assert.deepEqual(await viewer.locator('#reader-section-list').getByRole('heading', {level: 3}).allTextContents(), [textTitle, mathTitle]);
  const outline = viewer.locator('#reader-outline');
  const transcriptHeading = viewer.locator('#reader-transcript').getByRole('heading', {name: '읽기 전 확인', exact: true});
  const transcriptLink = outline.getByRole('link', {name: '읽기 전 확인', exact: true});
  assert.equal(await transcriptLink.getAttribute('href'), '#' + encodeURIComponent(await transcriptHeading.getAttribute('id')));
  const mathLink = outline.getByRole('link', {name: mathTitle, exact: true});
  const mathHash = await mathLink.getAttribute('href');
  await mathLink.click();
  await viewer.waitForURL(url => url.hash.startsWith('#source-'));
  await outline.getByRole('link', {name: '정리 구역', exact: true}).click();
  await viewer.waitForURL(url => url.hash === '#reader-sections');
  await action(viewer, mathTitle + '의 원본 위치 보기').click();
  const mask = viewer.locator('.reader-mask');
  await mask.waitFor({state: 'visible'});
  closeTo(await mask.evaluate(element => parseFloat(element.style.width) / 100), draft.board.sourceBlocks[1].rect.w, 'public anchor width');
  const back = viewer.getByRole('link', {name: '정리 구역으로 돌아가기', exact: true});
  assert.equal(await back.getAttribute('href'), mathHash);
  await back.click();
  await viewer.waitForURL(url => url.hash === mathHash);
  assert.equal(await viewer.getByRole('button', {name: '저장', exact: true}).count(), 0);
  assert.equal(await viewer.locator('[contenteditable]:not([contenteditable="false"]), textarea, #google-login').count(), 0);
}

async function waitForOutdatedPublication(dialog) {
  await dialog.getByText(/^작업본에 새 편집 내용이 있어요\. 공개본을 갱신하면 반영돼요\./).waitFor({state: 'visible'});
}

async function checkPrintLayout(reader) {
  const print = action(reader, '인쇄');
  await print.waitFor({state: 'visible'});
  await reader.evaluate(() => {
    window.print = () => { document.body.dataset.testPrintRequested = 'true'; };
  });
  await print.click();
  assert.equal(await reader.locator('body').getAttribute('data-test-print-requested'), 'true');
  await reader.emulateMedia({media: 'print'});
  await print.waitFor({state: 'hidden'});
  await reader.locator('#reader-outline').waitFor({state: 'hidden'});
  await reader.getByRole('heading', {name: privateTitle, exact: true, level: 3}).waitFor({state: 'visible'});
  await reader.locator('#reader-original-view img').waitFor({state: 'visible'});
  const pdf = await reader.pdf({format: 'A4'});
  assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-');
  assert.ok(pdf.length > 1_000, 'the print view creates a PDF in Chromium');
}

async function savedDraftPreview(owner, visitor, sharedUrl, origin) {
  const dialog = await openPublication(owner);
  await waitForOutdatedPublication(dialog);
  const preview = dialog.getByRole('link', {name: '저장본 미리보기', exact: true});
  const original = dialog.getByRole('checkbox', {name: '원본 파일 전체도 포함', exact: true});
  assert.equal(await original.isChecked(), false, 'the saved preview omits the original by default');
  const plainUrl = origin + '/read.html?preview=lecture';
  const withOriginalUrl = plainUrl + '&original=1';
  assert.equal(await preview.getAttribute('href'), plainUrl);
  assert.equal(await dialog.getByLabel('공개본 주소').inputValue(), sharedUrl);

  const beforePlain = evidence.requests.length;
  const [plain] = await Promise.all([owner.waitForEvent('popup'), preview.click()]);
  await plain.getByText('내 저장본 미리보기', {exact: true}).waitFor({state: 'visible'});
  await plain.getByRole('heading', {name: privateTitle, level: 3, exact: true}).waitFor({state: 'visible'});
  assert.equal(plain.url(), plainUrl);
  assert.equal(await plain.locator('meta[name="referrer"]').getAttribute('content'), 'no-referrer');
  assert.equal(await plain.locator('#reader-original-view img').count(), 0);
  assert.ok(evidence.requests.slice(beforePlain).some(request => request.route === 'notes/lecture' && request.owner));
  assert.ok(!evidence.requests.slice(beforePlain).some(request => request.route === 'notes/lecture/file'));
  await plain.close();

  await original.check();
  assert.equal(await preview.getAttribute('href'), withOriginalUrl);
  assert.equal(await dialog.getByLabel('공개본 주소').inputValue(), sharedUrl, 'preview checkbox does not alter the public link');

  const beforeDenied = evidence.requests.length;
  const denied = await visitor.newPage();
  await denied.goto(withOriginalUrl);
  await denied.getByText('필기실에 로그인한 뒤 미리보기를 다시 여세요.', {exact: true}).waitFor({state: 'visible'});
  assert.equal(await denied.getByRole('heading', {name: privateTitle, exact: true}).count(), 0);
  assert.equal(await denied.locator('#reader-original-view img').count(), 0);
  const deniedRequests = evidence.requests.slice(beforeDenied);
  assert.ok(deniedRequests.some(request => request.route === 'notes/lecture' && !request.owner));
  assert.ok(!deniedRequests.some(request => request.route === 'notes/lecture/file'));
  await denied.close();

  const beforeOriginal = evidence.requests.length;
  const [full] = await Promise.all([owner.waitForEvent('popup'), preview.click()]);
  await full.getByRole('heading', {name: privateTitle, level: 3, exact: true}).waitFor({state: 'visible'});
  await full.getByRole('img', {name: source.name, exact: true}).waitFor({state: 'visible'});
  await full.waitForFunction(() => document.querySelector('#reader-original-view img')?.naturalWidth > 0);
  assert.equal(full.url(), withOriginalUrl);
  assert.ok(evidence.requests.slice(beforeOriginal).some(request => request.route === 'notes/lecture/file' && request.owner));
  assert.equal(evidence.published.length, 1, 'saved preview does not publish a snapshot');
  await checkPrintLayout(full);
  await full.close();
  await action(dialog, '닫기').click();
}

let browser;
const browserErrors = [];
try {
  const origin = await start();
  browser = await chromium.launch();
  const {context: ownerContext, page: ownerPage} = await browserContext(
    browser, {viewport: {width: 1360, height: 960}}, browserErrors, 'desktop owner',
  );
  await signIn(ownerPage, origin);
  await editAndAnchor(ownerPage);
  await assertNoHorizontalOverflow(ownerPage, 'desktop source editor');
  await reloadAndSearch(ownerPage);
  await reloadPrivateLink(ownerPage);
  await googleReturn(browser, origin, browserErrors);
  await googleReauthentication(ownerPage, ownerContext);
  const sharedUrl = await publish(ownerPage, origin);

  const {context: visitor, page: viewer} = await browserContext(browser, {
    viewport: {width: 820, height: 1180}, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  }, browserErrors, 'iPad size reader');
  const forbidden = await visitor.request.get(origin + routeUrl('notes'));
  assert.equal(forbidden.status(), 401);
  await readPublication(viewer, sharedUrl);
  await assertNoHorizontalOverflow(viewer, 'iPad size reader');
  const patch = await visitor.request.patch(origin + routeUrl('public/' + share), {data: {title: '수정'}});
  assert.equal(patch.status(), 405);
  assert.ok(evidence.requests.some(request => request.route === 'public/' + share && request.method === 'GET' && !request.owner));
  assert.ok(evidence.requests.some(request => request.route === 'public/' + share + '/original' && !request.owner));
  assert.ok(!evidence.requests.some(request => request.route === 'notes/lecture/file' && !request.owner));

  await ownerPage.locator('#view-source').getByLabel('구역 제목').fill(privateTitle);
  await saveOwner(ownerPage);
  assert.equal(draft.board.sourceBlocks[0].title, privateTitle);
  await viewer.reload();
  await viewer.getByRole('heading', {name: textTitle, exact: true, level: 3}).waitFor({state: 'visible'});
  assert.equal(await viewer.getByRole('heading', {name: privateTitle, exact: true}).count(), 0);
  await savedDraftPreview(ownerPage, visitor, sharedUrl, origin);

  const {page: phone} = await browserContext(browser, {
    viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    storageState: await ownerContext.storageState(),
  }, browserErrors, '390px owner');
  await phone.goto(origin);
  const mobileSource = phone.locator('#view-source');
  await mobileSource.waitFor({state: 'visible'});
  assert.deepEqual(await titles(mobileSource), [privateTitle, mathTitle]);
  await mobileSource.getByRole('button', {name: new RegExp(mathTitle)}).tap();
  assert.equal(await mobileSource.getByLabel('구역 제목').inputValue(), mathTitle);
  await mobileSource.locator('.sl-region').waitFor({state: 'visible'});
  await assertNoHorizontalOverflow(phone, '390px source editor');
  await action(phone, '노트 목록 열기').tap();
  await phone.getByRole('searchbox', {name: '노트 검색'}).fill(searchTerm);
  await phone.locator('#notes').getByRole('button', {name: new RegExp(privateTitle)}).tap();
  assert.equal(await mobileSource.getByLabel('구역 제목').inputValue(), privateTitle);

  const dialog = await openPublication(ownerPage);
  await waitForOutdatedPublication(dialog);
  ownerPage.once('dialog', modal => modal.accept());
  await action(dialog, '공개 중지').click();
  await dialog.getByText('현재 비공개예요.', {exact: true}).waitFor({state: 'visible'});
  await viewer.reload();
  await viewer.getByText('공유가 중지되었거나 사용할 수 없는 링크예요.', {exact: true}).waitFor({state: 'visible'});
  await renderedMathReader(browser, origin, browserErrors);
  await action(dialog, '닫기').click();
  await testFigures(ownerPage);
  await addSubject(ownerPage);

  assert.deepEqual(browserErrors, [], 'browser JavaScript errors');
  assert.deepEqual(serverErrors.map(error => error.message), [], 'fixture server errors');
  assert.ok(evidence.persisted.length >= 2, 'draft round trips reached the fixture server');
  console.log('Astra browser smoke passed for Google sign-in, subject creation, draft recovery, cropped drafts, deep links, touch layouts, snapshots, author preview, printing and 320/390px typeset math.');
} catch (error) {
  if (browserErrors.length) console.error('Browser errors:', browserErrors);
  if (serverErrors.length) console.error('Mock API errors:', serverErrors.map(error => error.message));
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

async function testFigures(page) {
  const source = page.locator('#view-source');
  const figure = page.locator('#figure-dialog');
  const toolbar = source.getByRole('region', {name: '그림 도구'});
  const insert = async () => {
    await figure.getByRole('button', {name: '노트에 넣기', exact: true}).click();
    await figure.waitFor({state: 'hidden'});
    await saveOwner(page);
    return draft.board.sourceBlocks.find(block => block.title === '실험용 그림');
  };
  await page.locator('#tab-source').click();
  await source.getByRole('button', {name: '그림 설명 추가', exact: true}).click();
  await source.getByLabel('구역 제목').fill('실험용 그림');
  await source.getByText('숫자로 범위 지정', {exact: true}).click();
  const fields = source.locator('input[type="number"]');
  for (const [index, value] of ['10', '10', '50', '50'].entries()) await fields.nth(index).fill(value);
  await source.getByRole('button', {name: '범위 적용', exact: true}).click();

  await toolbar.getByRole('button', {name: '이미지 그대로 넣기', exact: true}).click();
  await figure.locator('img.figure-preview').waitFor();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    figure.getByRole('button', {name: 'JPG 저장', exact: true}).click(),
  ]);
  assert.equal(download.suggestedFilename(), '실험용 그림.jpg');
  assert.deepEqual((await readFile(await download.path())).subarray(0, 3), Buffer.from([255, 216, 255]));
  const photo = await insert();
  assert.equal(photo.figure.kind, 'image');
  const rect = photo.rect;
  await page.locator('#tab-read').click();
  await page.locator('#reading-figures img[alt="실험용 그림"]').waitFor();
  await page.locator('#tab-source').click();

  await toolbar.getByRole('button', {name: '편집 가능한 선으로 정리', exact: true}).click();
  await figure.locator('.excalidraw canvas').first().waitFor();
  const arrow = await insert();
  assert.deepEqual(arrow.rect, rect);
  assert.equal(arrow.figure.elements[0].type, 'arrow');
  assert.equal(arrow.figure.elements[0].points.length, 3);
  assert.equal(arrow.figure.elements[0].endArrowhead, 'arrow');
  await toolbar.getByRole('button', {name: '그림 편집 · JPG 저장', exact: true}).click();
  const canvas = figure.locator('.excalidraw__canvas.interactive');
  await canvas.waitFor();
  const staticCanvas = figure.locator('.excalidraw__canvas.static');
  const ink = await staticCanvas.evaluate(el => {
    const {width, height} = el;
    const data = el.getContext('2d').getImageData(0, 0, width, height).data;
    const bounds = el.getBoundingClientRect();
    let left = width, right = -1;
    const columns = new Map();
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 150 || data[i] > 100 || data[i + 1] > 100 || data[i + 2] > 100) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        if (!columns.has(x)) columns.set(x, y);
      }
    }
    const position = fraction => {
      const x = Math.round(left + (right - left) * fraction);
      return [bounds.x + x * bounds.width / width, bounds.y + columns.get(x) * bounds.height / height];
    };
    return {shaft: position(.2), vertex: position(160 / 315)};
  });
  await page.mouse.click(...ink.shaft);
  await page.keyboard.down('Control');
  await page.mouse.dblclick(...ink.shaft);
  await page.keyboard.up('Control');
  await page.mouse.move(...ink.vertex);
  await page.mouse.down();
  await page.mouse.move(ink.vertex[0], ink.vertex[1] + 40, {steps: 8});
  await page.mouse.up();
  const dragged = await insert();
  assert.ok(Math.abs(dragged.figure.elements[0].points[1][1]) > 20, 'moving the vertex must update the saved arrow');

  await toolbar.getByRole('button', {name: '윤곽을 선으로 바꾸기', exact: true}).click();
  await figure.locator('.excalidraw canvas').first().waitFor();
  const trace = await insert();
  assert.equal(trace.figure.elements[0].type, 'line');
  assert.deepEqual(trace.figure.elements[0].points.at(-1), trace.figure.elements[0].points[0]);

  await toolbar.getByRole('button', {name: '그래프 좌표 가져오기', exact: true}).click();
  assert.equal(await figure.getByRole('link', {name: 'WebPlotDigitizer 열기'}).getAttribute('href'), 'https://automeris.io/wpd/');
  await figure.getByLabel('좌표 CSV 가져오기').setInputFiles({
    name: 'points.csv', mimeType: 'text/csv', buffer: Buffer.from('X,Y\n0,0\n1,3\n2,1\n'),
  });
  await figure.locator('.excalidraw canvas').first().waitFor();
  const graph = await insert();
  assert.deepEqual(graph.figure.elements.map(element => element.type).slice(0, 3), ['arrow', 'arrow', 'line']);
  assert.equal(graph.figure.elements[2].points.length, 3);
}
