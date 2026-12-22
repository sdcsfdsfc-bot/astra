import {validBoard} from '../worker/board.js';
import {imageDataUrl, requestTranscription, selectedRegion, transcriptionProvider} from '../worker/region.js';
import {readFile} from 'node:fs/promises';
import {failure, json, streamJson, supabase} from './supabase.js';
import {listSubjects} from './subjects.js';

const TABLE = '/rest/v1/astra_notes';
const BUCKET = 'astra-originals';
const STORAGE = '/storage/v1/object';
const FILE_TYPES = new Set(['image/png','image/jpeg','image/webp','image/gif','application/pdf']);
const MAX_FILE = 8_000_000;
const now = () => new Date().toISOString();
const shortText = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const sample = {
  id: 'frobenius',
  title: '프로베니우스 방법 · 항을 모으는 법',
  subject: '미분방정식',
  body: await readFile(new URL('../web/assets/frobenius.md', import.meta.url), 'utf8'),
  board: JSON.parse(await readFile(new URL('../web/assets/frobenius-board.json', import.meta.url), 'utf8')),
};

function present(row) {
  let attachment = null;
  if (row.attachment_key) {
    const query = new URLSearchParams({
      route: 'notes/' + row.id + '/file',
      v: String(row.revision),
      source: row.attachment_key.split('/').at(-1),
    });
    attachment = {name: row.attachment_name, type: row.attachment_type, url: '/api/astra?' + query};
  } else if (row.id === sample.id) {
    attachment = {name: '연습용 풀이 예제.png', type: 'image/png', url: '/sample/frobenius.png'};
  }
  return {
    id: row.id, title: row.title, subject: row.subject, body: row.body, board: row.board,
    revision: row.revision, updatedAt: row.updated_at, attachment,
  };
}

function* ownerNoteList(notes, aiAvailable, account, subjects) {
  yield '{"notes":[';
  for (const [index, note] of notes.entries()) {
    yield (index ? ',' : '') + JSON.stringify(note);
  }
  yield '],"aiAvailable":' + JSON.stringify(aiAvailable) + ',"account":' + JSON.stringify(account)
    + ',"subjects":' + JSON.stringify(subjects) + '}';
}

function signedUrl(config, path) {
  if (typeof path !== 'string' || !path.startsWith('/object/')) throw new Error('Invalid Supabase Storage URL.');
  return new URL('/storage/v1' + path, config.origin).toString();
}

async function db(requestSupabase, path, params, options) {
  const query = new URLSearchParams(params);
  const response = await requestSupabase(path + (query.size ? '?' + query : ''), options);
  if (!response.ok) throw new Error('Supabase database request failed with status ' + response.status);
  return await response.json();
}

async function removeFile(requestSupabase, path) {
  const response = await requestSupabase(STORAGE + '/' + BUCKET, {method: 'DELETE', value: {prefixes: [path]}});
  if (!response.ok) throw new Error('Supabase Storage cleanup failed.');
}

async function fileRoute(request, config, requestSupabase, owner, row, action) {
  if (action === 'file' && request.method === 'GET') {
    const source = new URL(request.url).searchParams.get('source');
    if (source !== null && source !== row.attachment_key?.split('/').at(-1)) {
      return failure(409, '필기 원본이 바뀌었어요. 노트를 다시 불러와 주세요.');
    }
    if (!row.attachment_key) return failure(404,'첨부 파일을 찾을 수 없어요.');
    const response = await requestSupabase(STORAGE + '/sign/' + BUCKET + '/' + row.attachment_key, {
      method: 'POST', value: {expiresIn: 600},
    });
    if (!response.ok) return failure(404, '첨부 파일을 찾을 수 없어요.');
    const url = signedUrl(config, (await response.json()).signedURL);
    return new Response(null, {status: 302, headers: {location: url, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer'}});
  }
  if (request.method !== 'POST') return failure(405, '지원하지 않는 요청이에요.');
  const input = await request.json();
  const prefix = owner + '/' + row.id + '/';
  if (action === 'upload') {
    if (!FILE_TYPES.has(input?.type)) return failure(415, 'PNG, JPEG, WEBP, GIF 또는 PDF를 선택해 주세요.');
    if (!Number.isSafeInteger(input.size) || input.size < 1 || input.size > MAX_FILE) return failure(413, '파일은 8MB까지 올릴 수 있어요.');
    const path = prefix + crypto.randomUUID();
    const response = await requestSupabase(STORAGE + '/upload/sign/' + BUCKET + '/' + path, {method: 'POST', value: {}});
    if (!response.ok) return failure(502, '업로드 주소를 만들 수 없어요.');
    return json({path, url: signedUrl(config, (await response.json()).url), revision: row.revision});
  }
  if (typeof input?.path !== 'string' || !input.path.startsWith(prefix)
      || !/^[0-9a-f-]{36}$/.test(input.path.slice(prefix.length))
      || !Number.isSafeInteger(input.revision) || input.revision < 0) {
    return failure(400, '첨부 파일 정보를 확인해 주세요.');
  }
  if (row.attachment_key === input.path) return json(present(row));
  const [updated] = await db(requestSupabase, '/rest/v1/rpc/astra_attach_original', {}, {
    method: 'POST',
    value: {
      note_id: row.id, old_revision: input.revision,
      file_key: input.path, file_name: shortText(input.name, 170) || '필기 원본',
    },
  });
  if (!updated) {
    await removeFile(requestSupabase, input.path).catch(() => {});
    return failure(409, '다른 곳에서 노트가 수정됐거나 업로드가 끝나지 않았어요. 다시 불러온 뒤 시도해 주세요.');
  }
  if (row.attachment_key) await removeFile(requestSupabase, row.attachment_key).catch(() => {});
  return json(present(updated));
}

async function transcribe(request, env, requestSupabase, row) {
  if(!row.attachment_key && row.id!=='frobenius') return failure(400,'필기 이미지를 먼저 올려 주세요.');
  const pdf = row.attachment_type === 'application/pdf';
  if (row.attachment_key && !pdf && !row.attachment_type?.startsWith('image/')) {
    return failure(415, 'PDF나 이미지 형식의 필기 원본을 올려 주세요.');
  }
  const region = await selectedRegion(request);
  if (region instanceof Response) return region;
  if (pdf && region?.kind !== 'page' && region?.kind !== 'layout') return failure(415, '필기 문서에서 전사할 쪽을 선택해 주세요.');
  if (region) return requestTranscription(env, region);
  const file=row.attachment_key && await requestSupabase(STORAGE + '/' + BUCKET + '/' + row.attachment_key);
  if(row.attachment_key && !file.ok) return failure(404,'필기 이미지를 찾을 수 없어요.');
  const bytes = file ? await file.arrayBuffer() : await readFile(new URL('../web/assets/frobenius.png', import.meta.url));
  return requestTranscription(env, {image: imageDataUrl(bytes, row.attachment_type || 'image/png')});
}

export async function notesRoute(request, env, config, session, id, action) {
  const owner = session.user.id;
  const account = {id: owner, email: session.user.email};
  const aiAvailable = env.ASTRA_AI_USER_ID === owner && Boolean(transcriptionProvider(env));
  const requestSupabase = (path, options) => supabase(config, path, {...options, token: session.token});
  const filter = {owner_id: 'eq.' + owner};
  const method = request.method;
  if (!id && method === 'GET') {
    const query = {...filter, order: 'updated_at.desc'};
    let [rows, subjects] = await Promise.all([
      db(requestSupabase, TABLE, query),
      listSubjects(requestSupabase, filter),
    ]);
    if (!rows.length) {
      await db(requestSupabase, TABLE, {on_conflict: 'owner_id,id'}, {
        method: 'POST', headers: {prefer: 'resolution=ignore-duplicates,return=representation'},
        value: {...sample, owner_id: owner},
      });
      rows = await db(requestSupabase, TABLE, query);
    }
    return streamJson(ownerNoteList(rows.map(present), aiAvailable, account, subjects));
  }
  if (!id && method === 'POST') {
    const input = await request.json();
    const title = shortText(input?.title, 130);
    const subject = shortText(input?.subject, 50);
    if (!title || !subject) return failure(400, '제목과 과목을 입력해 주세요.');
    const [created] = await db(requestSupabase, TABLE, {}, {
      method: 'POST', headers: {prefer: 'return=representation'},
      value: {owner_id: owner, id: crypto.randomUUID(), title, subject},
    });
    return json(present(created), 201);
  }
  if (!id) return failure(405, '지원하지 않는 요청이에요.');
  const noteFilter = {...filter, id: 'eq.' + id};
  const [row] = await db(requestSupabase, TABLE, noteFilter);
  if (!row) return failure(404, '노트를 찾을 수 없어요.');
  if (action === 'file' || action === 'upload') return fileRoute(request, config, requestSupabase, owner, row, action);
  if (action === 'transcribe' && method === 'POST') {
    if (!aiAvailable) return failure(403, '이 계정에서는 사이트의 AI 전사를 사용할 수 없어요.');
    return transcribe(request, env, requestSupabase, row);
  }
  if (action) return failure(405, '지원하지 않는 요청이에요.');
  if (method === 'GET') return json(present(row));
  if (method !== 'PATCH') return failure(405, '지원하지 않는 요청이에요.');

  const input = await request.json();
  const title = shortText(input?.title, 130);
  const subject = shortText(input?.subject, 50);
  if (!title || !subject || typeof input.body !== 'string' || input.body.length > 100000 || !validBoard(input.board)) {
    return failure(400, '제목, 과목 또는 노트의 편집 내용을 확인해 주세요.');
  }
  if (!Number.isSafeInteger(input.revision) || input.revision < 0 || input.revision >= 2147483647) {
    return failure(400, '노트 버전을 확인해 주세요.');
  }
  if (JSON.stringify(input.board).length > 750000) return failure(413, '보드에 그린 내용이 너무 많아요.');
  const [updated] = await db(requestSupabase, TABLE, {...noteFilter, revision: 'eq.' + input.revision}, {
    method: 'PATCH', headers: {prefer: 'return=representation'},
    value: {title, subject, body: input.body, board: input.board, updated_at: now(), revision: input.revision + 1},
  });
  if (!updated) return failure(409, '다른 기기에서 수정된 노트예요. 편집 내용을 보관한 뒤 다시 불러와 주세요.');
  return json(present(updated));
}
