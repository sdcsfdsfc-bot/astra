import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {handle} from '../api/astra.js';
import {validBoard} from '../worker/board.js';

const env = {SUPABASE_URL: 'https://astra-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};
const owner = '25a00000-0000-4000-8000-000000000001';
const other = '25a00000-0000-4000-8000-000000000002';
const site = 'https://astra.example';
function call(route, {method = 'GET', body, cookie, account, origin, settings} = {}) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', cookie);
  if (account) headers.set('x-astra-account', account);
  if (origin) headers.set('origin', origin);
  if (body) headers.set('content-type','application/json');
  return handle(new Request(site + '/api/astra?' + new URLSearchParams({route}), {
    method, headers, body: body && JSON.stringify(body),
  }), {...env, ...settings});
}
const session = id => ({
  access_token: id === owner ? 'owner-token' : 'other-token', refresh_token: 'refresh-token',
  expires_in: 3600, user: {id, email: id === owner ? 'owner@example.com' : 'other@example.com'},
});
const access = '__Host-astra-access=owner-token';
const second = '__Host-astra-access=other-token';
const refresh = '__Host-astra-refresh=refresh-token';

test('email OTP, private notes, safe updates, attachments and local sign-out', async t => {
  const rows = new Map();
  const subjects = new Map([[owner, new Set()], [other, new Set()]]);
  const signed = new Set();
  const removed = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    const {pathname, searchParams} = url;
    const data = options.body ? JSON.parse(options.body) : null;
    assert.equal(url.origin, env.SUPABASE_URL);
    assert.equal(options.headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
    const token = options.headers.get('authorization');
    const user = token === 'Bearer owner-token' ? owner : token === 'Bearer other-token' ? other : null;
    if (pathname === '/auth/v1/otp') {
      assert.deepEqual(data, {email: 'owner@example.com', create_user: false});
      return Response.json({});
    }
    if (pathname === '/auth/v1/verify') {
      assert.deepEqual(data, {type: 'email', email: 'owner@example.com', token: '123456'});
      return Response.json(session(owner));
    }
    if (pathname === '/auth/v1/user') return user ? Response.json(session(user).user) : Response.json({}, {status: 401});
    if (pathname === '/auth/v1/token') {
      assert.equal(searchParams.get('grant_type'), 'refresh_token');
      assert.equal(data.refresh_token, 'refresh-token');
      return Response.json(session(owner));
    }
    if (pathname === '/auth/v1/logout') {
      assert.equal(searchParams.get('scope'), 'local');
      assert.equal(user, owner);
      return new Response(null, {status: 204});
    }
    assert.ok(user, 'Storage and database requests require an authorized user');
    if (pathname === '/rest/v1/astra_subjects') {
      const list = subjects.get(user);
      if (options.method === 'GET') {
        assert.equal(searchParams.get('owner_id'), 'eq.' + user);
        return Response.json([...list].map(name => ({name})));
      }
      assert.equal(options.method, 'POST');
      assert.equal(searchParams.get('on_conflict'), 'owner_id,name');
      assert.equal(options.headers.get('prefer'), 'resolution=ignore-duplicates,return=minimal');
      assert.equal(data.owner_id, user);
      list.add(data.name);
      return new Response(null, {status: 201});
    }
    if (pathname === '/rest/v1/astra_notes') {
      const id = searchParams.get('id')?.slice(3);
      const revision = searchParams.get('revision');
      if (options.method === 'GET') {
        assert.equal(searchParams.get('owner_id'), 'eq.' + user);
        return Response.json([...rows.values()].filter(row => row.owner_id === user && (!id || row.id === id)));
      }
      if (options.method === 'POST') {
        assert.equal(data.owner_id, user);
        const row = {revision: 0, body: '', board: {cards: [], edges: [], strokes: []}, ...data};
        rows.set(user + '/' + row.id, row);
        return Response.json([row]);
      }
      assert.equal(options.method, 'PATCH');
      const row = rows.get(user + '/' + id);
      if (!row || revision !== 'eq.' + row.revision) return Response.json([]);
      Object.assign(row, data);
      return Response.json([row]);
    }
    if (pathname.startsWith('/storage/v1/object/upload/sign/')) {
      const path = pathname.split('/').slice(7).join('/');
      assert.ok(path.startsWith(user + '/'));
      signed.add(path);
      return Response.json({url: '/object/upload/sign/astra-originals/' + path + '?token=upload'});
    }
    if (pathname === '/rest/v1/rpc/astra_attach_original') {
      const row = rows.get(user + '/' + data.note_id);
      if (!row || row.revision !== data.old_revision || !signed.has(data.file_key)) return Response.json([]);
      Object.assign(row, {revision: row.revision + 1, attachment_key: data.file_key,
        attachment_type: 'application/pdf', attachment_name: data.file_name});
      return Response.json([row]);
    }
    if (pathname.startsWith('/storage/v1/object/sign/')) {
      assert.ok(pathname.includes('/' + user + '/'));
      assert.equal(data.expiresIn, 600);
      return Response.json({signedURL: pathname.slice('/storage/v1'.length) + '?token=download'});
    }
    if (pathname === '/storage/v1/object/astra-originals' && options.method === 'DELETE') {
      removed.push(...data.prefixes);
      return Response.json([]);
    }
    assert.fail('Unexpected upstream: ' + pathname);
  });

  assert.equal((await call('notes')).status, 401);
  assert.equal((await call('auth/code', {method: 'POST', origin: 'https://elsewhere.example', body: {email: 'owner@example.com'}})).status, 403);
  assert.equal((await call('auth/code', {method: 'POST', body: {email: ' Owner@Example.com '}})).status, 200);
  const verified = await call('auth/verify', {method: 'POST', body: {email: 'owner@example.com', code: '123456'}});
  assert.equal(verified.status, 200);
  assert.match(verified.headers.getSetCookie()[0], /__Host-astra-access=owner-token;.*HttpOnly; Secure/);

  const initial = await (await call('notes', {cookie: access})).json();
  assert.equal(initial.account.id, owner);
  assert.deepEqual(initial.subjects, []);
  const subject = {method: 'POST', cookie: access, account: owner, body: {name: ' 선형대수 '}};
  assert.equal((await call('subjects', {method: 'POST', body: subject.body})).status, 401);
  assert.equal((await call('subjects', {...subject, cookie: second})).status, 409);
  assert.equal((await call('subjects', {...subject, body: {name: '  '}})).status, 400);
  for (const response of await Promise.all([call('subjects', subject), call('subjects', subject)])) {
    assert.deepEqual(await response.json(), {name: '선형대수'});
  }
  const withSubject = await (await call('notes', {cookie: access})).json();
  assert.deepEqual(withSubject.subjects, ['선형대수']);
  assert.deepEqual(withSubject.notes, initial.notes, 'An empty subject is separate from notes.');
  assert.deepEqual((await (await call('notes', {cookie: second})).json()).subjects, []);
  assert.equal(initial.notes[0].attachment.url, '/sample/frobenius.png');
  const aiSettings = {OPENAI_API_KEY: 'test-key', ASTRA_AI_USER_ID: owner};
  assert.equal((await (await call('notes', {cookie: access, settings: aiSettings})).json()).aiAvailable, true);
  assert.equal((await (await call('notes', {cookie: second, settings: aiSettings})).json()).aiAvailable, false);
  const transcribe = {method: 'POST', cookie: second, settings: aiSettings};
  assert.equal((await call('notes/frobenius/transcribe', transcribe)).status, 403);
  assert.equal((await call('notes/frobenius/transcribe', {
    method: 'POST', cookie: access, settings: {OPENAI_API_KEY: 'test-key'},
  })).status, 403);
  const created = await call('notes', {method: 'POST', cookie: access, body: {title: 'PC 노트', subject: '미방'}});
  assert.equal(created.status, 201);
  const draft = await created.json();
  const route = 'notes/' + draft.id;
  const patch = {method: 'PATCH', cookie: access, account: owner, body: {...draft, body: 'iPad에서 보이는 본문'}};
  assert.equal((await call(route, patch)).status, 200);
  assert.equal((await call(route, patch)).status, 409, 'stale revisions cannot overwrite notes');
  assert.equal((await call(route, {...patch, cookie: second})).status, 409, 'a new login cannot save a stale tab');
  assert.equal((await call(route, {cookie: second})).status, 404);

  const viewed = await call(route, {cookie: refresh});
  assert.equal((await viewed.json()).body, 'iPad에서 보이는 본문');
  assert.equal(viewed.headers.getSetCookie().length, 2);

  const upload = await call(route + '/upload', {method: 'POST', cookie: access, body: {type: 'application/pdf', size: 7_900_000}});
  assert.equal(upload.status, 200);
  const {path, url, revision} = await upload.json();
  assert.match(url, /supabase\.co\/storage\/v1\/object\/upload\/sign\/astra-originals/);
  const file = {method: 'POST', cookie: access, body: {path, revision, name: '원본.pdf'}};
  const attached = await call(route + '/file', file);
  assert.equal((await attached.json()).attachment.name, '원본.pdf');
  assert.equal((await call(route + '/file', file)).status, 200, 'finalization is retry-safe');
  const opened = await call(route + '/file', {cookie: access});
  assert.equal(opened.status, 302);
  assert.match(opened.headers.get('location'), /token=download$/);
  assert.equal((await call(route + '/file', {cookie: second})).status, 404);
  const obsolete = await (await call(route + '/upload', {method: 'POST', cookie: access, body: {type:'application/pdf',size:250}})).json();
  const invalid = {...file, body:{...file.body,path:obsolete.path}};
  assert.equal((await call(route + '/file', invalid)).status, 409);
  assert.deepEqual(removed, [obsolete.path]);

  const loggedOut = await call('auth/logout', {method: 'POST', cookie: access});
  assert.ok(loggedOut.headers.getSetCookie().every(value => value.includes('Max-Age=0')));
});

test('the owner note list streams a handwritten-heavy term without changing its JSON', async t => {
  const sampleBody = await readFile(new URL('../web/assets/frobenius.md', import.meta.url), 'utf8');
  const sampleBoard = JSON.parse(await readFile(new URL('../web/assets/frobenius-board.json', import.meta.url), 'utf8'));
  const subjects = ['미분방정식', '해석학', '디지털신호처리', '선형대수', '딥러닝'];
  const notes = [
    '정의에서 가정한 조건들을 확인하고 급수 전개가 수렴하는 구간과 경계점을 따로 계산한다.',
    '원본의 왼쪽 예시와 오른쪽 증명이 이어진다. 아래 두 줄이 인덱스를 바꾸는 이유를 설명한다.',
    '지표방정식의 두 근 차이가 정수인지 확인한다. 특별한 경우 로그 항을 포함한 두 번째 해를 검토한다.',
    '계수의 점화식은 $n=0$에서 시작한다. 초기 조건을 넣으면 예제의 첫 항과 독립해의 개수를 알 수 있다.',
    '부호를 바꾸면 원래 등식이 성립하지 않으므로 변형 앞뒤를 써서 비교한다. 예제에서 단위를 한 번 더 본다.',
  ];
  const rows = subjects.flatMap((subject, course) => Array.from({length: 20}, (_, lecture) => {
    const id = 'course-' + course + '-lecture-' + (lecture + 1);
    const index = course * 20 + lecture;
    const board = {
      ...sampleBoard,
      strokes: Array.from({length: 110}, (_, stroke) => ({
        color: ['#21614f', '#6a4fa1', '#dd8047'][stroke % 3],
        points: Array.from({length: 32}, (_, point) => [
          40 + (stroke * 19 + point * 3 + index * 7) % 690,
          35 + (stroke * 17 + index * 11) % 330 + Math.round(Math.sin(point / 8 + stroke) * 18),
        ]),
      })),
      sourceBlocks: Array.from({length: 16}, (_, block) => ({
        id: 'source-' + block,
        type: ['text', 'math', 'figure'][block % 3],
        title: '증명 메모 ' + (block + 1),
        body: Array.from({length: 5}, (_, line) => notes[(index + block + line) % notes.length]).join('\n'),
        page: 1,
        rect: {x: 0.08 + (block % 3) * 0.3, y: 0.05 + Math.floor(block / 3) * 0.14, w: 0.2, h: 0.1},
      })),
    };
    assert.ok(validBoard(board));
    return {
      owner_id: owner, id, subject, title: subject + ' ' + (lecture + 1) + '강',
      body: '## 첫 번째 풀이\n' + sampleBody + '\n## 다시 정리한 풀이\n' + sampleBody,
      board, revision: 4, updated_at: '2026-12-22T03:30:00Z',
      attachment_type: 'application/pdf', attachment_name: '강의 필기.pdf',
      attachment_key: owner + '/' + id + '/25000000-0000-4000-8000-' + String(index).padStart(12, '0'),
      internal_storage_metadata: 'not part of the note list',
    };
  }));
  const expected = {
    notes: rows.map(row => ({
      id: row.id, subject: row.subject, title: row.title, body: row.body, board: row.board,
      revision: row.revision, updatedAt: row.updated_at,
      attachment: {
        name: row.attachment_name,
        type: row.attachment_type,
        url: '/api/astra?route=notes%2F' + row.id + '%2Ffile&v=4&source=' + row.attachment_key.split('/').at(-1),
      },
    })),
    aiAvailable: false,
    account: session(owner).user,
    subjects: [],
  };
  const expectedBytes = Buffer.byteLength(JSON.stringify(expected));
  assert.ok(expectedBytes > 4_500_000, 'Fixture must exercise the Vercel non-streamed limit.');
  t.diagnostic(rows.length + ' private notes, ' + expectedBytes + ' streamed JSON bytes');
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, env.SUPABASE_URL);
    if (url.pathname === '/auth/v1/token') {
      assert.equal(url.searchParams.get('grant_type'), 'refresh_token');
      return Response.json(session(owner));
    }
    if (url.pathname === '/rest/v1/astra_subjects') {
      return Response.json({code: 'PGRST205'}, {status: 404});
    }
    assert.equal(url.pathname, '/rest/v1/astra_notes', 'The list must never sign or fetch an original.');
    assert.equal(options.method, 'GET');
    assert.equal(options.headers.get('authorization'), 'Bearer owner-token');
    assert.equal(url.searchParams.get('owner_id'), 'eq.' + owner);
    assert.equal(url.searchParams.get('order'), 'updated_at.desc');
    return Response.json(rows);
  });

  const response = await call('notes', {cookie: refresh});
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('content-length'), null);
  assert.equal(response.headers.getSetCookie().length, 2);

  const reader = response.clone().body.getReader();
  const browserJson = response.json();
  let chunks = 0;
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    chunks++;
    size += value.byteLength;
  }
  assert.ok(chunks > 1, 'The list is not buffered in a single output chunk.');
  assert.equal(size, expectedBytes);
  assert.deepEqual(await browserJson, expected);
});
