import {validDocumentLayout} from './layout.js';

function validSourceBlocks(blocks) {
  if (blocks === undefined) return true;
  if (!Array.isArray(blocks) || blocks.length > 100) return false;
  const ids = new Set();
  for (const block of blocks) {
    if (!block || typeof block.id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(block.id) || ids.has(block.id)) return false;
    ids.add(block.id);
    if (!['text','math','figure'].includes(block.type) || typeof block.title !== 'string' || block.title.length > 130
        || typeof block.body !== 'string' || block.body.length > 4000) return false;
    if (block.page !== null && (!Number.isInteger(block.page) || block.page < 1 || block.page > 10000)) return false;
    const rect = block.rect;
    if (rect !== null && (!rect || block.page !== 1
        || ![rect.x,rect.y,rect.w,rect.h].every(Number.isFinite)
        || rect.x < 0 || rect.y < 0 || rect.w <= 0 || rect.h <= 0
        || rect.x + rect.w > 1.000001 || rect.y + rect.h > 1.000001)) return false;
  }
  return true;
}

export function validBoard(b) {
  if (!b || !Array.isArray(b.cards) || !Array.isArray(b.edges) || !Array.isArray(b.strokes)) return false;
  if (!validSourceBlocks(b.sourceBlocks) || !validDocumentLayout(b.documentLayout)) return false;
  const coords=(point)=>Array.isArray(point) && point.length===2 && point.every(Number.isFinite);
  const ids = new Set(b.cards.map(c=>c?.id));
  return b.cards.length<=100 && ids.size===b.cards.length && b.edges.length<=250 && b.strokes.length<=300 &&
    b.cards.every(c=>c && typeof c.id==='string' && c.id.length<=80 && [c.x,c.y,c.w,c.h].every(Number.isFinite) && c.w>0 && c.h>0 &&
      typeof c.title==='string' && c.title.length<=130 && typeof c.text==='string' && c.text.length<=850 && ['mint','violet','blue','sand'].includes(c.color)) &&
    b.edges.every(e=>e && ids.has(e.from) && ids.has(e.to) && e.from!==e.to) &&
    b.strokes.every(s=>s && Array.isArray(s.points) && s.points.length<=600 && s.points.every(coords) && ['#21614f','#6a4fa1','#dd8047'].includes(s.color));
}

export function detachSourceLinks(board) {
  if (!Array.isArray(board.sourceBlocks)) return board;
  return {...board, sourceBlocks: board.sourceBlocks.map(block => ({...block, page: null, rect: null}))};
}
