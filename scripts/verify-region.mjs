import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {handle} from '../api/astra.js';
import cloudflare from '../worker/index.js';
import {requestTranscription} from '../worker/region.js';

const HOST = 'https://astra.example';
const OWNER = '51000000-0000-4000-8000-000000000001';
const ORIGINAL_ID = '51000000-0000-4000-8000-000000000020';
const REPLACEMENT_ID = '51000000-0000-4000-8000-000000000022';
const ORIGINAL_BYTES = Buffer.from([255, 216, 255, 21, 32, 43, 255, 217]);
const PNG_CROP = await readFile(new URL('../web/assets/frobenius.png', import.meta.url));
const JPEG_CROP = Buffer.from([255, 216, 255, 10, 255, 217]);
const PADDLE = {
  ASTRA_PADDLE_OCR_URL: 'https://paddle.example/layout-parsing',
  ASTRA_PADDLE_OCR_API_KEY: 'self-hosted-paddle-token',
};
const ENV = {
  OPENAI_API_KEY: 'test-token',
  ASTRA_AI_USER_ID: OWNER,
  SUPABASE_URL: 'https://astra-test.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test',
};

function fixture(t, runtime, env = ENV) {
  const scope = runtime === 'supabase' ? OWNER + '/lecture-note/' : 'note-originals/';
  const row = {
    id: 'lecture-note', title: '강의 필기', subject: '선형대수', body: '',
    board: {cards: [], edges: [], strokes: []},
    revision: 9, attachment_key: scope + ORIGINAL_ID, attachment_type: 'image/jpeg', attachment_name: '원본.jpg',
  };
  const state = {row, originals: [], requests: [], response: '원본 전사'};

  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (url.href === env.ASTRA_PADDLE_OCR_URL) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.authorization, 'Bearer ' + env.ASTRA_PADDLE_OCR_API_KEY);
      assert.equal(options.redirect, 'error');
      state.requests.push(JSON.parse(options.body));
      if (state.upstreamError) return Response.json(state.upstreamError.body, {status: state.upstreamError.status});
      return Response.json(state.response);
    }
    if (url.href === env.ASTRA_VISION_URL) {
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.authorization, 'Bearer ' + env.ASTRA_VISION_API_KEY);
      assert.equal(options.redirect, 'error');
      state.requests.push(JSON.parse(options.body));
      if (state.upstreamError) return Response.json(state.upstreamError.body, {status: state.upstreamError.status});
      return Response.json({choices: [{message: {content: state.response}, finish_reason: 'stop'}]});
    }
    if (url.origin === 'https://api.openai.com') {
      assert.ok(env.OPENAI_API_KEY, 'An external model needs no OpenAI API request.');
      assert.equal(url.pathname, '/v1/responses');
      assert.equal(options.method, 'POST');
      const data = JSON.parse(options.body);
      assert.equal(data.store, false);
      state.requests.push(data);
      return Response.json({output: [{content: [{type: 'output_text', text: state.response}]}]});
    }
    assert.equal(runtime, 'supabase');
    assert.equal(url.origin, ENV.SUPABASE_URL);
    assert.equal(options.headers.get('authorization'), 'Bearer owner-token');
    if (url.pathname === '/auth/v1/user') return Response.json({id: OWNER, email: 'owner@example.com'});
    if (url.pathname === '/rest/v1/astra_notes') {
      assert.equal(options.method, 'GET', 'Draft transcription does not change notes.');
      assert.equal(url.searchParams.get('owner_id'), 'eq.' + OWNER);
      assert.equal(url.searchParams.get('id'), 'eq.' + row.id);
      return Response.json([row]);
    }
    if (url.pathname === '/storage/v1/object/sign/astra-originals/' + row.attachment_key) {
      assert.equal(options.method, 'POST');
      state.originals.push(row.attachment_key);
      return Response.json({signedURL: '/object/sign/astra-originals/' + row.attachment_key + '?signed'});
    }
    if (url.pathname === '/storage/v1/object/astra-originals/' + row.attachment_key) {
      assert.equal(options.method, 'GET');
      state.originals.push(row.attachment_key);
      return new Response(ORIGINAL_BYTES);
    }
    assert.fail('Unexpected upstream: ' + url.href);
  });

  const workerEnv = {
    ...env,
    DB: {
      prepare(sql) {
        assert.match(sql, /^SELECT \* FROM notes WHERE owner_id = \? AND id = \?$/);
        return {bind(owner, id) {
          assert.equal(owner, 'owner@example.com');
          assert.equal(id, row.id);
          return {first: async () => ({...row, board: JSON.stringify(row.board)})};
        }};
      },
    },
    BUCKET: {
      async get(key) {
        assert.equal(key, row.attachment_key);
        state.originals.push(key);
        return new Response(ORIGINAL_BYTES);
      },
    },
  };
  const ctx = {access: {getIdentity: async () => ({email: 'owner@example.com'})}};
  function call(path, options = {}) {
    const {source, ...init} = options;
    const headers = new Headers(init.headers);
    const query = new URLSearchParams();
    if (source !== undefined) query.set('source', source);
    if (runtime === 'supabase') {
      headers.set('cookie', '__Host-astra-access=owner-token');
      query.set('route', path);
      return handle(new Request(HOST + '/api/astra?' + query, {...init, headers}), env);
    }
    return cloudflare.fetch(new Request(HOST + '/api/' + path + '?' + query, {...init, headers}), workerEnv, ctx);
  }
  return {...state, state, scope, call, notes: 'notes/' + row.id};
}

function crop(kind, image, type = 'image/png', extra = {}) {
  return {
    method: 'POST',
    headers: {'content-type': type, ...(kind === null ? {} : {'x-astra-region-kind': kind}), ...extra},
    body: image,
  };
}

test('PDF recognition sends only the selected page image and leaves the source attached', async t => {
  const {row, originals, requests, call, notes} = fixture(t, 'supabase');
  row.attachment_type = 'application/pdf';
  const answer = await call(notes + '/transcribe', crop('page', PNG_CROP));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), {body: '원본 전사'});
  assert.equal(originals.length, 0);
  assert.equal(requests[0].input[0].content[1].image_url, 'data:image/png;base64,' + PNG_CROP.toString('base64'));
  assert.match(requests[0].input[0].content[0].text, /첨자/);
  assert.equal(row.revision, 9);
});

test('PDF layout keeps the model rectangle and rejects malformed geometry', async t => {
  const {state, row, originals, requests, call, notes} = fixture(t, 'supabase');
  row.attachment_type = 'application/pdf';
  state.response = JSON.stringify({blocks: [{kind: 'math', box: [100, 250, 400, 500], body: 'y=x^2'}]});
  const answer = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), {blocks: [{kind: 'math', body: 'y=x^2', rect: {x: .1, y: .25, w: .3, h: .25}}]});
  assert.equal(originals.length, 0);
  assert.match(requests[0].input[0].content[0].text, /original|labels/);
  state.response = JSON.stringify({blocks: [{kind: 'figure', box: [100, 250, 1200, 500], body: 'plot'}]});
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 422);
});

test('the owner can request Qwen PDF layout without an OpenAI key', async t => {
  const env = {
    ...ENV, OPENAI_API_KEY: undefined,
    ASTRA_VISION_URL: 'https://vision.example/v1/chat/completions',
    ASTRA_VISION_MODEL: 'Qwen/Qwen3-VL-4B-Instruct',
    ASTRA_VISION_API_KEY: 'self-hosted-test-token',
  };
  const {state, row, requests, originals, call, notes} = fixture(t, 'supabase', env);
  row.attachment_type = 'application/pdf';
  state.response = JSON.stringify({blocks: [
    {kind: 'text', box: [50, 80, 360, 140], body: '미분방정식'},
    {kind: 'math', box: [180, 250, 590, 450], body: 'y^{\\prime}=x^2'},
  ]});
  const answer = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(answer.status, 200);
  assert.deepEqual((await answer.json()).blocks.map(block => [block.kind, block.body]), [
    ['text', '미분방정식'], ['math', 'y^{\\prime}=x^2'],
  ]);
  assert.equal(requests[0].model, env.ASTRA_VISION_MODEL);
  assert.equal(requests[0].messages[0].content[1].image_url.url, 'data:image/png;base64,' + PNG_CROP.toString('base64'));
  assert.equal(originals.length, 0);
  assert.equal(row.revision, 9);

  env.ASTRA_AI_USER_ID = 'another-user';
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 403);
  assert.equal(requests.length, 1);
});

function paddleResponse(regions) {
  return {errorCode: 0, result: {dataInfo: {type: 'image', width: 1000, height: 2000},
    layoutParsingResults: [{prunedResult: {parsing_res_list: regions}}]}};
}

test('PaddleOCR turns a PDF page into editable text, LaTeX and original figure regions', async t => {
  const env = {...ENV, ...PADDLE, OPENAI_API_KEY: undefined,
    ASTRA_VISION_URL: 'https://unused.example/v1/chat/completions', ASTRA_VISION_API_KEY: 'unused', ASTRA_VISION_MODEL: 'unused'};
  const {state, row, call, notes, originals, requests} = fixture(t, 'supabase', env);
  row.attachment_type = 'application/pdf';
  state.response = paddleResponse([
    {block_label: 'text', block_content: '미분방정식', block_bbox: [30, 200, 400, 400]},
    {block_label: 'display_formula', block_content: '$$y^{\\prime}=x^2$$', block_bbox: [125, 500, 625, 750]},
    {block_label: 'chart', block_content: '<img src="private">', block_bbox: [100, 900, 600, 1600]},
    {block_label: 'text', block_content: '', block_bbox: [0, 1800, 300, 2000]},
  ]);
  const response = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.model, 'PaddleOCR-VL-1.8');
  assert.deepEqual(data.blocks.map(block => [block.kind, block.body]), [
    ['text', '미분방정식'], ['math', 'y^{\\prime}=x^2'], ['figure', ''], ['ink', ''],
  ]);
  assert.deepEqual(data.blocks[1].rect, {x: .125, y: .25, w: .5, h: .125});
  assert.equal(requests.length, 1);
  assert.equal(requests[0].file, PNG_CROP.toString('base64'));
  assert.equal(requests[0].fileType, 1);
  assert.equal(requests[0].useLayoutDetection, true);
  assert.equal(requests[0].useLayoutDeform, false);
  assert.equal(requests[0].useDocOrientationClassify, false);
  assert.equal(requests[0].visualize, false);
  assert.equal(requests[0].returnMarkdownImages, false);
  assert.equal(originals.length, 0);
  assert.equal(row.revision, 9);

  env.ASTRA_AI_USER_ID = 'another-user';
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 403);
  assert.equal(requests.length, 1);
});

test('PaddleOCR reads a selected formula directly and returns bare LaTeX', async t => {
  const {state, call, notes, requests} = fixture(t, 'supabase', {...ENV, ...PADDLE, OPENAI_API_KEY: undefined});
  state.response = paddleResponse([{block_label: 'formula', block_content: '\\[y=-x\\]', block_bbox: [0, 0, 1000, 2000]}]);
  const answer = await call(notes + '/transcribe', crop('math', PNG_CROP));
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), {model: 'PaddleOCR-VL-1.8', body: 'y=-x'});
  assert.equal(requests[0].useLayoutDetection, false);
  assert.equal(requests[0].promptLabel, 'formula');
});

test('PaddleOCR reports its longer timeout within the Vercel function duration', async t => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const timeout = t.mock.method(AbortSignal, 'timeout', () => new AbortController().signal);
  const image = 'data:image/png;base64,' + PNG_CROP.toString('base64');
  const reply = await requestTranscription(PADDLE, {image, kind: 'layout'}, async () => {
    throw new DOMException('Fixture timeout', 'TimeoutError');
  });
  const budget = timeout.mock.calls[0].arguments[0];
  assert.equal(budget, 240_000);
  assert.ok(config.functions['api/astra.js'].maxDuration > budget / 1000);
  assert.equal(reply.status, 504);
  assert.match((await reply.json()).error, /240초/);
});

test('PaddleOCR failures do not use another provider or disclose upstream details', async t => {
  const env = {...ENV, ...PADDLE};
  const {state, call, notes, requests} = fixture(t, 'supabase', env);
  state.upstreamError = {status: 401, body: {errorMsg: 'private upstream detail'}};
  const rejected = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(rejected.status, 502);
  const failure = (await rejected.json()).error;
  assert.match(failure, /서버 토큰/);
  assert.doesNotMatch(failure, /private upstream detail/);
  state.upstreamError = {status: 503, body: {errorMsg: 'private upstream detail'}};
  const unavailable = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(unavailable.status, 502);
  assert.match((await unavailable.json()).error, /HTTP 503/);
  delete state.upstreamError;
  state.response = {errorCode: 0, result: {layoutParsingResults: []}};
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 502);
  state.response = paddleResponse([{block_label: 'image', block_bbox: [0, 0, 1000, 2000]}]);
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 422);
  env.ASTRA_PADDLE_OCR_API_KEY = '';
  assert.equal((await call(notes + '/transcribe', crop('layout', PNG_CROP))).status, 403);
  assert.equal(requests.length, 4);
});

test('Gateway card verification failures have an actionable message and keep the session', async t => {
  const env = {
    ...ENV, OPENAI_API_KEY: undefined,
    ASTRA_VISION_URL: 'https://ai-gateway.vercel.sh/v1/chat/completions',
    ASTRA_VISION_MODEL: 'alibaba/qwen3-vl-235b-a22b-instruct',
    ASTRA_VISION_API_KEY: 'test-gateway-token',
  };
  const {state, row, call, notes} = fixture(t, 'supabase', env);
  row.attachment_type = 'application/pdf';
  state.upstreamError = {status: 403, body: {error: {type: 'customer_verification_required', message: 'upstream detail'}}};
  const response = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /결제수단 확인/);
  state.upstreamError.body.error.type = 'restricted_model';
  const other = await call(notes + '/transcribe', crop('layout', PNG_CROP));
  assert.doesNotMatch((await other.json()).error, /결제수단|upstream detail/);
});

for (const runtime of ['supabase', 'cloudflare']) {
  test(runtime + ' sends only bounded selected regions and keeps no-body transcription working', async t => {
    const {state, originals, requests, call, notes} = fixture(t, runtime);
    const math = '\\begin{aligned}a&=b\\\\x&=\\text{[판독 확인]}\\end{aligned}';
    state.response = '\x60\x60\x60latex\n$$' + math + '$$\n\x60\x60\x60';
    const answer = await call(notes + '/transcribe', crop('math', PNG_CROP));
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), {body: math});
    assert.equal(originals.length, 0, 'Cropping never downloads the complete original.');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].input[0].content.length, 2);
    assert.equal(requests[0].input[0].content[1].image_url, 'data:image/png;base64,' + PNG_CROP.toString('base64'));
    assert.match(requests[0].input[0].content[0].text, /\\text\{\[판독 확인\]\}/);
    assert.match(requests[0].input[0].content[0].text, /코드 펜스/);

    state.response = '그림 표시';
    const figure = await call(notes + '/transcribe', crop('figure', JPEG_CROP, 'image/jpeg; charset=binary'));
    assert.deepEqual(await figure.json(), {body: '그림 표시'});
    assert.equal(requests[1].input[0].content[1].image_url, 'data:image/jpeg;base64,' + JPEG_CROP.toString('base64'));
    assert.match(requests[1].input[0].content[0].text, /연결선/);
    state.response = '영역 전사';
    const text = await call(notes + '/transcribe', crop('text', PNG_CROP));
    assert.deepEqual(await text.json(), {body: '영역 전사'});
    assert.match(requests[2].input[0].content[0].text, /원문 언어/);
    assert.equal(originals.length, 0);

    state.response = '전체 전사';
    const full = await call(notes + '/transcribe', {method: 'POST'});
    assert.deepEqual(await full.json(), {body: '전체 전사'});
    assert.equal(originals.length, 1);
    assert.equal(requests[3].input[0].content[1].image_url, 'data:image/jpeg;base64,' + ORIGINAL_BYTES.toString('base64'));
    assert.match(requests[3].input[0].content[0].text, /추가 설명/);
    assert.equal(state.row.revision, 9);
  });

  test(runtime + ' rejects unusable crop requests before AI or Storage sees them', async t => {
    const {row, originals, requests, call, notes} = fixture(t, runtime);
    assert.equal((await call(notes + '/transcribe', crop(null, PNG_CROP))).status, 400);
    assert.equal((await call(notes + '/transcribe', crop('constructor', PNG_CROP))).status, 400);
    assert.equal((await call(notes + '/transcribe', crop('text', null))).status, 400);
    assert.equal((await call(notes + '/transcribe', crop('text', JPEG_CROP))).status, 400);
    assert.equal((await call(notes + '/transcribe', crop(null, null, 'image/webp'))).status, 415);
    assert.equal((await call(notes + '/transcribe', crop('text', PNG_CROP, 'image/gif'))).status, 415);
    assert.equal((await call(notes + '/transcribe', crop('text', JPEG_CROP, 'image/jpeg', {'content-length': '2000001'}))).status, 413);
    assert.equal((await call(notes + '/transcribe', crop('text', new Uint8Array(2_000_001)))).status, 413);
    row.attachment_type = 'application/pdf';
    assert.equal((await call(notes + '/transcribe', crop('text', PNG_CROP))).status, 415);
    row.attachment_key = null;
    assert.equal((await call(notes + '/transcribe', crop('text', PNG_CROP))).status, 400);
    assert.equal(requests.length, 0);
    assert.equal(originals.length, 0);
  });

  test(runtime + ' binds private file links to the attachment, independent of saves', async t => {
    const {row, scope, originals, call, notes} = fixture(t, runtime);
    const response = await call(notes);
    const {attachment} = await response.json();
    assert.equal(new URL(attachment.url, HOST).searchParams.get('source'), ORIGINAL_ID);
    row.revision++;
    const expectedStatus = runtime === 'supabase' ? 302 : 200;
    assert.equal((await call(notes + '/file', {source: ORIGINAL_ID})).status, expectedStatus);
    assert.equal(originals.length, 1);

    row.attachment_key = scope + REPLACEMENT_ID;
    assert.equal((await call(notes + '/file', {source: ORIGINAL_ID})).status, 409);
    assert.equal(originals.length, 1, 'A stale link did not read or sign the replacement.');
    assert.equal((await call(notes + '/file')).status, expectedStatus, 'Legacy file callers still work.');
    assert.deepEqual(originals, [scope + ORIGINAL_ID, scope + REPLACEMENT_ID]);
  });
}
