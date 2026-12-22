import {readFile} from 'node:fs/promises';
import {failure, json, supabase} from './supabase.js';

const MAX_ORIGINAL_BYTES = 8_000_000;
const MAX_BASE64_LENGTH = Math.ceil(MAX_ORIGINAL_BYTES / 3) * 4;
const STREAM_CHUNK_BYTES = 64 * 1024;
const ORIGINAL_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};
const ORIGINAL_SIZE_ERROR = '공개 원본은 최대 8 MB까지 포함할 수 있어요. 원본을 빼고 게시하거나 더 작은 파일을 사용해 주세요.';
const ORIGINAL_FORMAT_ERROR = '공개할 원본 파일을 확인할 수 없어요. PNG, JPEG, WEBP, GIF 또는 PDF 원본을 사용해 주세요.';
const STALE_DRAFT = '다른 기기에서 노트가 수정됐어요. 저장된 노트를 새로 불러온 뒤 게시해 주세요.';
const MISSING_NOTE = '노트를 찾을 수 없어요.';
const MISSING_PUBLICATION = '게시된 노트를 찾을 수 없어요.';

function publicHeaders(response) {
  response.headers.set('x-robots-tag', 'noindex, nofollow');
  response.headers.set('referrer-policy', 'no-referrer');
  return response;
}

async function rpc(config, name, args, token) {
  const response = await supabase(config, '/rest/v1/rpc/' + name, {token, method: 'POST', value: args});
  if (!response.ok) throw new Error('Astra publication database request failed with status ' + response.status);
  return response.json();
}

function ownerPublication(row) {
  return row?.share_id ? {
    id: row.share_id,
    revision: row.revision,
    publishedAt: row.published_at,
    hasOriginal: row.has_original,
  } : null;
}

function supportedType(bytes, type) {
  if (!Object.hasOwn(ORIGINAL_TYPES, type)) return false;
  switch (type) {
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/jpeg': return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    case 'image/webp': return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';
    case 'image/gif': return ['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6));
    case 'application/pdf': return bytes.toString('latin1', 0, 5) === '%PDF-';
  }
}

async function readBoundedOriginal(response) {
  if (Number(response.headers.get('content-length')) > MAX_ORIGINAL_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > MAX_ORIGINAL_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function streamOriginal(bytes) {
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      const end = Math.min(offset + STREAM_CHUNK_BYTES, bytes.length);
      controller.enqueue(bytes.subarray(offset, end));
      offset = end;
      if (offset === bytes.length) controller.close();
    },
  });
}

async function prepareOriginal(config, session, id, revision) {
  const query = new URLSearchParams({
    owner_id: 'eq.' + session.user.id,
    id: 'eq.' + id,
    select: 'revision,attachment_key,attachment_name,attachment_type',
  });
  const lookup = await supabase(config, '/rest/v1/astra_notes?' + query, {token: session.token});
  if (!lookup.ok) throw new Error('Astra original lookup failed with status ' + lookup.status);
  const [row] = await lookup.json();
  if (!row) return failure(404, MISSING_NOTE);
  if (row.revision !== revision) return failure(409, STALE_DRAFT);

  const sourceKey = row.attachment_key ?? null;
  let filename, type, bytes;
  if (sourceKey) {
    const prefix = session.user.id + '/' + id + '/';
    if (!sourceKey.startsWith(prefix) || !/^[0-9a-f-]{36}$/i.test(sourceKey.slice(prefix.length))
        || !Object.hasOwn(ORIGINAL_TYPES, row.attachment_type)) {
      return failure(400, ORIGINAL_FORMAT_ERROR);
    }
    const source = await supabase(config, '/storage/v1/object/authenticated/astra-originals/' + sourceKey, {
      token: session.token,
    });
    if (!source.ok) return failure(400, ORIGINAL_FORMAT_ERROR);
    bytes = await readBoundedOriginal(source);
    filename = row.attachment_name || '필기 원본';
    type = row.attachment_type;
  } else if (id === 'frobenius') {
    bytes = await readFile(new URL('../web/assets/frobenius.png', import.meta.url));
    filename = '연습용 풀이 예제.png';
    type = 'image/png';
  } else {
    return failure(400, '게시에 포함할 원본을 먼저 올려 주세요.');
  }

  if (!bytes || bytes.length > MAX_ORIGINAL_BYTES) return failure(400, ORIGINAL_SIZE_ERROR);
  if (!supportedType(bytes, type)) return failure(400, ORIGINAL_FORMAT_ERROR);
  return {
    source_key: sourceKey,
    source_name: Array.from(filename).slice(0, 170).join(''),
    source_type: type,
    source_base64: bytes.toString('base64'),
  };
}

export async function publicationRoute(request, config, session, id) {
  const args = {note_key: id};
  if (request.method === 'GET') {
    const [row] = await rpc(config, 'astra_publication_status', args, session.token);
    return row ? json({publication: ownerPublication(row)}) : failure(404, MISSING_NOTE);
  }
  if (request.method === 'DELETE') {
    const deleted = await rpc(config, 'astra_unpublish_note', args, session.token);
    return deleted === true ? json({publication: null}) : failure(404, MISSING_NOTE);
  }
  if (request.method !== 'POST') return failure(405, '지원하지 않는 요청이에요.');

  const input = await request.json();
  if (!Number.isSafeInteger(input?.revision) || input.revision < 0 || input.revision > 2147483647
      || (input.includeOriginal !== undefined && typeof input.includeOriginal !== 'boolean')) {
    return failure(400, '게시할 노트 버전과 원본 포함 여부를 확인해 주세요.');
  }
  let source = {};
  if (input.includeOriginal === true) {
    source = await prepareOriginal(config, session, id, input.revision);
    if (source instanceof Response) return source;
  }
  const [row] = await rpc(config, 'astra_publish_note', {...args, exact_revision: input.revision, ...source}, session.token);
  return row ? json({publication: ownerPublication(row)}) : failure(409, STALE_DRAFT);
}

function contentDisposition(filename, type) {
  const safeName = encodeURIComponent((filename || 'Astra 원본').toWellFormed())
    .replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16).toUpperCase());
  const disposition = type === 'application/pdf' ? 'attachment' : 'inline';
  return disposition + '; filename="astra-original.' + ORIGINAL_TYPES[type] + '"; filename*=UTF-8\'\'' + safeName;
}

export async function publicNoteRoute(request, config, shareId, original) {
  if (request.method !== 'GET') return publicHeaders(failure(405, '공개 노트는 읽기만 할 수 있어요.'));
  const args = {share_key: shareId};
  if (original) {
    const [row] = await rpc(config, 'astra_read_publication_original', args);
    if (!row || typeof row.original_base64 !== 'string' || row.original_base64.length > MAX_BASE64_LENGTH) {
      return publicHeaders(failure(404, '게시된 원본을 찾을 수 없어요.'));
    }
    const bytes = Buffer.from(row.original_base64, 'base64');
    if (bytes.length > MAX_ORIGINAL_BYTES || !supportedType(bytes, row.original_type)) {
      return publicHeaders(failure(404, '게시된 원본을 찾을 수 없어요.'));
    }
    return publicHeaders(new Response(streamOriginal(bytes), {
      headers: {
        'content-type': row.original_type,
        'content-disposition': contentDisposition(row.original_name, row.original_type),
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      },
    }));
  }

  const [row] = await rpc(config, 'astra_read_publication', args);
  if (!row) return publicHeaders(failure(404, MISSING_PUBLICATION));
  const attachment = Object.hasOwn(ORIGINAL_TYPES, row.original_type) ? {
    name: row.original_name,
    type: row.original_type,
    url: '/api/astra?' + new URLSearchParams({route: 'public/' + shareId + '/original'}),
  } : null;
  return publicHeaders(json({note: {
    id: row.share_id,
    title: row.title,
    subject: row.subject,
    body: row.body,
    board: row.board,
    revision: row.revision,
    publishedAt: row.published_at,
    attachment,
  }}));
}
