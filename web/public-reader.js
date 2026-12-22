'use strict';

const get = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const share = params.get('share') || '';
const validShare = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(share);
const preview = !share && /^[a-z0-9-]{1,55}$/i.test(params.get('preview') || '') ? params.get('preview') : '';
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const strokeColors = new Set(['#21614f', '#6a4fa1', '#dd8047']);
const cardColors = new Set(['mint', 'violet', 'blue', 'sand']);
const sourceTypes = new Map([['text', '글'], ['math', '수식'], ['figure', '그림']]);
const boardWidth = 750;
const boardHeight = 475;

function node(tag, text, className) {
  const el = document.createElement(tag);
  if (typeof text === 'string') el.textContent = text;
  if (className) el.className = className;
  return el;
}

function svg(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  return el;
}

function route(original = false) {
  if(preview)return '/api/astra?' + new URLSearchParams({route:'notes/' + preview});
  return '/api/astra?' + new URLSearchParams({route: 'public/' + share + (original ? '/original' : '')});
}

function originalUrl(attachment) {
  if(!preview)return route(true);
  if(params.get('original')!=='1'||typeof attachment.url!=='string')return '';
  const url=new URL(attachment.url,location.origin);
  if(url.origin!==location.origin)return '';
  if(preview==='frobenius'&&url.pathname==='/sample/frobenius.png')return url.href;
  return url.pathname==='/api/astra'&&url.searchParams.get('route')==='notes/'+preview+'/file'?url.href:'';
}

function renderText(container, body, options) {
  if (typeof body !== 'string' || !body.trim()) return [];
  if (window.AstraMarkup) return window.AstraMarkup.render(container, body, options) || [];
  container.append(node('p', body));
  return [];
}

function anchorId(prefix, label, used, fallback) {
  const slug = String(label || '').normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 64);
  const root = prefix + (slug || fallback);
  let id = root;
  let count = 2;
  while (used.has(id)) id = root + '-' + count++;
  used.add(id);
  return id;
}

function showOutline(items) {
  if (items.length < 2) return;
  const list = get('reader-outline-links');
  for (const {id, label, sub} of items) {
    const li = node('li', '', sub ? 'is-subsection' : '');
    const link = node('a', label);
    link.href = '#' + encodeURIComponent(id);
    li.append(link);
    list.append(li);
  }
  get('reader-outline').hidden = false;
}

function showOriginal(attachment) {
  const media = get('reader-original-view');
  const type = attachment?.type;
  if (type !== 'application/pdf' && !imageTypes.has(type)) return null;
  const url = originalUrl(attachment);
  if(!url)return null;
  const layout = get('reader-original');
  const link = get('reader-original-link');
  const name = typeof attachment.name === 'string' && attachment.name.trim() ? attachment.name : '필기 원본';
  get('reader-file-name').textContent = name;
  link.href = url;
  layout.hidden = false;
  layout.closest('.reader-layout').classList.add('has-original');

  if (type === 'application/pdf') {
    link.textContent = preview?'PDF 원본 열기':'PDF 내려받기';
    if(!preview){link.download = name;link.removeAttribute('target');}
    media.append(node('p', 'PDF를 열면 노트에 표시된 쪽수에서 원본을 확인할 수 있어요.', 'reader-original-unavailable'));
    return {type};
  }

  const viewport = node('div', '', 'reader-image-wrap');
  const image = node('img');
  const mask = node('div', '', 'reader-mask');
  const back = node('a', '정리 구역으로 돌아가기', 'btn compact reader-back');
  link.before(back);
  mask.hidden = true;
  back.hidden = true;
  mask.setAttribute('aria-hidden', 'true');
  image.alt = name;
  image.decoding = 'async';
  image.addEventListener('error', () => {
    back.hidden = true;
    media.replaceChildren(node('p', '원본 이미지를 불러오지 못했어요.', 'reader-original-unavailable'));
    for (const jump of get('reader-section-list').querySelectorAll('[data-source-jump]')) jump.disabled = true;
  });
  image.src = url;
  viewport.append(image, mask);
  media.append(viewport);
  media.tabIndex = 0;
  media.setAttribute('aria-label', '필기 원본 이미지');
  return {
    type,
    jump(rect, article) {
      if (!image.isConnected) return;
      const {x, y, w, h} = rect;
      mask.style.left = x * 100 + '%';
      mask.style.top = y * 100 + '%';
      mask.style.width = w * 100 + '%';
      mask.style.height = h * 100 + '%';
      mask.hidden = false;
      back.href = '#' + article.id;
      back.hidden = false;
      const reveal = () => {
        media.focus({preventScroll: true});
        mask.scrollIntoView({block: 'center', inline: 'nearest'});
      };
      if (image.complete && image.naturalWidth > 0) reveal();
      else image.addEventListener('load', reveal, {once: true});
      get('reader-original-status').textContent = '선택한 구간을 원본 이미지에 표시했어요.';
    },
  };
}

function sourceRect(rect) {
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return null;
  const {x, y, w, h} = rect;
  if (x < 0 || y < 0 || x >= 1 || y >= 1 || w <= 0 || h <= 0 || x + w > 1 + 1e-9 || y + h > 1 + 1e-9) return null;
  return {x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y)};
}

function showSections(blocks, original, used) {
  if (!Array.isArray(blocks) || !blocks.length) return [];
  const list = get('reader-section-list');
  const entries = [];
  for (const block of blocks) {
    if (!block || !sourceTypes.has(block.type)) continue;
    const title = typeof block.title === 'string' && block.title.trim() ? block.title : '구역 ' + (entries.length + 1);
    const article = node('article', '', 'reader-source');
    article.id = anchorId('source-', block.id || title, used, entries.length + 1);
    article.tabIndex = -1;
    const heading = node('h3', title);
    const header = node('header', '', 'reader-source-header');
    const meta = node('p', '', 'reader-source-meta');
    const body = node('div', '', 'reader-markup');
    header.append(heading);

    const page = Number.isSafeInteger(block.page) && block.page > 0 ? block.page : null;
    const rect = sourceRect(block.rect);
    meta.append(node('span', sourceTypes.get(block.type)));
    if (page) meta.append(node('span', '원본 ' + page + '쪽'));
    if (original?.jump && rect && (!page || page === 1)) {
      const jump = node('button', '원본 위치 보기', 'btn compact');
      jump.type = 'button';
      jump.dataset.sourceJump = '';
      jump.setAttribute('aria-label', title + '의 원본 위치 보기');
      jump.addEventListener('click', () => original.jump(rect, article));
      header.append(jump);
    }

    article.append(header, meta, body);
    const text = typeof block.body === 'string' ? block.body.trim() : '';
    if (block.type === 'math' && text && window.AstraMarkup?.math) {
      const formula = node('div', '', 'math-block');
      formula.tabIndex = 0;
      const tex = window.AstraMarkup.mathSource(text);
      window.AstraMarkup.math(formula, tex, true);
      body.append(formula);
    } else {
      renderText(body, text, {headingPrefix: article.id + '-heading-'});
    }
    if (!body.childNodes.length) body.hidden = true;
    list.append(article);
    entries.push({id: article.id, label: title, sub: true});
  }
  if (!entries.length) return [];
  get('reader-sections').hidden = false;
  return [{id: 'reader-sections', label: '정리 구역'}, ...entries];
}

function showTranscript(body) {
  if (typeof body !== 'string' || !body.trim()) return [];
  const transcript = get('reader-transcript-body');
  const headings = renderText(transcript, body);
  get('reader-transcript').hidden = false;
  const entries = [{id: 'reader-transcript', label: '정리 노트'}];
  const firstLevel = Math.min(...headings.map(({level}) => level));
  for (const {id, element, level} of headings) {
    const copy = element.cloneNode(true);
    for (const math of copy.querySelectorAll('.katex-html')) math.remove();
    const label = copy.textContent.trim();
    if (!label) continue;
    const rank = Math.min(6, level - firstLevel + 3);
    const heading = node('h' + rank);
    heading.id = id;
    heading.tabIndex = -1;
    heading.append(...element.childNodes);
    element.replaceWith(heading);
    entries.push({id: heading.id, label, sub: true});
  }
  return entries;
}

function boardArrow(from, to) {
  const right = to.x + to.w / 2 >= from.x + from.w / 2;
  const sign = right ? 1 : -1;
  const startX = right ? from.x + from.w : from.x;
  const startY = from.y + from.h / 2;
  const endX = right ? to.x : to.x + to.w;
  const endY = to.y + to.h / 2;
  const pull = Math.max(24, Math.abs(endX - startX) / 2);
  const d = ['M', startX, startY, 'C', startX + sign * pull, startY, endX - sign * pull, endY, endX, endY].join(' ');
  return svg('path', {d, stroke: '#53806c', 'stroke-width': '2.4', fill: 'none', 'marker-end': 'url(#reader-arrowhead)'});
}

function showBoard(board) {
  const cards = Array.isArray(board?.cards) ? board.cards.filter(card => card && typeof card.id === 'string'
    && [card.x, card.y, card.w, card.h].every(Number.isFinite) && card.w > 0 && card.h > 0) : [];
  const lines = get('reader-board-paths');
  const marker = svg('marker', {id: 'reader-arrowhead', markerWidth: 9, markerHeight: 9, refX: 8, refY: 4.5, orient: 'auto', markerUnits: 'userSpaceOnUse'});
  marker.append(svg('path', {d: 'M0 0 8 4.5 0 9', fill: 'none', stroke: '#53806c', 'stroke-width': 1.7}));
  const defs = svg('defs', {});
  defs.append(marker);
  lines.append(defs);

  const cardById = new Map(cards.map(card => [card.id, card]));
  const connections = get('reader-board-links');
  for (const edge of Array.isArray(board?.edges) ? board.edges : []) {
    const from = cardById.get(edge?.from);
    const to = cardById.get(edge?.to);
    if (!from || !to) continue;
    lines.append(boardArrow(from, to));
    connections.append(node('li', (from.title || '카드') + ' → ' + (to.title || '카드')));
  }
  for (const stroke of Array.isArray(board?.strokes) ? board.strokes : []) {
    if (!Array.isArray(stroke?.points) || !strokeColors.has(stroke.color)) continue;
    const points = stroke.points.filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite));
    if (!points.length) continue;
    if (points.length === 1) {
      lines.append(svg('circle', {cx: points[0][0], cy: points[0][1], r: 2, fill: stroke.color}));
    } else {
      const d = points.map(([x, y], i) => (i ? 'L' : 'M') + x + ' ' + y).join(' ');
      lines.append(svg('path', {d, stroke: stroke.color, 'stroke-width': 3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none'}));
    }
  }

  const visual = get('reader-board-cards');
  const list = get('reader-board-list');
  for (const card of cards) {
    const title = typeof card.title === 'string' && card.title.trim() ? card.title : '풀이 카드';
    const text = typeof card.text === 'string' ? card.text : '';
    const el = node('article', '', 'board-card');
    el.dataset.color = cardColors.has(card.color) ? card.color : 'mint';
    el.style.left = card.x / boardWidth * 100 + '%';
    el.style.top = card.y / boardHeight * 100 + '%';
    el.style.width = card.w / boardWidth * 100 + '%';
    el.style.height = card.h / boardHeight * 100 + '%';
    const heading = node('header');
    heading.append(node('h3', title));
    el.append(heading, node('p', text, 'card-body'));
    visual.append(el);

    const li = node('li');
    const label = node('strong');
    const body = node('p');
    if (window.AstraMarkup?.inline) {
      window.AstraMarkup.inline(label, title);
      window.AstraMarkup.inline(body, text);
    } else {
      label.textContent = title;
      body.textContent = text;
    }
    li.append(label, body);
    list.append(li);
  }
  if (!cards.length && lines.childElementCount < 2) return false;
  connections.hidden = !connections.childElementCount;
  get('reader-board-text').hidden = !cards.length;
  get('reader-board').hidden = false;
  return true;
}

function showNote(note) {
  document.title = note.title + ' · 필기실';
  get('reader-title').textContent = note.title;
  const subject = get('reader-subject');
  subject.textContent = typeof note.subject === 'string' ? note.subject : '';
  subject.hidden = !subject.textContent;
  const date = new Date(note.publishedAt || '');
  if (!Number.isNaN(date.getTime())) {
    const published = get('reader-date');
    published.dateTime = date.toISOString();
    published.textContent = '공개 ' + new Intl.DateTimeFormat('ko-KR', {dateStyle: 'long', timeZone: 'Asia/Seoul'}).format(date);
    published.hidden = false;
  }

  const used = new Set();
  const entries = [];
  const original = showOriginal(note.attachment);
  if (original) entries.push({id: 'reader-original', label: '필기 원본'});
  entries.push(...showSections(note.board?.sourceBlocks, original, used));
  entries.push(...showTranscript(note.body));
  if (showBoard(note.board)) entries.push({id: 'reader-board', label: '풀이 보드'});
  showOutline(entries);
  get('reader-empty').hidden = entries.length > 0;
  get('reader-content').hidden = false;
  get('reader-print').hidden = false;
  get('reader-status').hidden = true;
  if (location.hash) {
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* Leave malformed fragments as-is. */ }
    get(id)?.scrollIntoView({block: 'start'});
  }
}

async function loadReader() {
  const status = get('reader-status');
  const retry = get('reader-retry');
  retry.hidden = true;
  if (!validShare&&!preview) {
    status.textContent = '공유 링크가 올바르지 않아요.';
    return;
  }
  if(preview)get('reader-mode').textContent='내 저장본 미리보기';
  status.textContent = '노트를 불러오는 중이에요.';
  try {
    const response = await fetch(route(), {cache: 'no-store', credentials: preview?'same-origin':'omit', redirect: 'error'});
    if(preview&&[401,403].includes(response.status)){
      status.textContent='필기실에 로그인한 뒤 미리보기를 다시 여세요.';
      return;
    }
    if (response.status === 404 || response.status === 410) {
      status.textContent = preview?'저장된 노트를 찾을 수 없어요.':'공유가 중지되었거나 사용할 수 없는 링크예요.';
      return;
    }
    if (!response.ok) throw new Error('Publication request failed.');
    const data = await response.json();
    const note = preview?data:data.note;
    if (!note || typeof note.title !== 'string') throw new Error('Publication response has no note.');
    showNote(note);
  } catch {
    status.textContent = '노트를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.';
    retry.hidden = false;
  }
}

get('reader-retry').addEventListener('click', loadReader);
get('reader-print').addEventListener('click',()=>window.print());
void loadReader();
