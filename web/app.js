'use strict';
const icons = {
  plus:'<path d="M12 5v14M5 12h14"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  board:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 9v11"/>',
  lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  file:'<path d="M6 3h8l4 4v14H6zM14 3v5h4M9 13h6M9 17h6"/>',
  search:'<circle cx="10" cy="10" r="5.5"/><path d="m15 15 5 5"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  edit:'<path d="m4 16-1 5 5-1L20 8l-4-4zM14 6l4 4"/>',
  pen:'<path d="m3 21 4-1L21 6l-3-3L4 17zM15 6l3 3"/>',
  download:'<path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/>',
  upload:'<path d="M12 16V4m-4 4 4-4 4 4M5 16v4h14v-4"/>',
  expand:'<path d="M8 4H4v4m12-4h4v4m0 8v4h-4M4 16v4h4"/>',
  spark:'<path d="m10 3 1.8 5.2L17 10l-5.2 1.8L10 17l-1.8-5.2L3 10l5.2-1.8zM18 13l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>',
  text:'<path d="M4 6h16M4 12h16M4 18h10"/>',eye:'<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.6"/>',
  pointer:'<path d="M5 3 19 12l-6 .8-2.7 5.7z"/>',connection:'<path d="M7 6h4l4 12h2"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/>',
  undo:'<path d="M8 5 4 9l4 4M4 9h10a5 5 0 0 1 0 10"/>',folder:'<path d="M3 6h7l2 2h9v12H3z"/>'
};
const icon = (name) => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+(icons[name]||'')+'</svg>';
const $ = id=>document.getElementById(id);
document.querySelectorAll('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon);});
const useSupabase=typeof ASTRA_SUPABASE!=='undefined' && ASTRA_SUPABASE;
const googleLogin=$('google-login');
const loginLocation=new URL(location.href);
const loginResults=new Map([
  ['google-cancelled','Google 로그인이 취소됐어요. 다시 시도할 수 있어요.'],
  ['google-error','Google 로그인에 실패했어요. 다시 시도해 주세요.'],
]);
let loginResult=useSupabase?loginResults.get(loginLocation.searchParams.get('auth')):'';
if(useSupabase){$('external-login').hidden=true;googleLogin.hidden=false;}
if(loginResult){
  loginLocation.searchParams.delete('auth');
  history.replaceState(null,'',loginLocation);
}

const state={notes:[],subjects:[],current:null,tab:'board',subject:'',search:'',ai:false,dirty:false,busy:false,saving:null,change:0,undo:[],mode:'select',linkFrom:null,account:null};
const W=750,H=475,brush='#21614f';
const board=$('board-surface'), paths=$('board-lines'), cards=$('board-cards');
const $workspace=$('workspace'), saveBtn=$('save-note');
const noteDialog=$('note-dialog'), cardDialog=$('card-dialog'), aiDialog=$('ai-dialog');
const noteForm=$('note-form'), cardForm=$('card-form');
const subjectDialog=$('subject-dialog'), subjectForm=$('subject-form');
const publicationDialog=$('publication-dialog');
const tabs=['board','source','text','read'];
const noteTitleOrder=new Intl.Collator('ko',{numeric:true,sensitivity:'base'});
const noteTemplates={lecture:'## 핵심 개념\n\n## 정리\n\n## 예제\n',solution:'## 문제\n\n## 풀이\n\n## 다시 볼 점\n'};
const sourceLinks=window.AstraSourceLinks.init({
  container:$('source-links'),getNote:()=>state.current,onChange:()=>dirty(),
  onSelect:(note,block)=>rememberNoteLocation(note.id,block?.id),
  canDraft:()=>state.ai,onDraft:(note,block)=>openAI({note,block}),
  onFigure:useSupabase?editFigure:null,
  onDocument:useSupabase?openDocumentEditor:null,
});
$('open-publication').hidden=!useSupabase;
let editingCard=null, noteDialogMode='new', drag=null, draw=null, scale=1, saveTimer, toastTimer;
let publication=null, publicationLoading=false;
let aiTarget=null, aiSequence=0;
const aiPrompt='이 손필기를 한국어로 원문 순서에 따라 옮겨줘. 풀이 줄과 부호, 첨자를 보존하고 수식은 $...$ 또는 $$...$$ LaTeX로 작성해줘. 판독이 애매한 곳은 [판독 확인], 덧붙인 설명은 [보충]으로 표시해줘.';
$('ai-prompt').value=aiPrompt;

function item(tag,cls,text){
  const node=document.createElement(tag);
  if(cls) node.className=cls;
  if(text!==undefined) node.textContent=text;
  return node;
}
function notify(message){
  $('toast').textContent=message;
  $('toast').hidden=false;
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>$('toast').hidden=true,4200);
}
function status(message){
  $('save-status').textContent=message;
  saveBtn.disabled=!state.current || !state.dirty || Boolean(state.saving) || state.busy;
}
function endpoint(id=state.current?.id){return '/api/notes'+(id?'/'+encodeURIComponent(id):'');}
async function api(path,opts) {
  const headers=new Headers(opts?.headers);
  if(state.account)headers.set('x-astra-account',encodeURIComponent(state.account.id));
  const url=useSupabase?'/api/astra?'+new URLSearchParams({route:path.slice(5)}):path;
  const response=await fetch(url,{...opts,headers,redirect:'manual'});
  const data=await response.json().catch(()=>null);
  if(response.type==='opaqueredirect' || response.status===401 || data?.code==='AUTH_REQUIRED'){
    const message=loginResult||(useSupabase
      ?(state.current?'새 탭에서 같은 Google 계정으로 로그인한 뒤, 이 탭으로 돌아와 저장해 주세요.':'Google 계정으로 가입하거나 로그인해 주세요.')
      :(state.dirty?'새 탭에서 같은 이메일로 로그인한 뒤, 이 탭으로 돌아와 저장해 주세요.':'계속하려면 이메일로 로그인해 주세요.'));
    $('login-required').hidden=false;
    $('login-message').textContent=message;
    const error=new Error(message);
    error.loginRequired=true;
    throw error;
  }
  if(!data)throw new Error('사이트에 연결할 수 없어요. 다시 열어 주세요.');
  if(!response.ok) {
    const error=new Error(data.error||'다시 시도해 주세요.');
    error.status=response.status;
    throw error;
  }
  $('login-required').hidden=true;
  return data;
}
function jsonRequest(method,body){return {method,headers:{'content-type':'application/json'},body:JSON.stringify(body)};}

googleLogin.addEventListener('click',async()=>{
  const loginMessage=$('login-message');
  const loginTab=state.current?window.open('about:blank','_blank'):null;
  if(state.current&&!loginTab){
    loginMessage.textContent='팝업을 허용하고 다시 시도해 주세요. 편집 내용은 이 탭에 있어요.';
    return;
  }
  if(loginTab)loginTab.opener=null;
  googleLogin.disabled=true;
  loginResult='';
  try{
    const {searchParams}=new URL(location.href);
    const note=searchParams.get('note'),block=searchParams.get('block');
    const request=jsonRequest('POST',note?(block?{note,block}:{note}):{});
    request.headers['x-astra-google']='start';
    const {url}=await api('/api/auth/google',request);
    const target=new URL(url);
    if(target.protocol!=='https:'&&target.origin!==location.origin)throw new Error('Google 로그인 주소를 열 수 없어요.');
    if(loginTab){
      if(loginTab.closed)throw new Error('로그인 탭이 닫혔어요. 다시 시도해 주세요.');
      loginTab.location.replace(target.href);
      loginMessage.textContent='새 탭에서 같은 Google 계정으로 로그인한 뒤, 이 탭으로 돌아와 저장해 주세요.';
      $('login-required').hidden=false;
    }else location.assign(target.href);
  }catch{
    loginTab?.close();
    $('login-required').hidden=false;
    loginMessage.textContent='Google 로그인을 시작할 수 없어요. 다시 시도해 주세요.';
  }finally{googleLogin.disabled=false;}
});

const clone=(value)=>JSON.parse(JSON.stringify(value));
const cardById=(id)=>state.current?.board.cards.find(c=>c.id===id);
const normalized=value=>String(value??'').normalize('NFKC').toLocaleLowerCase();
const blockList=note=>Array.isArray(note.board.sourceBlocks)?note.board.sourceBlocks:[];

async function editFigure(mode,note,block){
  if (state.busy || state.current !== note || !state.account) return;
  const account = state.account.id;
  const original = block.figure;
  const dialog = $('figure-dialog');
  try {
    const {openFigure} = await import('/figure-tools.js');
    if (state.current !== note || !blockList(note).includes(block) || state.account?.id !== account) return;
    await openFigure({
      dialog, mode, note, block, account,
      refreshSession: () => api('/api/session'),
      apply(figure) {
        if (state.current !== note || !blockList(note).includes(block) || block.figure !== original || state.account?.id !== account) {
          throw new Error('편집할 그림 구역을 다시 열어 주세요.');
        }
        const sourceBlocks = blockList(note).map(source => source === block ? {...source, figure} : source);
        if (JSON.stringify({...note.board, sourceBlocks}).length > 750000) {
          throw new Error('이 노트의 그림 저장 공간을 다 썼어요. JPG로 저장하거나 그림을 새 노트에 나눠 넣어 주세요.');
        }
        block.figure = figure;
        dirty();
        sourceLinks.render();
      },
    });
  } catch (error) {
    notify(error.message || '그림 도구를 열 수 없어요.');
  }
}

async function openDocumentEditor(initialPage=1){
  const note = state.current;
  const attachment = note?.attachment;
  const account = state.account?.id;
  if (!useSupabase || !attachment || !account || state.busy) return;
  try {
    const {openDocument} = await import('/document-editor.js');
    if (state.current !== note || state.account?.id !== account) return;
    const savedPages = new Map();
    const savedLines = new Map();
    const pageLayouts = note.board.documentLayout?.source === attachment.url ? note.board.documentLayout.pages : {};
    const savedLayouts = new Map(Object.entries(pageLayouts || {}).map(([page, blocks]) => [Number(page), blocks]));
    for (const block of blockList(note).filter(block => block.documentPage === true && block.page)) {
      savedPages.set(block.page, [savedPages.get(block.page), block.body].filter(Boolean).join('\n\n'));
      if (Array.isArray(block.documentLines)) savedLines.set(block.page, block.documentLines);
    }
    await openDocument({
      dialog: $('document-dialog'), attachment, title: note.title, initialPage, savedPages, savedLines, savedLayouts, canRecognize: state.ai,
      requestRecognition: (image, signal, kind='page') => api(endpoint(note.id)+'/transcribe', {
        method: 'POST', headers: {'content-type': image.type, 'x-astra-region-kind': kind},
        body: image, signal,
      }),
      async editDrawing(block,capture,apply) {
        const {openFigure} = await import('/figure-tools.js');
        if (note !== state.current || state.account?.id !== account || note.attachment?.url !== attachment.url) {
          throw new Error('원본이나 계정이 바뀌었어요. 문서를 다시 열어 주세요.');
        }
        await openFigure({
          dialog: $('figure-dialog'), mode: block.drawing ? 'edit' : 'lines', note, account, capture, apply,
          block: {title: block.body || '문서 그림', figure: block.drawing},
          refreshSession: () => api('/api/session'),
        });
      },
      async apply(page,bodies,lines,layout) {
        if (state.current !== note || state.account?.id !== account || note.attachment?.url !== attachment.url) {
          throw new Error('원본이나 계정이 바뀌었어요. 문서를 다시 열어 주세요.');
        }
        const blocks = blockList(note);
        const matches = blocks.filter(block => block.documentPage === true && block.page === page);
        const retained = blocks.filter(block => !matches.includes(block));
        const position = matches.length ? blocks.indexOf(matches[0])
          : retained.findIndex(block => block.documentPage === true && block.page > page);
        const entries = bodies.map((body, index) => ({
          id: matches[index]?.id || crypto.randomUUID(), type: 'text', page, rect: null, documentPage: true,
          title: bodies.length > 1 ? page + '쪽 전사 · ' + (index + 1) : page + '쪽 전사', body,
          ...(!index && lines.length ? {documentLines: lines} : {}),
        }));
        retained.splice(position < 0 ? retained.length : position, 0, ...entries);
        const nextBoard = {...note.board, sourceBlocks: retained};
        if (layout) {
          const prior = note.board.documentLayout?.source === attachment.url ? note.board.documentLayout.pages : {};
          nextBoard.documentLayout = {source: attachment.url, pages: {...prior, [page]: layout}};
        } else if (nextBoard.documentLayout?.source === attachment.url && nextBoard.documentLayout.pages[page]) {
          const pages = {...nextBoard.documentLayout.pages};
          delete pages[page];
          if (Object.keys(pages).length) nextBoard.documentLayout = {source: attachment.url, pages};
          else delete nextBoard.documentLayout;
        }
        if (retained.length > 100 || JSON.stringify(nextBoard).length > 750000) {
          throw new Error('이 노트의 구역이 가득 찼어요. Markdown으로 저장하거나 문서를 노트에 나눠 넣어 주세요.');
        }
        note.board = nextBoard;
        dirty();
        if (state.tab === 'source') sourceLinks.render();
        if (state.tab === 'read') renderReading();
        if (!await save()) throw new Error('노트에 저장하지 못했어요. 연결 상태를 확인한 뒤 다시 저장해 주세요.');
      },
    });
  } catch (error) {
    notify(error.message || '문서 전사를 열 수 없어요.');
  }
}

function searchNote(note, terms){
  if(!terms.length)return {note};
  const blocks=blockList(note);
  const blockText=block=>block.title+' '+block.body;
  const content=[note.title,note.subject,note.body,...blocks.map(blockText),...note.board.cards.map(c=>c.title+' '+c.text)];
  const text=normalized(content.join('\n'));
  if(!terms.every(term=>text.includes(term)))return null;
  const block=blocks.find(entry=>terms.every(term=>normalized(blockText(entry)).includes(term)));
  return {note,block};
}

function renderSidebar(){
  const options=['미분방정식','다변수미적분','딥러닝 기초'];
  const subjects=Array.from(new Set([...options,...state.subjects,...state.notes.map(n=>n.subject)]));
  $('course-options').replaceChildren(...subjects.map(s=>{const e=document.createElement('option');e.value=s;return e;}));
  const collection=[['','전체 노트',state.notes.length],...subjects.map(x=>[x,x,state.notes.filter(n=>n.subject===x).length])];
  $('subjects').replaceChildren(...collection.map(([id,label,count])=>{
    const button=item('button','subject'+(state.subject===id?' active':''));
    button.type='button';button.dataset.subject=id;button.setAttribute('aria-pressed',String(state.subject===id));
    const mark=item('span');mark.innerHTML=icon(id?'folder':'board');
    button.append(mark,item('span','',label),item('span','count',String(count)));return button;
  }));
  const terms=normalized(state.search).trim().split(/\s+/).filter(Boolean);
  const filtered=state.notes.filter(n=>!state.subject||n.subject===state.subject).map(n=>searchNote(n,terms)).filter(Boolean);
  if($('note-sort').value==='title')filtered.sort((a,b)=>noteTitleOrder.compare(a.note.title,b.note.title));
  else filtered.sort((a,b)=>String(b.note.updatedAt??'').localeCompare(String(a.note.updatedAt??'')));
  $('notes').replaceChildren(...filtered.map(({note:n,block})=>{
    const button=item('button','note-item'+(state.current?.id===n.id?' active':''));
    button.type='button';button.dataset.id=n.id;button.title=n.title;
    if(state.current?.id===n.id)button.setAttribute('aria-current','page');
    const mark=item('span');mark.innerHTML=icon('file');
    const label=item('span','note-list-label');
    label.append(item('span','',n.title));
    if(block){
      button.dataset.sourceBlock=block.id;
      const hint=[block.page?'p. '+block.page:'',block.title||block.body.split('\n')[0]].filter(Boolean).join(' · ');
      label.append(item('small','note-match',hint||'연결 블록'));
    }
    button.append(mark,label);return button;
  }));
  if(!filtered.length)$('notes').append(item('p','side-heading','해당 노트가 없어요.'));
}

function renderMeta(){
  for(const id of ['course-label','crumb-subject']) $(id).textContent=state.current.subject;
  $('note-title').textContent=state.current.title;
  document.title=state.current.title+' · 필기실';
}
function renderOriginal(){
  const attachment=state.current.attachment;
  $('open-document').hidden=!useSupabase||!attachment;
  $('open-ai-original').hidden=useSupabase&&attachment?.type==='application/pdf';
  const stage=$('original-stage'), link=$('open-original');
  stage.replaceChildren();link.hidden=!attachment;
  $('file-name').textContent=attachment?.name||'PNG, JPG, WEBP, GIF, PDF · 최대 8MB';
  if(!attachment){
    const empty=item('div','empty'), mark=item('span');mark.dataset.icon='upload';mark.innerHTML=icon('upload');
    const btn=item('button','btn compact','원본 선택');btn.dataset.action='upload';btn.type='button';
    empty.append(mark,item('p','','손필기 사진이나 PDF를 올려 주세요.'),btn);stage.append(empty);return;
  }
  link.href=attachment.url;
  if(attachment.type==='application/pdf'){
    const frame=item('iframe');frame.title='손필기 PDF 원본';frame.src=attachment.url;stage.append(frame);
  }else{
    const img=item('img');img.src=attachment.url;img.alt=attachment.name+' 손필기 원본';stage.append(img);
  }
}
function renderNote(){
  if(!state.current)return;
  $('loading').hidden=true;$workspace.hidden=false;
  renderMeta();renderSidebar();renderOriginal();
  $('transcript').value=state.current.body;setMode('select');setTab(state.tab);renderBoard();
  status(state.dirty?'저장 대기 중':'저장됨');
}
function rememberNoteLocation(id,blockId){
  const url=new URL(location.href);
  if(url.searchParams.get('note')===id&&url.searchParams.get('block')===(blockId||null))return;
  url.searchParams.set('note',id);
  if(blockId)url.searchParams.set('block',blockId);
  else url.searchParams.delete('block');
  if(url.href!==location.href)history.replaceState(null,'',url);
}
function selectNote(id,blockId){
  if(state.busy)return;
  const next=state.notes.find(n=>n.id===id);
  if(!next)return;
  state.current=next;state.dirty=false;state.change=0;
  state.tab=blockList(next).length?'source':'board';state.undo=[];state.linkFrom=null;
  renderNote();setSidebar(false);
  rememberNoteLocation(id);
  if(blockId&&state.tab==='source')sourceLinks.focusBlock(blockId);
}
function updatedNote(row,applyContent){
  const current=state.current, i=state.notes.findIndex(n=>n.id===row.id);
  if(current?.id===row.id){
    if(applyContent)Object.assign(current,row);
    else Object.assign(current,{revision:row.revision,updatedAt:row.updatedAt,attachment:row.attachment});
  }else if(i>=0)state.notes[i]=row;
}
function dirty(){
  state.dirty=true;state.change++;status('편집 중');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>void save(),1400);
}
async function save(){
  if(!state.current || !state.dirty) return true;
  if(state.busy) return false;
  if(state.saving){await state.saving;return state.dirty?save():true;}
  clearTimeout(saveTimer);
  const current=state.current, version=state.change;
  const body={title:current.title,subject:current.subject,body:current.body,board:clone(current.board),revision:current.revision};
  state.saving=(async()=>{
    status('저장 중…');
    try{
      const stored=await api(endpoint(current.id),jsonRequest('PATCH',body));
      if(state.current?.id===current.id){
        updatedNote(stored,false);
        const clean=version===state.change;
        if(clean)state.dirty=false;
        status(clean?'저장됨':'편집 중');
      }
      return true;
    }catch(error){status('저장 실패');notify(error.message);return false;}
  })();
  const result=await state.saving;
  state.saving=null;saveBtn.disabled=!state.dirty||state.busy;
  if(result&&!state.dirty&&document.activeElement?.closest('.notes-list')==null)renderSidebar();
  if(!result)clearTimeout(saveTimer);
  return result;
}

function setSidebar(open){
  const shouldOpen=open??!$('sidebar').classList.contains('open');
  $('sidebar').classList.toggle('open',shouldOpen);
  document.querySelector('.mobile-menu').setAttribute('aria-expanded',String(shouldOpen));
}
function setTab(name){
  state.tab=name;
  for(const x of tabs){
    const selected=x===name;
    const tab=document.querySelector('[data-tab="'+x+'"]');
    tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;
    $('view-'+x).hidden=!selected;
  }
  $('original-panel').hidden=name==='source';
  $('source-upload').hidden=name!=='source';
  $('source-upload').textContent=state.current?.attachment?'원본 바꾸기':'원본 업로드';
  document.querySelector('.note-layout').classList.toggle('source-mode',name==='source');
  if(name==='read')renderReading();
  if(name==='board')resizeBoard();
  if(name==='source')sourceLinks.render();
}

const ns='http://www.w3.org/2000/svg';
function svg(tag,attrs){
  const el=document.createElementNS(ns,tag);
  for(const [key,value] of Object.entries(attrs))el.setAttribute(key,String(value));
  return el;
}
function setMode(mode){
  state.mode=mode;state.linkFrom=null;board.dataset.mode=mode;
  document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
  $('board-hint').textContent=mode==='link'?'시작 카드와 연결할 카드를 차례로 누르세요. 연결선을 눌러 지울 수 있어요.':mode==='pen'?'보드의 빈 곳에 펜이나 손가락으로 그려요.':'카드 상단을 끌어 옮기고, 연필 버튼으로 내용을 고쳐요.';
  if(state.current)renderBoard();
}
function resizeBoard(){
  const max=$('board-stage').parentElement.clientWidth;
  if(!max)return;
  scale=Math.max(.73,max/W);
  board.style.transform='scale('+scale+')';
  $('board-stage').style.width=(W*scale)+'px';
  $('board-stage').style.height=(H*scale)+'px';
}
new ResizeObserver(resizeBoard).observe($('board-stage').parentElement);

function layoutSnapshot(){
  const {cards,edges,strokes}=state.current.board;
  return clone({cards,edges,strokes});
}
function boardSnapshot(){
  const now=layoutSnapshot();
  state.undo.push(now);
  if(state.undo.length>20)state.undo.shift();
  $('undo').disabled=false;
  return now;
}
function renderLines(){
  const current=state.current.board;
  const marker=svg('marker',{id:'arrowhead',markerWidth:9,markerHeight:9,refX:8,refY:4.5,orient:'auto',markerUnits:'userSpaceOnUse'});
  marker.append(svg('path',{d:'M0 0 8 4.5 0 9',fill:'none',stroke:'#53806c','stroke-width':1.7}));
  const defs=svg('defs',{});defs.append(marker);paths.replaceChildren(defs);
  for(const e of current.edges){
    const a=cardById(e.from),b=cardById(e.to);
    if(!a||!b)continue;
    const right=b.x+b.w/2>=a.x+a.w/2, sign=right?1:-1;
    const sx=right?a.x+a.w:a.x, sy=a.y+a.h/2, ex=right?b.x:b.x+b.w, ey=b.y+b.h/2;
    const pull=Math.max(24,Math.abs(ex-sx)/2);
    const d=['M',sx,sy,'C',sx+sign*pull,sy,ex-sign*pull,ey,ex,ey].join(' ');
    const cluster=svg('g',{});
    cluster.append(svg('path',{class:'edge',d,'marker-end':'url(#arrowhead)'}));
    cluster.append(svg('path',{class:'edge-hit',d,'data-edge':e.from+':'+e.to}));
    paths.append(cluster);
  }
  const strokes=draw?[...current.strokes,draw.stroke]:current.strokes;
  for(const s of strokes){
    if(!s.points.length)continue;
    const d=s.points.map(([x,y],index)=>(index?'L':'M')+x+' '+y).join(' ');
    paths.append(s.points.length===1?svg('circle',{cx:s.points[0][0],cy:s.points[0][1],r:2,fill:s.color}):svg('path',{d,stroke:s.color,'stroke-width':3,'stroke-linecap':'round','stroke-linejoin':'round',fill:'none'}));
  }
}
function renderBoard(){
  if(!state.current)return;
  const list=state.current.board.cards;
  $('undo').disabled=!state.undo.length;
  cards.replaceChildren(...list.map(c=>{
    const box=item('article','board-card'+(state.linkFrom===c.id?' link-source':''));
    box.dataset.card=c.id;box.dataset.color=c.color;
    Object.assign(box.style,{left:c.x+'px',top:c.y+'px',width:c.w+'px',height:c.h+'px'});
    const header=item('header');
    const grip=item('span','card-grip',c.title);grip.dataset.grip=c.id;grip.title=c.title;grip.tabIndex=0;grip.setAttribute('aria-label',c.title+' 카드 이동');
    const edit=item('button','card-edit');edit.type='button';edit.dataset.editCard=c.id;edit.setAttribute('aria-label',c.title+' 편집');edit.innerHTML=icon('edit');
    header.append(grip,edit);box.append(header,item('div','card-body',c.text));return box;
  }));
  if(!list.length)cards.append(item('div','empty-board',state.mode==='pen'?'여기에 그려 보세요.':'카드를 추가하거나 펜으로 그려 보세요.'));
  renderLines();resizeBoard();
}
function newCard() {
  editingCard=null;
  $('card-dialog-title').textContent='카드 추가';$('delete-card').hidden=true;
  cardForm.reset();cardDialog.showModal();
}
function editCard(id){
  const c=cardById(id);
  if(!c)return;
  editingCard=id;$('card-dialog-title').textContent='카드 편집';$('delete-card').hidden=false;
  for(const key of ['title','text','color'])cardForm.elements[key].value=c[key];
  cardDialog.showModal();
}
function connectTo(id){
  if(!state.linkFrom){state.linkFrom=id;$('board-hint').textContent='연결할 다른 카드를 누르세요.';renderBoard();return;}
  const from=state.linkFrom;
  if(from!==id && !state.current.board.edges.some(e=>e.from===from && e.to===id)){
    boardSnapshot();state.current.board.edges.push({from,to:id});dirty();
  }
  setMode('link');
}
function coordinate(ev){
  const layout=board.getBoundingClientRect();
  return [Math.round(Math.max(0,Math.min(W,(ev.clientX-layout.left)/scale))),Math.round(Math.max(0,Math.min(H,(ev.clientY-layout.top)/scale)))];
}
board.addEventListener('keydown',ev=>{
  const grip=ev.target.closest('[data-grip]');
  const motion={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[ev.key];
  if(!motion||!grip||state.mode!=='select'||state.busy)return;
  const card=cardById(grip.dataset.grip);if(!card)return;
  ev.preventDefault();boardSnapshot();
  card.x=Math.max(0,Math.min(W-card.w,card.x+motion[0]));
  card.y=Math.max(0,Math.min(H-card.h,card.y+motion[1]));
  renderBoard();cards.querySelector('[data-grip="'+CSS.escape(card.id)+'"]')?.focus();dirty();
});
board.addEventListener('pointerdown',ev=>{
  if(!state.current||state.busy||ev.button!==0||drag||draw)return;
  const grip=ev.target.closest('[data-grip]');
  if(state.mode==='pen'&&!ev.target.closest('.board-card')){
    ev.preventDefault();board.setPointerCapture(ev.pointerId);
    draw={pointer:ev.pointerId,stroke:{color:brush,points:[coordinate(ev)]}};renderLines();
  } else if(grip&&state.mode==='select'){
    ev.preventDefault();
    const card=cardById(grip.dataset.grip);
    if(!card)return;
    board.setPointerCapture(ev.pointerId);
    drag={pointer:ev.pointerId,id:card.id,startX:ev.clientX,startY:ev.clientY,x:card.x,y:card.y,snapshot:layoutSnapshot(),moved:false};
  }
});
board.addEventListener('pointermove',ev=>{
  if(draw&&draw.pointer===ev.pointerId){
    if(draw.stroke.points.length<590){
      const point=coordinate(ev), last=draw.stroke.points.at(-1);
      if(Math.hypot(point[0]-last[0],point[1]-last[1])>=2)draw.stroke.points.push(point);
      renderLines();
    }
    return;
  }
  if(!drag||drag.pointer!==ev.pointerId)return;
  const dx=(ev.clientX-drag.startX)/scale,dy=(ev.clientY-drag.startY)/scale;
  if(Math.hypot(dx,dy)<3&&!drag.moved)return;
  const current=cardById(drag.id), element=cards.querySelector('[data-card="'+CSS.escape(drag.id)+'"]');
  if(!current||!element)return;
  drag.moved=true;
  current.x=Math.round(Math.max(0,Math.min(W-current.w,drag.x+dx)));
  current.y=Math.round(Math.max(0,Math.min(H-current.h,drag.y+dy)));
  element.style.left=current.x+'px';element.style.top=current.y+'px';renderLines();
});
function releasePointer(ev,commit){
  if(draw&&draw.pointer===ev.pointerId){
    const stroke=draw.stroke;draw=null;
    if(commit&&state.current.board.strokes.length<300){boardSnapshot();state.current.board.strokes.push(stroke);dirty();}
    renderLines();
  }
  if(drag&&drag.pointer===ev.pointerId){
    if(drag.moved){
      if(commit){state.undo.push(drag.snapshot);if(state.undo.length>20)state.undo.shift();dirty();}
      else Object.assign(state.current.board,drag.snapshot);
    }
    drag=null;renderBoard();
  }
}
board.addEventListener('pointerup',ev=>releasePointer(ev,true));
board.addEventListener('pointercancel',ev=>releasePointer(ev,false));

function renderReading(){
  const out=$('reading');
  const blocks=blockList(state.current);
  const documentBlocks = blocks.filter(block => block.documentPage === true);
  const headings=window.AstraMarkup.render(out,state.current.body);
  if(!state.current.body.trim()&&!documentBlocks.length)out.append(item('p','','전사 편집 탭에서 글을 쓰면 여기에 표시돼요.'));
  const outline=$('reading-outline');
  outline.hidden=!headings.length;
  outline.replaceChildren(...headings.map(({label, element})=>{
    const button=item('button','btn compact',label);
    button.type='button';
    button.addEventListener('click',()=>{
      element.tabIndex=-1;element.focus({preventScroll:true});element.scrollIntoView({block:'nearest'});
    });
    return button;
  }));

  const index=$('reading-sources');
  index.hidden=!blocks.length;
  index.replaceChildren(...blocks.map((block,position)=>{
    const label=block.title||'연결 블록 '+(position+1);
    const button=item('button','btn compact',block.page?'p. '+block.page+' · '+label:label);
    button.type='button';
    button.addEventListener('click',()=>{setTab('source');sourceLinks.focusBlock(block.id);});
    return button;
  }));
  const figures = $('reading-figures');
  if (figures) {
    const images = blocks.flatMap(block => {
      const image = window.AstraSourceLinks.figurePreview(block);
      if (!image) return [];
      const figure = item('figure','reading-figure');
      figure.append(image);
      if (block.title) figure.append(item('figcaption','',block.title));
      return [figure];
    });
    figures.replaceChildren(...images);
    figures.hidden = !images.length;
  }
  const scanned = $('reading-document');
  scanned.replaceChildren();
  scanned.hidden = !documentBlocks.length;
  if (documentBlocks.length) {
    for (const block of documentBlocks) {
      const section = item('section','reading-document-page');
      const title = item('h3','',block.title);
      const body = item('div','');
      window.AstraMarkup.render(body, block.body);
      section.append(title, body);
      scanned.append(section);
    }
  }
}

function insertTranscript(template){
  const field=$('transcript');
  const start=field.selectionStart,end=field.selectionEnd;
  const selection=field.value.slice(start,end);
  const defaultText={heading:'소제목',inline:'x^2',display:'x^2 + y^2 = 1'}[template];
  if(!defaultText)return;
  const wrap={heading:['\\n\\n## ','\\n'],inline:['$','$'],display:['\\n\\n$$\\n','\\n$$\\n']}[template];
  const content=selection||defaultText;
  const insertion=wrap[0]+content+wrap[1];
  if(field.value.length-(end-start)+insertion.length>field.maxLength&&field.maxLength>0)return;
  field.setRangeText(insertion,start,end,'end');
  field.focus();
  field.setSelectionRange(start+wrap[0].length,start+wrap[0].length+content.length);
  state.current.body=field.value;dirty();
}

function openNoteDialog(mode){
  noteDialogMode=mode;noteForm.reset();
  $('note-dialog-title').textContent=mode==='new'?'새 노트':'제목과 과목 편집';
  $('note-template-label').hidden=mode!=='new';
  noteForm.elements.subject.value=mode==='new'?state.subject||state.current?.subject||'':state.current.subject;
  noteForm.elements.title.value=mode==='new'?'':state.current.title;
  noteDialog.showModal();
}

function renderPublication(value){
  publication=value;
  $('publication-current').hidden=!publication;
  $('publication-revoke').hidden=!publication;
  $('publication-submit').textContent=publication?'공개본 갱신':'읽기 링크 만들기';
  $('publication-original').checked=false;
  updatePublicationPreview();
  if(!publication){
    $('publication-url').value='';
    $('publication-status').textContent='현재 비공개예요.';
    return;
  }
  const address=new URL('/read.html',location.origin);
  address.searchParams.set('share',publication.id);
  $('publication-url').value=address.href;
  $('publication-view').href=address.href;
  const summary=state.dirty||publication.revision!==state.current.revision
    ?'작업본에 새 편집 내용이 있어요. 공개본을 갱신하면 반영돼요.'
    :'이 버전이 읽기 링크에 공개돼 있어요.';
  $('publication-status').textContent=publication.hasOriginal
    ?summary+' 현재 공개본에는 원본이 포함돼 있어요.' : summary;
}

function updatePublicationPreview(){
  if(!state.current)return;
  const url=new URL('/read.html',location.origin);
  url.searchParams.set('preview',state.current.id);
  if($('publication-original').checked)url.searchParams.set('original','1');
  $('publication-preview').href=url.href;
}
$('publication-original').addEventListener('change',updatePublicationPreview);

function publicationBusy(pending){
  publicationLoading=pending;
  $('publication-submit').disabled=pending;
  $('publication-revoke').disabled=pending;
  $('publication-original').disabled=pending||!state.current?.attachment;
  $('publication-preview').setAttribute('aria-disabled',String(pending));
}
$('publication-preview').addEventListener('click',event=>{if(publicationLoading)event.preventDefault();});

async function openPublication(){
  if(!useSupabase||publicationLoading)return;
  const note=state.current;
  $('publication-note-title').textContent=note.title;
  const contents=[];
  if(note.body.trim())contents.push('전사 본문');
  if(blockList(note).length)contents.push('연결 블록 '+blockList(note).length+'개');
  if(note.board.cards.length||note.board.strokes.length)contents.push('풀이 보드');
  $('publication-contents').textContent=contents.length?'공개할 내용 · '+contents.join(', '):'공개할 내용 · 제목과 과목';
  renderPublication(null);
  $('publication-status').textContent='공개 상태를 불러오는 중…';
  publicationBusy(true);
  publicationDialog.showModal();
  try{
    await save();
    const data=await api(endpoint(note.id)+'/publication');
    if(state.current===note)renderPublication(data.publication);
  }catch(error){
    $('publication-status').textContent=error.message;
  }finally{publicationBusy(false);}
}

$('publication-form').addEventListener('submit',async event=>{
  event.preventDefault();
  if(publicationLoading||!state.current)return;
  const note=state.current;
  const includeOriginal=$('publication-original').checked;
  publicationBusy(true);
  try{
    $('publication-status').textContent='저장한 버전을 공개하는 중…';
    if(!await save()||state.current!==note||state.dirty){
      $('publication-status').textContent='편집 내용을 저장한 뒤 다시 시도해 주세요.';
      return;
    }
    const result=await api(endpoint(note.id)+'/publication',jsonRequest('POST',{revision:note.revision,includeOriginal}));
    if(state.current===note)renderPublication(result.publication);
  }catch(error){$('publication-status').textContent=error.message;}
  finally{publicationBusy(false);}
});

$('publication-revoke').addEventListener('click',async()=>{
  if(publicationLoading||!publication||!state.current)return;
  if(!window.confirm('이 읽기 링크의 공개를 중지할까요?'))return;
  const note=state.current;
  publicationBusy(true);
  try{
    const result=await api(endpoint(note.id)+'/publication',{method:'DELETE'});
    if(state.current===note)renderPublication(result.publication);
  }catch(error){$('publication-status').textContent=error.message;}
  finally{publicationBusy(false);}
});

$('publication-copy').addEventListener('click',async()=>{
  const link=$('publication-url');
  try{await navigator.clipboard.writeText(link.value);notify('읽기 링크를 복사했어요.');}
  catch{link.focus();link.select();notify('선택한 주소를 복사해 주세요.');}
});

function exportNote(){
  const n=state.current;
  const cards=n.board.cards.length?'\n\n## 풀이 보드\n\n'+n.board.cards.map(c=>'### '+c.title+'\n\n'+c.text).join('\n\n'):'';
  const blocks=blockList(n);
  const linked=blocks.length?'\n\n## 원본 연결 블록\n\n'+blocks.map((block,index)=>{
    const heading=block.title||'블록 '+(index+1);
    const page=block.page?'\n\n원본 '+block.page+'쪽':'';
    const body=block.type==='math'&&block.body?'$$\n'+window.AstraMarkup.mathSource(block.body)+'\n$$':block.body;
    return '### '+heading+page+'\n\n'+body;
  }).join('\n\n'):'';
  const text=n.body.trim()?n.body:'# '+n.title;
  const url=URL.createObjectURL(new Blob([text+linked+cards+'\n'],{type:'text/markdown;charset=utf-8'}));
  const link=item('a');link.href=url;link.download=(n.title.replace(/[\\/:*?"<>|]/g,'-').trim()||'노트')+'.md';
  link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function upload(file){
  if(!file||!state.current||state.busy)return;
  if(file.size>8_000_000&&(!useSupabase||file.type!=='application/pdf')){
    notify('파일은 8MB까지 올릴 수 있어요.');$('file-input').value='';return;
  }
  const note=state.current;
  if(note.attachment&&blockList(note).some(block=>block.page!==null)
      &&!window.confirm('기존 블록의 위치 연결을 해제하고 새 원본을 올릴까요?')){
    $('file-input').value='';return;
  }
  if(!await save())return;
  state.busy=true;status('업로드 중…');
  try{
    if(file.size>8_000_000){
      status('PDF 압축 중…');
      const {compactPdf}=await import('/pdf-compact.js');
      file=await compactPdf(file);
      status('업로드 중…');
    }
    const data=useSupabase?await uploadToSupabase(file):await api(endpoint()+'/file',{method:'PUT',headers:{'content-type':file.type||'application/octet-stream','x-file-name':encodeURIComponent(file.name)},body:file});
    window.AstraSourceLinks.detachSourceReferences(note);
    updatedNote(data,false);renderOriginal();
    $('source-upload').textContent='원본 바꾸기';
    sourceLinks.sourceChanged();
    notify('원본을 올렸어요.');
  }catch(error){notify(error.message);}
  finally{state.busy=false;status(state.dirty?'편집 중':'저장됨');$('file-input').value='';if(state.dirty){clearTimeout(saveTimer);saveTimer=setTimeout(()=>void save(),500);}}
}
async function uploadToSupabase(file){
  const type=file.type||'application/octet-stream';
  const upload=await api(endpoint()+'/upload',jsonRequest('POST',{type,size:file.size}));
  const body=new FormData();
  body.append('cacheControl','0');
  body.append('',file);
  const response=await fetch(upload.url,{method:'PUT',body});
  if(!response.ok)throw new Error('원본을 저장하지 못했어요. 다시 시도해 주세요.');
  return api(endpoint()+'/file',jsonRequest('POST',{path:upload.path,revision:upload.revision,name:file.name}));
}
function openAI(target=null){
  aiTarget=target;
  $('ai-title').textContent=target?'선택 구역 AI 초안':'손필기 AI 전사';
  $('ai-info').textContent=target?'지정한 사진 구역만 전사해요. 초안을 확인하고 이 블록에 적용하세요.'
    :(state.ai?'노트에 올린 이미지에서 수식과 풀이를 읽어요. 적용하기 전에 전사 결과를 확인할 수 있어요.':'ChatGPT에 원본과 아래 요청을 보내고, 받은 결과를 여기에 붙여넣으세요.');
  $('ai-external').hidden=Boolean(target);
  $('ai-run').hidden=!state.ai;
  $('ai-run').textContent=target?'구역 전사':'원본 전사';
  $('apply-ai').textContent=target?'이 블록에 적용':'전사에 추가';
  $('ai-result').value=target?.block.body||'';
  $('ai-result').maxLength=target?4000:100000;
  $('ai-status').textContent='';
  aiDialog.showModal();
}
async function runAI(){
  const operation=++aiSequence;
  const button=$('ai-run'), apply=$('apply-ai'), target=aiTarget;
  button.disabled=true;apply.disabled=true;button.textContent='전사하는 중…';
  $('ai-status').textContent='';
  try{
    let options={method:'POST'};
    if(target){
      const crop=await window.AstraSourceDraft.crop(target.note.attachment,target.block.rect);
      if(operation!==aiSequence)return;
      options={method:'POST',headers:{'content-type':crop.type,'x-astra-region-kind':target.block.type},body:crop};
    }
    const data=await api(endpoint(target?.note.id)+'/transcribe',options);
    if(operation===aiSequence)$('ai-result').value=data.body;
  }
  catch(error){if(operation===aiSequence)$('ai-status').textContent=error.message;}
  finally{
    if(operation===aiSequence){button.disabled=false;apply.disabled=false;button.textContent=target?'구역 전사':'원본 전사';}
  }
}
aiDialog.addEventListener('close',()=>{aiSequence++;aiTarget=null;$('ai-run').disabled=false;$('apply-ai').disabled=false;});
async function copyPrompt(){
  try{await navigator.clipboard.writeText(aiPrompt);notify('전사 요청을 복사했어요.');}
  catch{$('ai-prompt').focus();$('ai-prompt').select();notify('선택한 요청을 복사해 주세요.');}
}

$('search').addEventListener('input',ev=>{state.search=ev.target.value;renderSidebar();});
$('note-sort').addEventListener('change',()=>renderSidebar());
$('transcript').addEventListener('input',ev=>{if(!state.current)return;state.current.body=ev.target.value;dirty();});
$('file-input').addEventListener('change',ev=>void upload(ev.target.files[0]));
saveBtn.addEventListener('click',()=>void save());
$('logout').addEventListener('click',async ev=>{
  const button=ev.currentTarget;
  if(state.busy){notify('진행 중인 작업이 끝난 뒤 로그아웃해 주세요.');return;}
  button.disabled=true;
  try{
    if(!await save())return;
    if(state.dirty || state.busy){
      notify('편집 내용을 저장한 뒤 로그아웃해 주세요.');
      return;
    }
    if(useSupabase){
      await api('/api/auth/logout',{method:'POST'});
      location.replace('/');
    }else location.assign('/cdn-cgi/access/logout');
  }catch(error){notify(error.message);}
  finally{button.disabled=false;}
});
window.addEventListener('beforeunload',ev=>{if(state.dirty){ev.preventDefault();ev.returnValue='';}});
$('add-subject').addEventListener('click',()=>{
  subjectForm.reset();
  $('subject-status').hidden=true;
  subjectDialog.showModal();
});
subjectForm.addEventListener('submit',async ev=>{
  ev.preventDefault();
  const status=$('subject-status'), submit=subjectForm.querySelector('[type="submit"]');
  const name=subjectForm.elements.name.value.trim();
  if(submit.disabled)return;
  if(!name){
    status.textContent='과목 이름을 입력해 주세요.';
    status.hidden=false;
    return;
  }
  submit.disabled=true;
  status.hidden=true;
  try{
    const subject=await api('/api/subjects',jsonRequest('POST',{name}));
    if(!state.subjects.includes(subject.name))state.subjects.push(subject.name);
    state.subject=subject.name;
    state.search='';$('search').value='';
    renderSidebar();
    subjectDialog.close();
  }catch(error){
    if(error.loginRequired)subjectDialog.close();
    else{status.textContent=error.message;status.hidden=false;}
  }finally{submit.disabled=false;}
});
noteForm.addEventListener('submit',async ev=>{
  ev.preventDefault();const fields=new FormData(noteForm),input={title:fields.get('title').trim(),subject:fields.get('subject').trim()};
  if(!input.title||!input.subject||state.busy)return;
  if(noteDialogMode==='edit'){
    Object.assign(state.current,input);renderMeta();renderSidebar();dirty();noteDialog.close();return;
  }
  if(!await save())return;
  state.busy=true;
  try{
    const note=await api('/api/notes',jsonRequest('POST',input));
    const key=fields.get('template');
    const template=Object.hasOwn(noteTemplates,key)?noteTemplates[key]:null;
    if(template)note.body=template;
    state.notes.unshift(note);
    if(state.subject!==note.subject)state.subject='';
    state.search='';$('search').value='';
    noteDialog.close();state.busy=false;selectNote(note.id);
    if(template){setTab('text');$('transcript').focus();dirty();}
  }
  catch(error){notify(error.message);}finally{state.busy=false;}
});
cardForm.addEventListener('submit',ev=>{
  ev.preventDefault();
  const d=new FormData(cardForm), change={title:d.get('title').trim(),text:d.get('text'),color:d.get('color')};
  if(!change.title || !state.current || state.busy)return;
  boardSnapshot();
  if(editingCard){const c=cardById(editingCard);if(c)Object.assign(c,change);}
  else if(state.current.board.cards.length<100){
    const offset=(state.current.board.cards.length%5)*24;
    state.current.board.cards.push({id:crypto.randomUUID(),x:18+offset,y:23+offset,w:244,h:144,...change});
  }else{notify('이 보드의 카드 수가 한도에 도달했어요.');return;}
  cardDialog.close();renderBoard();dirty();
});
document.querySelector('.tabs').addEventListener('keydown',ev=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(ev.key))return;
  const idx=tabs.indexOf(state.tab);
  const step=(idx+tabs.length+(ev.key==='ArrowRight'?1:-1))%tabs.length;
  const next=tabs[ev.key==='Home'?0:ev.key==='End'?tabs.length-1:step];
  ev.preventDefault();setTab(next);document.querySelector('[data-tab="'+next+'"]').focus();
});
document.addEventListener('click',async ev=>{
  const closer=ev.target.closest('[data-close]');if(closer){$(closer.dataset.close).close();return;}
  const filter=ev.target.closest('[data-subject]');
  if(filter){state.subject=filter.dataset.subject;renderSidebar();return;}
  const entry=ev.target.closest('.note-item');
  if(entry){
    if(entry.dataset.id!==state.current?.id&&await save())selectNote(entry.dataset.id);
    if(entry.dataset.id===state.current?.id){
      setSidebar(false);
      if(entry.dataset.sourceBlock){setTab('source');sourceLinks.focusBlock(entry.dataset.sourceBlock);}
    }
    return;
  }
  const tab=ev.target.closest('[data-tab]');if(tab&&state.current){setTab(tab.dataset.tab);return;}
  const requestedMode=ev.target.closest('[data-mode]');if(requestedMode&&state.current){setMode(requestedMode.dataset.mode);return;}
  const e=ev.target.closest('[data-action]'), action=e?.dataset.action;
  if(action==='sidebar'){setSidebar();return;}
  if(action==='new-note'){if($workspace.hidden){notify('노트 저장소에 연결한 뒤 만들 수 있어요.');return;}openNoteDialog('new');return;}
  if(!state.current)return;
  if(action==='note-details')openNoteDialog('edit');
  else if(action==='publication')await openPublication();
  else if(action==='download')exportNote();
  else if(action==='insert-transcript')insertTranscript(e.dataset.template);
  else if(action==='upload')$('file-input').click();
  else if(action==='add-card')newCard();
  else if(action==='undo'&&state.undo.length){Object.assign(state.current.board,state.undo.pop());renderBoard();dirty();}
  else if(action==='delete-card'&&editingCard){
    boardSnapshot();const current=state.current.board;
    current.cards=current.cards.filter(c=>c.id!==editingCard);
    current.edges=current.edges.filter(x=>x.from!==editingCard&&x.to!==editingCard);
    cardDialog.close();renderBoard();dirty();
  }else if(action==='ai')openAI();
  else if(action==='document')await openDocumentEditor();
  else if(action==='copy-prompt')await copyPrompt();
  else if(action==='transcribe')await runAI();
  else if(action==='apply-ai'){
    let text=$('ai-result').value.trim();
    if(!text){$('ai-status').textContent='변환한 글을 입력해 주세요.';return;}
    text=text.replace(/^\x60{3}(?:markdown|md|latex|tex)?\s*\n/i,'').replace(/\n\x60{3}\s*$/,'');
    if(aiTarget){
      const {note,block}=aiTarget;
      if(state.current!==note||!blockList(note).includes(block)){$('ai-status').textContent='편집할 구역을 다시 선택해 주세요.';return;}
      if(block.type==='math')text=window.AstraMarkup.mathSource(text);
      if(!text){$('ai-status').textContent='구역에 넣을 수식을 입력해 주세요.';return;}
      if(text.length>4000){$('ai-status').textContent='구역 하나에는 최대 4,000자까지 넣을 수 있어요.';return;}
      block.body=text;
      aiDialog.close();sourceLinks.focusBlock(block.id);dirty();return;
    }
    const addition=[state.current.body.trimEnd(),text].filter(Boolean).join('\n\n');
    if(addition.length>100000){$('ai-status').textContent='노트가 너무 길어요. 새 노트에 붙여넣어 주세요.';return;}
    state.current.body=addition;$('transcript').value=addition;aiDialog.close();setTab('text');dirty();
  }else{
    const edit=ev.target.closest('[data-edit-card]');if(edit){editCard(edit.dataset.editCard);return;}
    const card=ev.target.closest('[data-card]');if(card&&state.mode==='link'){connectTo(card.dataset.card);return;}
    const hit=ev.target.closest('[data-edge]');if(hit&&state.mode==='link'){
      const [from,to]=hit.dataset.edge.split(':');boardSnapshot();
      state.current.board.edges=state.current.board.edges.filter(e=>e.from!==from||e.to!==to);
      renderBoard();dirty();
    }
  }
});

async function loadNotes(){
  $('loading').hidden=false;
  $('loading').textContent='노트를 불러오는 중…';
  try{
    const initial=await api('/api/notes');
    state.notes=initial.notes;state.ai=initial.aiAvailable;state.account=initial.account;
    state.subjects=initial.subjects??[];
    $('add-subject').hidden=!useSupabase;
    const email=state.account.email;
    $('account-email').textContent=email||'로그인됨';
    $('account-email').title=email||'';
    $('account').hidden=false;
    const locationParams=new URLSearchParams(location.search);
    const requested=state.notes.find(note=>note.id===locationParams.get('note'));
    const next=requested||state.notes[0];
    if(next)selectNote(next.id,requested&&locationParams.get('block'));
    else{$('loading').textContent='표시할 노트가 없어요.';}
    if(loginResult)notify(loginResult);
  }catch(error){
    if(error.loginRequired)$('loading').hidden=true;
    else $('loading').textContent=error.message;
  }
}
void loadNotes();
