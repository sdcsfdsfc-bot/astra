import assert from 'node:assert/strict';
import {test} from 'node:test';
import {handle} from '../api/astra.js';

const env = {SUPABASE_URL: 'https://astra-test.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test'};
const owner = '51a00000-0000-4000-8000-000000000001';
const other = '51a00000-0000-4000-8000-000000000002';
const oldShare = '51a00000-0000-4000-8000-000000000010';
const newShare = '51a00000-0000-4000-8000-000000000011';
const route = 'notes/lecture-note/publication';
const sourcePath = owner + '/lecture-note/51a00000-0000-4000-8000-000000000100';
const sourceBytes = Buffer.from('%PDF-1.5\nAstra original\n%%EOF');

function call(path, {method = 'GET', auth, body, origin} = {}) {
  const headers = new Headers();
  if (auth) headers.set('cookie', '__Host-astra-access=' + auth);
  if (origin) headers.set('origin', origin);
  if (body) headers.set('content-type', 'application/json');
  return handle(new Request('https://astra.example/api/astra?' + new URLSearchParams({route: path}), {
    method, headers, body: body && JSON.stringify(body),
  }), env);
}

function fakeSupabase(t) {
  const draft = {
    owner_id: owner, id: 'lecture-note', revision: 3, title: 'Power series',
    body: '정리와 풀이', subject: '미분방정식',
    board: {cards: [{id: 'one', anchor: {x: 0.2, y: 0.5}}], edges: [], strokes: []},
    attachment_key: sourcePath, attachment_type: 'application/pdf', attachment_name: '강의 원본.pdf',
  };
  const status = {
    draft, records: new Map(), calls: [],
    source: () => new Response(sourceBytes),
  };
  let nextShare = oldShare;
  const drafts = [draft, {
    owner_id: owner, id: 'frobenius', revision: 0, title: '프로베니우스', subject: '미분방정식',
    body: '프로베니우스 해법', board: {cards: [], edges: [], strokes: []},
  }];
  const findDraft = (user, id) => drafts.find(row => row.owner_id === user && row.id === id);
  const rowStatus = row => ({
    share_id: row?.share_id ?? null, revision: row?.revision ?? null,
    published_at: row?.published_at ?? null, has_original: Boolean(row?.original_base64),
  });

  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    assert.equal(url.origin, env.SUPABASE_URL);
    assert.equal(options.headers.get('apikey'), env.SUPABASE_PUBLISHABLE_KEY);
    const token = options.headers.get('authorization');
    const user = token === 'Bearer owner-token' ? owner : token === 'Bearer other-token' ? other : null;
    const data = options.body ? JSON.parse(options.body) : null;
    status.calls.push({path: url.pathname, user});
    if (url.pathname === '/auth/v1/user') return Response.json({id: user, email: 'astra@example.com'});
    if (url.pathname === '/rest/v1/astra_notes') {
      assert.ok(user);
      assert.equal(url.searchParams.get('owner_id'), 'eq.' + user);
      assert.equal(url.searchParams.get('select'), 'revision,attachment_key,attachment_name,attachment_type');
      const note = findDraft(user, url.searchParams.get('id').slice(3));
      return Response.json(note ? [note] : []);
    }
    if (url.pathname.startsWith('/storage/v1/object/authenticated/')) {
      assert.equal(user, owner);
      assert.equal(url.pathname, '/storage/v1/object/authenticated/astra-originals/' + sourcePath);
      return status.source();
    }
    const rpc = url.pathname.split('/').at(-1);
    if (rpc === 'astra_read_publication' || rpc === 'astra_read_publication_original') {
      assert.equal(user, null, 'Anonymous readers do not use cookies or an owner token.');
      assert.deepEqual(Object.keys(data), ['share_key']);
      const row = [...status.records.values()].find(record => record.share_id === data.share_key);
      if (!row) return Response.json([]);
      if (rpc === 'astra_read_publication_original') return Response.json(row.original_base64 ? [{
        original_name: row.original_name, original_type: row.original_type, original_base64: row.original_base64,
      }] : []);
      // Include extra columns here intentionally to verify API projection.
      return Response.json([row]);
    }
    assert.ok(user, 'Publication mutations and status use a checked owner identity.');
    const selected = findDraft(user, data.note_key);
    if (rpc === 'astra_unpublish_note') {
      if (selected) status.records.delete(selected.id);
      return Response.json(Boolean(selected));
    }
    if (rpc === 'astra_publication_status') {
      return Response.json(selected ? [rowStatus(status.records.get(selected.id))] : []);
    }
    assert.equal(rpc, 'astra_publish_note');
    if (!selected || data.exact_revision !== selected.revision) return Response.json([]);
    const row = {
      ...structuredClone(selected),
      share_id: status.records.get(selected.id)?.share_id || nextShare,
      published_at: '2026-12-22T00:00:00.000Z',
      original_name: data.source_name, original_type: data.source_type, original_base64: data.source_base64,
    };
    nextShare = newShare;
    status.records.set(selected.id, row);
    return Response.json([rowStatus(row)]);
  });
  return status;
}

test('publication is private by default, snapshots saved data, and revokes links', async t => {
  const fake = fakeSupabase(t);
  const ownerOptions = {auth: 'owner-token'};
  const firstPublish = {method: 'POST', ...ownerOptions, body: {revision: 3}};
  assert.equal((await call(route)).status, 401);
  assert.deepEqual(await (await call(route, ownerOptions)).json(), {publication: null});
  assert.equal((await call(route, {auth: 'other-token'})).status, 404);
  assert.equal((await call('public/' + oldShare)).status, 404);
  assert.equal((await call('public')).status, 404);
  assert.equal((await call('public/' + oldShare, {method: 'POST'})).status, 405);
  assert.equal((await call(route, {...firstPublish, body: {revision: 2}})).status, 409);
  assert.equal((await call(route, {...firstPublish, body: {revision: 3, includeOriginal: 'yes'}})).status, 400);

  const published = await call(route, firstPublish);
  assert.deepEqual(await published.json(), {publication: {
    id: oldShare, revision: 3, publishedAt: '2026-12-22T00:00:00.000Z', hasOriginal: false,
  }});
  assert.ok(!fake.calls.some(call => call.path.startsWith('/storage/')), 'No source is fetched by default');
  const reads = fake.calls.length;
  const publicResult = await call('public/' + oldShare, ownerOptions);
  assert.equal(fake.calls.length, reads + 1, 'Reader ignored the editor cookie');
  assert.equal(publicResult.headers.get('cache-control'), 'no-store');
  assert.match(publicResult.headers.get('x-robots-tag'), /noindex/);
  const publicBody = await publicResult.json();
  assert.deepEqual(publicBody, {note: {
    id: oldShare, title: 'Power series', body: '정리와 풀이', subject: '미분방정식', board: fake.draft.board,
    revision: 3, publishedAt: '2026-12-22T00:00:00.000Z', attachment: null,
  }});
  assert.equal((await call('public/' + oldShare + '/original')).status, 404);

  fake.draft.revision++;
  fake.draft.body = '편집 중인 풀이';
  assert.equal((await (await call('public/' + oldShare)).json()).note.body, '정리와 풀이');
  const republish = await call(route, {...firstPublish, body: {revision: 4, includeOriginal: true}});
  assert.equal((await republish.json()).publication.id, oldShare);
  const metadata = await (await call('public/' + oldShare)).json();
  assert.equal(metadata.note.body, '편집 중인 풀이');
  assert.equal(metadata.note.attachment.type, 'application/pdf');
  assert.equal(metadata.note.attachment.name, '강의 원본.pdf');
  assert.ok(metadata.note.attachment.url.startsWith('/api/astra?route=public%2F'));
  assert.equal(metadata.note.original_base64, undefined);

  const original = await call('public/' + oldShare + '/original');
  assert.equal(original.headers.get('content-type'), 'application/pdf');
  assert.match(original.headers.get('content-disposition'), /^attachment;.*filename\*=UTF-8/);
  assert.match(original.headers.get('content-security-policy'), /sandbox/);
  assert.equal(original.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await original.arrayBuffer()), sourceBytes);

  assert.equal((await call(route, {method: 'DELETE', auth: 'other-token'})).status, 404);
  assert.equal((await call(route, {method: 'DELETE', origin: 'https://elsewhere.example', ...ownerOptions})).status, 403);
  assert.deepEqual(await (await call(route, {method: 'DELETE', ...ownerOptions})).json(), {publication: null});
  assert.equal((await call('public/' + oldShare)).status, 404);
  assert.equal((await call('public/' + oldShare + '/original')).status, 404);
  assert.equal((await (await call(route, {...firstPublish, body: {revision: 4}})).json()).publication.id, newShare);
  assert.equal((await call('public/' + newShare + '/original')).status, 404);
});

test('only valid, explicitly selected originals are copied within the size limit', async t => {
  const fake = fakeSupabase(t);
  const options = {method: 'POST', auth: 'owner-token', body: {revision: 3, includeOriginal: true}};

  fake.source = () => new Response(null, {headers: {'content-length': '8000001'}});
  assert.equal((await call(route, options)).status, 400);
  fake.source = () => new Response(new Uint8Array(8_000_001));
  assert.equal((await call(route, options)).status, 400);
  fake.source = () => new Response('<html>not a PDF</html>');
  assert.equal((await call(route, options)).status, 400);
  assert.equal((await call(route, {...options, body: {revision: 2, includeOriginal: true}})).status, 409);
  assert.equal(fake.records.size, 0);

  const sampleRoute = 'notes/frobenius/publication';
  const withoutOriginal = await call(sampleRoute, {...options, body: {revision: 0}});
  assert.equal((await withoutOriginal.json()).publication.hasOriginal, false);
  const withOriginal = await call(sampleRoute, {...options, body: {revision: 0, includeOriginal: true}});
  assert.equal((await withOriginal.json()).publication.hasOriginal, true);
  const publicSample = await call('public/' + oldShare + '/original');
  assert.equal(publicSample.headers.get('content-type'), 'image/png');
  assert.match(publicSample.headers.get('content-disposition'), /^inline;/);
});

test('an 8 MB PDF round-trips in multiple chunks without a content length', async t => {
  const fake = fakeSupabase(t);
  const pdf = Buffer.alloc(8_000_000, 0x20);
  pdf.write('%PDF-1.5\n');
  pdf.write('\n%%EOF', pdf.length - 6);
  fake.source = () => new Response(pdf, {headers: {'content-length': String(pdf.length)}});
  const options = {method: 'POST', auth: 'owner-token', body: {revision: 3, includeOriginal: true}};
  const published = await call(route, options);
  assert.equal(published.status, 200);
  const {publication} = await published.json();
  assert.equal(publication.hasOriginal, true);

  const sourceUrl = 'public/' + publication.id + '/original';
  const download = await call(sourceUrl);
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/pdf');
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert.equal(download.headers.get('content-length'), null);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  const reader = download.body.getReader();
  let chunks = 0;
  let offset = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    assert.ok(value.byteLength > 0 && value.byteLength <= 64 * 1024);
    assert.ok(Buffer.from(value).equals(pdf.subarray(offset, offset + value.byteLength)));
    offset += value.byteLength;
    chunks++;
  }
  assert.equal(offset, pdf.length);
  assert.ok(chunks > 1);

  // Bytes above the limit can have the same encoded length if the final padding disappears.
  const oversized = Buffer.concat([pdf, Buffer.of(0)]);
  fake.records.get('lecture-note').original_base64 = oversized.toString('base64');
  assert.equal((await call(sourceUrl)).status, 404);
});
