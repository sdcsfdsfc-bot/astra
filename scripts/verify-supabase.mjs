import assert from 'node:assert/strict';
import {test} from 'node:test';
import {handle} from '../api/astra.js';

const env = {SUPABASE_URL: 'https://astra-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};
const owner = '25a00000-0000-4000-8000-000000000001';
const other = '25a00000-0000-4000-8000-000000000002';
const site = 'https://astra.example';
function call(route, {method = 'GET', body, cookie, account, origin} = {}) {
  const headers = new Headers();
  if (cookie) headers.set('cookie', cookie);
  if (account) headers.set('x-astra-account', account);
  if (origin) headers.set('origin', origin);
  if (body) headers.set('content-type','application/json');
  return handle(new Request(site + '/api/astra?' + new URLSearchParams({route}), {
    method, headers, body: body && JSON.stringify(body),
  }), env);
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
  assert.equal(initial.notes[0].attachment.url, '/sample/frobenius.png');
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
