export function textFromPdf(items) {
  const lines = [];
  let parts = [];
  let prior;
  function flush() {
    if (parts.length) lines.push(parts.join('').trim());
    parts = [];
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const x = item.transform?.[4], y = item.transform?.[5];
    if (prior && Number.isFinite(y) && Number.isFinite(prior.y) && Math.abs(y - prior.y) > Math.max(prior.height * .6, 2)) {
      flush();
    } else if (prior && parts.length && item.str && !/^\s/.test(item.str) && !/\s$/.test(parts.at(-1))
      && Number.isFinite(x) && x - (prior.x + prior.width) > Math.max(prior.height * .12, 1)) {
      parts.push(' ');
    }
    if (item.str) parts.push(item.str);
    if (item.hasEOL) flush();
    prior = {x, y, height: item.height || 0, width: item.width || 0};
  }
  flush();
  return lines.join('\n').trim();
}

export function readPageXml(text) {
  if (text.length > 1_000_000 || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('PAGE XML 파일을 확인해 주세요.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const find = (node, localName) => [...node.getElementsByTagNameNS('*', localName)];
  if (doc.documentElement.localName !== 'PcGts' || find(doc, 'parsererror').length || find(doc, 'Page').length !== 1) {
    throw new Error('eScriptorium에서 이 쪽을 PAGE XML로 내보내 주세요.');
  }
  const content = node => {
    const equivalents = [...node.children].filter(child => child.localName === 'TextEquiv');
    return equivalents.sort((a, b) => Number(a.getAttribute('index') || 0) - Number(b.getAttribute('index') || 0))
      .map(equiv => find(equiv, 'Unicode')[0]?.textContent.trim()).find(Boolean) || '';
  };
  const indexed = find(doc, 'RegionRefIndexed').sort((a, b) => Number(a.getAttribute('index')) - Number(b.getAttribute('index')));
  const regions = find(doc, 'TextRegion');
  const ordered = new Map(regions.map(region => [region.getAttribute('id'), region]));
  const reading = indexed.map(ref => ordered.get(ref.getAttribute('regionRef'))).filter(Boolean);
  const page = find(doc, 'Page')[0];
  const width = Number(page.getAttribute('imageWidth')), height = Number(page.getAttribute('imageHeight'));
  const references = [];
  function textRegion(region) {
    const lines = [];
    for (const line of find(region, 'TextLine')) {
      const text = content(line);
      if (!text) continue;
      lines.push(text);
      const coords = [...line.children].find(child => child.localName === 'Coords')?.getAttribute('points');
      if (!coords || !width || !height) continue;
      const points = coords.trim().split(/\s+/).map(point => point.split(',').map(Number));
      const x = points.map(point => point[0]), y = points.map(point => point[1]);
      const rect = lineRect(Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y), width, height);
      if (rect) references.push({text, rect});
    }
    return lines.join('\n') || content(region);
  }
  const body = [...new Set([...reading, ...regions])].map(textRegion).filter(Boolean).join('\n\n');
  if (!body) throw new Error('PAGE XML 안에 저장한 전사 내용이 없어요.');
  return {body, references};
}

export function lineRect(x1, y1, x2, y2, width, height, region = {x: 0, y: 0, w: 1, h: 1}) {
  if (![x1, y1, x2, y2, width, height].every(Number.isFinite)
      || x1 < 0 || y1 < 0 || x2 <= x1 || y2 <= y1 || x2 > width || y2 > height) return null;
  return {
    x: region.x + region.w * x1 / width, y: region.y + region.h * y1 / height,
    w: region.w * (x2 - x1) / width, h: region.h * (y2 - y1) / height,
  };
}

export function pageSections(text) {
  const result = [];
  let section = '', inMath = false;
  for (const line of text.trim().split(/\r?\n/)) {
    if (!inMath && section.length + line.length + 1 > 4000) {
      result.push(section.trimEnd());
      section = '';
    }
    section += (section ? '\n' : '') + line;
    if ((line.match(/(?<!\\)\$\$/g) || []).length % 2) inMath = !inMath;
    if (section.length > 4000) throw new Error('한 줄이나 수식이 너무 길어요. 4,000자 이하의 블록으로 나눠 주세요.');
  }
  if (section.trim()) result.push(section.trimEnd());
  return result.filter(Boolean);
}
