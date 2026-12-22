export const layoutKinds = ['text', 'math', 'figure', 'ink'];
export const layoutLimit = 140;

export function layoutRect(rect) {
  if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return null;
  const {x, y, w, h} = rect;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.000001 || y + h > 1.000001) return null;
  return {x, y, w: Math.min(w, 1 - x), h: Math.min(h, 1 - y)};
}

export function validLayoutPage(blocks) {
  if (!Array.isArray(blocks) || !blocks.length || blocks.length > layoutLimit) return false;
  const ids = new Set();
  for (const block of blocks) {
    if (!block || typeof block.id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(block.id) || ids.has(block.id)
        || !layoutKinds.includes(block.kind) || !layoutRect(block.rect) || !layoutRect(block.source)
        || typeof block.body !== 'string' || block.body.length > 4000) return false;
    if (block.drawing !== undefined) {
      const drawing = block.drawing;
      if (block.kind !== 'figure' || drawing?.kind !== 'drawing' || !Array.isArray(drawing.elements)
          || drawing.elements.length > 160 || typeof drawing.jpg !== 'string' || drawing.jpg.length > 185_000
          || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(drawing.jpg)) return false;
    }
    ids.add(block.id);
  }
  return true;
}

export function validDocumentLayout(layout) {
  if (layout === undefined) return true;
  if (!layout || typeof layout.source !== 'string' || layout.source.length > 320 || !layout.pages
      || Array.isArray(layout.pages) || typeof layout.pages !== 'object') return false;
  const pages = Object.entries(layout.pages);
  return pages.length <= 100 && pages.every(([page, blocks]) =>
    /^[1-9][0-9]{0,4}$/.test(page) && Number(page) <= 10000 && validLayoutPage(blocks));
}

export function parseLayoutResponse(text) {
  const plain = text.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/, '');
  const result = JSON.parse(plain);
  if (!Array.isArray(result?.blocks) || !result.blocks.length || result.blocks.length > layoutLimit) throw new TypeError('Invalid layout');
  return result.blocks.map(block => {
    const [x0, y0, x1, y1] = Array.isArray(block?.box) ? block.box : [];
    const rect = layoutRect({x: x0 / 1000, y: y0 / 1000, w: (x1 - x0) / 1000, h: (y1 - y0) / 1000});
    if (!rect || !block.box.every(Number.isFinite) || block.box.length !== 4 || !layoutKinds.includes(block.kind)
        || typeof block.body !== 'string' || block.body.length > 4000
        || ((block.kind === 'text' || block.kind === 'math') && !block.body.trim())) throw new TypeError('Invalid layout block');
    return {kind: block.kind, body: block.body.trim(), rect};
  });
}
