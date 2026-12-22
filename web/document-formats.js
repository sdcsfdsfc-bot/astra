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
  const body = [...new Set([...reading, ...regions])]
    .map(region => find(region, 'TextLine').map(content).filter(Boolean).join('\n') || content(region))
    .filter(Boolean).join('\n\n');
  if (!body) throw new Error('PAGE XML 안에 저장한 전사 내용이 없어요.');
  return body;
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
