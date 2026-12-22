import {detachSourceLinks, validBoard} from './board.js';
import {imageDataUrl, requestTranscription, selectedRegion} from './region.js';

const JSON_HEADERS = {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const FILE_TYPES = new Set(['image/png','image/jpeg','image/webp','image/gif','application/pdf']);
const NOW = () => new Date().toISOString();
const reply = (value,status=200) => new Response(JSON.stringify(value),{status,headers:JSON_HEADERS});
const fault = (status,message) => reply({error:message},status);
const boardEmpty = () => ({cards:[],edges:[],strokes:[]});
const shortText = (x,max) => typeof x==='string' ? x.trim().slice(0,max) : '';
const info = (r) => ({id:r.id,title:r.title,subject:r.subject,body:r.body,board:JSON.parse(r.board),revision:r.revision,updatedAt:r.updated_at,
  attachment:r.attachment_key ? {name:r.attachment_name,type:r.attachment_type,url:'/api/notes/'+r.id+'/file?'+new URLSearchParams({v:String(r.revision),source:r.attachment_key.split('/').at(-1)})} : r.id==='frobenius' ? {name:'연습용 풀이 예제.png',type:'image/png',url:'/sample/frobenius.png'} : null});

async function dbRow(db,owner,id) {
  return db.prepare('SELECT * FROM notes WHERE owner_id = ? AND id = ?').bind(owner,id).first();
}

async function list(db,owner) {
  let rows = await db.prepare('SELECT * FROM notes WHERE owner_id = ? ORDER BY updated_at DESC').bind(owner).all();
  if (!rows.results.length) {
    await db.prepare('INSERT OR IGNORE INTO notes (owner_id,id,title,subject,body,board,updated_at) VALUES (?,?,?,?,?,?,?)')
      .bind(owner,'frobenius','프로베니우스 방법 · 항을 모으는 법','미분방정식',SAMPLE.body,JSON.stringify(SAMPLE.board),NOW()).run();
    rows = await db.prepare('SELECT * FROM notes WHERE owner_id = ? ORDER BY updated_at DESC').bind(owner).all();
  }
  return rows.results.map(info);
}

async function fileAccess(request,env,owner,row) {
  if (!env.BUCKET) return fault(503,'파일 저장소에 연결할 수 없어요.');
  if (request.method==='GET') {
    const source = new URL(request.url).searchParams.get('source');
    if (source !== null && source !== row.attachment_key?.split('/').at(-1)) {
      return fault(409, '필기 원본이 바뀌었어요. 노트를 다시 불러와 주세요.');
    }
    if (!row.attachment_key) return fault(404,'첨부 파일을 찾을 수 없어요.');
    const item=await env.BUCKET.get(row.attachment_key);
    if (!item) return fault(404,'첨부 파일을 찾을 수 없어요.');
    return new Response(item.body,{headers:{'content-type':row.attachment_type,'x-content-type-options':'nosniff','cache-control':'private, no-cache',
      'content-disposition':"inline; filename*=UTF-8''"+encodeURIComponent(row.attachment_name)}});
  }
  if (request.method!=='PUT') return fault(405,'지원하지 않는 요청이에요.');
  const type=request.headers.get('content-type')?.toLowerCase();
  if (!FILE_TYPES.has(type)) return fault(415,'PNG, JPEG, WEBP, GIF 또는 PDF를 선택해 주세요.');
  if (Number(request.headers.get('content-length'))>8_000_000) return fault(413,'파일은 8MB까지 올릴 수 있어요.');
  const file=await request.arrayBuffer();
  if (!file.byteLength || file.byteLength>8_000_000) return fault(413,'파일은 8MB까지 올릴 수 있어요.');
  let name='필기 원본';
  try { name=decodeURIComponent(request.headers.get('x-file-name') || '') || name; } catch {}
  const key='note-originals/'+crypto.randomUUID();
  await env.BUCKET.put(key,file,{httpMetadata:{contentType:type}});
  try {
    const change=await env.DB.prepare('UPDATE notes SET attachment_key = ?, attachment_name = ?, attachment_type = ?, board = ?, updated_at = ?, revision = revision + 1 WHERE owner_id = ? AND id = ? AND revision = ?')
      .bind(key,shortText(name,170),type,JSON.stringify(detachSourceLinks(JSON.parse(row.board))),NOW(),owner,row.id,row.revision).run();
    if (!change.meta.changes) {
      await env.BUCKET.delete(key);
      return fault(409,'노트가 다른 곳에서 수정됐어요. 다시 불러온 뒤 업로드해 주세요.');
    }
  } catch (error) {
    await env.BUCKET.delete(key).catch(()=>{});
    throw error;
  }
  if(row.attachment_key) await env.BUCKET.delete(row.attachment_key).catch(()=>{});
  return reply(info(await dbRow(env.DB,owner,row.id)));
}

async function transcribe(request, env, row) {
  if(!env.OPENAI_API_KEY) return fault(503,'사이트의 AI 연결이 필요해요. 지금은 ChatGPT에서 변환 후 붙여넣을 수 있어요.');
  if(!row.attachment_key && row.id!=='frobenius') return fault(400,'필기 이미지를 먼저 올려 주세요.');
  if(row.attachment_key && !row.attachment_type?.startsWith('image/')) return fault(415,'직접 변환은 이미지 원본을 지원해요. PDF는 원하는 페이지를 이미지로 저장해 주세요.');
  const region = await selectedRegion(request);
  if (region instanceof Response) return region;
  if (region) return requestTranscription(env, region);
  const file=row.attachment_key && await env.BUCKET.get(row.attachment_key);
  if(row.attachment_key && !file) return fault(404,'필기 이미지를 찾을 수 없어요.');
  const image = file ? imageDataUrl(await file.arrayBuffer(), row.attachment_type) : 'data:image/png;base64,'+ASSETS['/sample/frobenius.png'][1];
  return requestTranscription(env, {image});
}

async function api(request,env,url,account) {
  const owner=account.id;
  const expectedAccount=request.headers.get('x-astra-account');
  if(expectedAccount!==null && expectedAccount!==encodeURIComponent(owner)) {
    return fault(409,'로그인 계정이 바뀌었어요. 편집을 이어가려면 이전 이메일로 다시 로그인해 주세요.');
  }
  if(!env.DB) return fault(503,'노트 저장소에 연결할 수 없어요.');
  const origin=request.headers.get('origin');
  if(request.method!=='GET' && origin && origin!==url.origin) return fault(403,'사이트 안에서 다시 시도해 주세요.');
  const [,,section,id,action]=url.pathname.split('/');
  if(section!=='notes') return fault(404,'요청을 찾을 수 없어요.');
  if(!id && request.method==='GET') return reply({notes:await list(env.DB,owner),aiAvailable:Boolean(env.OPENAI_API_KEY),account});
  if(!id && request.method==='POST') {
    const json=await request.json();
    const title=shortText(json.title,130),subject=shortText(json.subject,50);
    if(!title || !subject) return fault(400,'제목과 과목을 입력해 주세요.');
    const id=crypto.randomUUID();
    await env.DB.prepare('INSERT INTO notes (owner_id,id,title,subject,body,board,updated_at) VALUES (?,?,?,?,?,?,?)')
      .bind(owner,id,title,subject,'',JSON.stringify(boardEmpty()),NOW()).run();
    return reply(info(await dbRow(env.DB,owner,id)),201);
  }
  if(!id || !/^[a-z0-9-]{1,55}$/i.test(id)) return fault(404,'노트를 찾을 수 없어요.');
  const row=await dbRow(env.DB,owner,id);
  if(!row) return fault(404,'노트를 찾을 수 없어요.');
  if(action==='file') return fileAccess(request,env,owner,row);
  if(action==='transcribe' && request.method==='POST') return transcribe(request,env,row);
  if(action) return fault(404,'요청을 찾을 수 없어요.');
  if(request.method==='GET') return reply(info(row));
  if(request.method!=='PATCH') return fault(405,'지원하지 않는 요청이에요.');
  const input=await request.json();
  const title=shortText(input.title,130),subject=shortText(input.subject,50);
  if(!title || !subject || typeof input.body!=='string' || input.body.length>100000 || !validBoard(input.board))
    return fault(400,'제목, 과목 또는 노트의 편집 내용을 확인해 주세요.');
  if(!Number.isInteger(input.revision)) return fault(400,'노트 버전이 필요해요.');
  const board=JSON.stringify(input.board);
  if(board.length>750000) return fault(413,'보드에 그린 내용이 너무 많아요.');
  const change=await env.DB.prepare('UPDATE notes SET title = ?, subject = ?, body = ?, board = ?, updated_at = ?, revision = revision + 1 WHERE owner_id = ? AND id = ? AND revision = ?')
    .bind(title,subject,input.body,board,NOW(),owner,id,input.revision).run();
  if(!change.meta.changes) return fault(409,'다른 기기에서 수정된 노트예요. 편집 내용을 보관한 뒤 다시 불러와 주세요.');
  return reply(info(await dbRow(env.DB,owner,id)));
}

export default {async fetch(request,env,ctx) {
  try {
    if(!ctx?.access) return reply({code:'AUTH_REQUIRED',error:'이메일로 로그인해 주세요.'},403);
    const identity=await ctx.access.getIdentity();
    const email=shortText(identity?.email,254).toLowerCase();
    const userId=shortText(identity?.user_uuid,128);
    const userKey=email || (userId ? 'access:'+userId : '');
    if(!userKey) return reply({code:'AUTH_REQUIRED',error:'로그인 정보를 확인할 수 없어요. 이메일로 다시 로그인해 주세요.'},403);
    const url=new URL(request.url);
    if(url.pathname.startsWith('/api/')) return await api(request,env,url,{id:userKey,email:email||null});
    const asset=ASSETS[url.pathname];
    if(!asset) return new Response('찾을 수 없는 페이지입니다.',{status:404,headers:{'content-type':'text/plain; charset=utf-8'}});
    const [type,bytes]=asset;
    const body=type==='image/png' ? Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)) : bytes;
    return new Response(body,{headers:{'content-type':type,'x-content-type-options':'nosniff','cache-control':'private, no-cache',
      'content-security-policy':"default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; font-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'"}});
  } catch(error) {
    if(error instanceof SyntaxError) return fault(400,'입력 형식을 확인해 주세요.');
    console.error('필기실 처리 오류',error?.message??'unknown');
    return fault(500,'일시적으로 요청을 처리하지 못했어요.');
  }
}};
