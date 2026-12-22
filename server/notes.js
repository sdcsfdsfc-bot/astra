import {readFile} from 'node:fs/promises';
import {failure, json, supabase} from './supabase.js';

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
    const query = new URLSearchParams({route: 'notes/' + row.id + '/file', v: String(row.revision)});
    attachment = {name: row.attachment_name, type: row.attachment_type, url: '/api/astra?' + query};
  } else if (row.id === sample.id) {
    attachment = {name: '연습용 풀이 예제.png', type: 'image/png', url: '/sample/frobenius.png'};
  }
  return {
    id: row.id, title: row.title, subject: row.subject, body: row.body, board: row.board,
    revision: row.revision, updatedAt: row.updated_at, attachment,
  };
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

function validBoard(b) {
  if (!b || !Array.isArray(b.cards) || !Array.isArray(b.edges) || !Array.isArray(b.strokes)) return false;
  const coords=(point)=>Array.isArray(point) && point.length===2 && point.every(Number.isFinite);
  const ids = new Set(b.cards.map(c=>c?.id));
  return b.cards.length<=100 && ids.size===b.cards.length && b.edges.length<=250 && b.strokes.length<=300 &&
    b.cards.every(c=>c && typeof c.id==='string' && c.id.length<=80 && [c.x,c.y,c.w,c.h].every(Number.isFinite) && c.w>0 && c.h>0 &&
      typeof c.title==='string' && c.title.length<=130 && typeof c.text==='string' && c.text.length<=850 && ['mint','violet','blue','sand'].includes(c.color)) &&
    b.edges.every(e=>e && ids.has(e.from) && ids.has(e.to) && e.from!==e.to) &&
    b.strokes.every(s=>s && Array.isArray(s.points) && s.points.length<=600 && s.points.every(coords) && ['#21614f','#6a4fa1','#dd8047'].includes(s.color));
}

const TRANSCRIBE = '한국어로 이 손필기를 원문의 순서대로 전사해 주세요. 제목과 본문은 Markdown, 인라인 수식은 $...$, 독립 수식은 $$...$$ LaTeX로 쓰세요. 풀이 줄과 부호, 첨자를 보존하세요. 불명확한 곳에는 [판독 확인]을 적으세요. 추가 설명에는 [보충]을 붙이세요. Markdown을 코드 펜스로 감싸지 마세요.';

async function transcribe(env, requestSupabase, row) {
  if(!env.OPENAI_API_KEY) return failure(503,'사이트의 AI 연결이 필요해요. 지금은 ChatGPT에서 변환 후 붙여넣을 수 있어요.');
  if(!row.attachment_key && row.id!=='frobenius') return failure(400,'필기 이미지를 먼저 올려 주세요.');
  if(row.attachment_key && !row.attachment_type.startsWith('image/')) return failure(415,'직접 변환은 이미지 원본을 지원해요. PDF는 원하는 페이지를 이미지로 저장해 주세요.');
  const file=row.attachment_key && await requestSupabase(STORAGE + '/' + BUCKET + '/' + row.attachment_key);
  if(row.attachment_key && !file.ok) return failure(404,'필기 이미지를 찾을 수 없어요.');
  const bytes = file ? Buffer.from(await file.arrayBuffer()) : await readFile(new URL('../web/assets/frobenius.png', import.meta.url));
  const image = 'data:' + (row.attachment_type || 'image/png') + ';base64,' + bytes.toString('base64');
  let answer;
  try {
    answer = await fetch('https://api.openai.com/v1/responses',{
      method:'POST',headers:{authorization:'Bearer '+env.OPENAI_API_KEY,'content-type':'application/json'},
      body:JSON.stringify({model:env.OPENAI_VISION_MODEL||'gpt-4.1-mini',store:false,max_output_tokens:5000,
        input:[{role:'user',content:[{type:'input_text',text:TRANSCRIBE},{type:'input_image',image_url:image,detail:'high'}]}]}),
      signal:AbortSignal.timeout(70000)
    });
  } catch { return failure(502,'AI 연결에 실패했어요. 다시 시도해 주세요.'); }
  if(!answer.ok) return failure(502,'AI에서 전사 결과를 받지 못했어요. 연결 설정과 사용량을 확인해 주세요.');
  const data=await answer.json();
  const text=(data.output||[]).flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('\n').trim();
  return text ? json({body:text}) : failure(502,'전사 결과가 비어 있어요. 입력 이미지를 확인해 주세요.');
}

export async function notesRoute(request, env, config, session, id, action) {
  const owner = session.user.id;
  const account = {id: owner, email: session.user.email};
  const requestSupabase = (path, options) => supabase(config, path, {...options, token: session.token});
  const filter = {owner_id: 'eq.' + owner};
  const method = request.method;
  if (!id && method === 'GET') {
    const query = {...filter, order: 'updated_at.desc'};
    let rows = await db(requestSupabase, TABLE, query);
    if (!rows.length) {
      await db(requestSupabase, TABLE, {on_conflict: 'owner_id,id'}, {
        method: 'POST', headers: {prefer: 'resolution=ignore-duplicates,return=representation'},
        value: {...sample, owner_id: owner},
      });
      rows = await db(requestSupabase, TABLE, query);
    }
    return json({notes: rows.map(present), aiAvailable: Boolean(env.OPENAI_API_KEY), account});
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
  if (action === 'transcribe' && method === 'POST') return transcribe(env, requestSupabase, row);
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
