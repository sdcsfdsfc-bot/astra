import {layoutLimit, layoutRect} from './layout-model.js';
import {hasConnectedStraightEdges, inkFigures} from './figure-evidence.js';

const wholePage = {x: 0, y: 0, w: 1, h: 1};
const right = rect => rect.x + rect.w;
const bottom = rect => rect.y + rect.h;
const area = rect => rect.w * rect.h;

function bounds(x0, y0, x1, y1) {
  const x = Math.max(0, x0), y = Math.max(0, y0);
  return layoutRect({x, y, w: Math.min(1, x1) - x, h: Math.min(1, y1) - y});
}

function union(a, b) {
  return bounds(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(right(a), right(b)), Math.max(bottom(a), bottom(b)));
}

function expand(rect, horizontal, vertical = horizontal) {
  return bounds(rect.x - horizontal, rect.y - vertical, right(rect) + horizontal, bottom(rect) + vertical);
}

function overlap(a, b) {
  return Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x))
    * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
}

function intervalGap(startA, endA, startB, endB) {
  return Math.max(0, Math.max(startA, startB) - Math.min(endA, endB));
}

function onPage(viewport, rect) {
  const [x0, y0, x1, y1] = viewport.convertToViewportRectangle(rect);
  return bounds(Math.min(x0, x1) / viewport.width, Math.min(y0, y1) / viewport.height,
    Math.max(x0, x1) / viewport.width, Math.max(y0, y1) / viewport.height);
}

function printedLines(viewport, items) {
  const lines = [];
  let current;
  for (const item of items) {
    if (!item.str?.trim() || !item.transform || !item.width || !item.height) {
      if (item.hasEOL) current = null;
      continue;
    }
    const [, , , , x, y] = item.transform;
    // PDF text coordinates are baseline based. The viewport applies rotation and flips the y axis.
    const rect = onPage(viewport, [x, y - item.height * .23, x + item.width, y + item.height * .88]);
    if (!rect) continue;
    const gap = current ? rect.x - right(current.rect) : 0;
    if (current && gap >= -.007 && gap < .025 && Math.abs(rect.y - current.rect.y) < .007) {
      const space = /^\s/.test(item.str) || /\s$/.test(current.body) || gap > .003 ? ' ' : '';
      current.body = (current.body.trimEnd() + space + item.str.trim()).slice(0, 4000);
      current.rect = union(current.rect, rect);
    } else {
      current = {kind: 'text', body: item.str.trim().slice(0, 4000), rect};
      lines.push(current);
    }
    if (item.hasEOL) current = null;
  }
  // PDF encodings sometimes substitute primes, minus signs, and norms with arrows.
  for (const line of lines) {
    if (/[↑↓→]/.test(line.body) && /[=()[\]0-9]/.test(line.body) || /^[()[\]\s\w+*/^'\-]{1,32}\s*=\s*$/u.test(line.body)) {
      line.kind = 'ink';
      line.body = '';
    }
  }
  return lines;
}

function inkGroups(viewport, annotations) {
  const groups = [];
  for (const annotation of annotations) {
    if (annotation.subtype !== 'Ink' || annotation.rect?.length !== 4) continue;
    let box = onPage(viewport, annotation.rect);
    if (!box) continue;
    // Reject a malformed appearance rectangle that would hide the layout of the entire page.
    if (box.w > .85 && box.h > .55) continue;
    for (let i = groups.length - 1; i >= 0; i--) {
      const other = groups[i];
      const xGap = intervalGap(box.x, right(box), other.x, right(other));
      const yGap = intervalGap(box.y, bottom(box), other.y, bottom(other));
      const sameLine = yGap < .004 && Math.abs((box.y + box.h / 2) - (other.y + other.h / 2)) < .017;
      if ((sameLine && xGap < .024 || xGap < .006 && yGap < .008)
          && Math.max(bottom(box), bottom(other)) - Math.min(box.y, other.y) < .11) {
        box = union(box, other);
        groups.splice(i, 1);
      }
    }
    groups.push(box);
  }
  return groups.filter(box => box.w > .004 || box.h > .005)
    .map(rect => ({kind: 'ink', body: '', rect: expand(rect, .004)}));
}

function rasterFigures(image, letters, colored) {
  if (!image) return [];
  const {data, width, height} = image;
  const size = 3, columns = Math.ceil(width / size), rows = Math.ceil(height / size);
  const cells = new Uint8Array(columns * rows);
  const letterCells = new Uint8Array(cells.length);
  const padding = colored ? 0 : 1;
  for (const {rect} of letters) {
    const x0 = Math.max(0, Math.floor(rect.x * columns) - padding);
    const x1 = Math.min(columns, Math.ceil(right(rect) * columns) + padding);
    const y0 = Math.max(0, Math.floor(rect.y * rows) - padding);
    const y1 = Math.min(rows, Math.ceil(bottom(rect) * rows) + padding);
    for (let y = y0; y < y1; y++) letterCells.fill(1, y * columns + x0, y * columns + x1);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const hi = Math.max(data[i], data[i + 1], data[i + 2]);
      const lo = Math.min(data[i], data[i + 1], data[i + 2]);
      const at = Math.floor(y / size) * columns + Math.floor(x / size);
      const visible = colored ? hi - lo >= 55 && lo <= 176 : hi <= 160 && hi - lo < 55;
      if (visible && (colored || !letterCells[at]) && data[i + 3] > 180) {
        cells[at] = 1;
      }
    }
  }
  const figures = [];
  for (let cell = 0; cell < cells.length; cell++) {
    if (!cells[cell]) continue;
    const queue = [cell];
    cells[cell] = 0;
    let minX = columns, minY = rows, maxX = 0, maxY = 0;
    for (let index = 0; index < queue.length; index++) {
      const value = queue[index], x = value % columns, y = Math.floor(value / columns);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(rows - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(columns - 1, x + 1); nx++) {
          const neighbor = ny * columns + nx;
          if (!cells[neighbor]) continue;
          cells[neighbor] = 0;
          queue.push(neighbor);
        }
      }
    }
    const w = maxX - minX + 1, h = maxY - minY + 1;
    if (w / columns < .08 || h / rows < .033 || queue.length / (w * h) > .55) continue;
    // Typed labels can touch a colored side of the diagram. Reject a group dominated by
    // text, while keeping the connecting pixels of a larger figure intact.
    if (colored && queue.filter(value => letterCells[value]).length / queue.length > .7) continue;
    const edgePixels = queue.filter(value => {
      const x = value % columns, y = Math.floor(value / columns);
      return Math.min(x - minX, maxX - x, y - minY, maxY - y) < 2;
    }).length;
    if (edgePixels / queue.length > .92) continue;
    const colors = bounds(minX / columns, minY / rows, (maxX + 1) / columns, (maxY + 1) / rows);
    if (colors.w > .55 && colors.h < .22) {
      const inside = queue.filter(value => {
        const x = value % columns, y = Math.floor(value / columns);
        return x > minX + 2 && x < maxX - 2 && y > minY + h * .35 && y < maxY - 2;
      }).length;
      if (inside / queue.length < .15) continue;
    }
    const chart = colors.w > .34 && colors.h > .26;
    const minimumEdge = Math.max(columns * .055, Math.max(w, h) * .21);
    // Color can retain a dense chart whose curves cross its axes. A monochrome candidate needs
    // substantial connected edges in different directions, not just a fraction bar or underline.
    if (!(colored && chart) && !hasConnectedStraightEdges(queue, columns, minimumEdge)) continue;
    // Leave room for the labels and for an external legend on a large chart.
    const rect = expand(colors, chart ? .102 : .032, chart ? .032 : .018);
    figures.push({kind: 'figure', body: '', rect});
  }
  return removeContained(figures);
}

function removeContained(figures) {
  return figures.filter((figure, i) =>
    !figures.some((other, j) => j !== i && area(other.rect) > area(figure.rect)
      && overlap(figure.rect, other.rect) / area(figure.rect) > .88));
}

function ordered(items) {
  return items.sort((a, b) => Math.abs(a.rect.y - b.rect.y) < .009
    ? a.rect.x - b.rect.x : a.rect.y - b.rect.y);
}

function makeBlock(item) {
  return {...item, id: crypto.randomUUID(), source: {...item.rect}};
}

export function extractPdfLayout(viewport, items, annotations, raster) {
  const text = printedLines(viewport, items);
  const penFigures = inkFigures(annotations, Math.min(viewport.width, viewport.height)).flatMap(group => {
    const parts = group.filter(annotation => annotation.rect?.length === 4).map(annotation => onPage(viewport, annotation.rect)).filter(Boolean);
    return parts.length ? [{kind: 'figure', body: '', rect: expand(parts.reduce(union), .012, .023)}] : [];
  });
  const colored = rasterFigures(raster, text, true);
  const monochrome = rasterFigures(raster, text, false).filter(candidate => !colored.some(figure =>
    overlap(candidate.rect, figure.rect) / Math.max(area(candidate.rect), area(figure.rect)) > .75));
  const figures = removeContained([...colored, ...monochrome, ...penFigures]);
  const pens = inkGroups(viewport, annotations.filter(annotation => {
    if (annotation.subtype !== 'Ink' || annotation.rect?.length !== 4) return false;
    const box = onPage(viewport, annotation.rect);
    return box && !penFigures.some(figure => overlap(figure.rect, box) / area(box) > .995);
  }));
  const foreground = [...pens];
  for (const line of text) {
    if (figures.some(figure => overlap(line.rect, figure.rect) / area(line.rect) > .91)) continue;
    const covered = foreground.find(block => block.kind === 'ink' && overlap(line.rect, block.rect) / area(line.rect) > .42);
    if (covered) {
      covered.rect = union(covered.rect, line.rect);
    } else {
      foreground.push(line);
    }
  }
  const blocks = [...figures, ...foreground];
  if (!foreground.length && !text.length && !annotations.some(annotation => annotation.subtype === 'Ink')) {
    blocks.push({kind: 'ink', body: '', rect: wholePage});
  }
  if (!blocks.length || blocks.length > layoutLimit) return [makeBlock({kind: 'ink', body: '', rect: wholePage})];
  return ordered(blocks).map(makeBlock);
}

export function mergeRecognizedLayout(local, recognized) {
  if (!recognized?.length) return local;
  const nativeFigures = local.filter(block => block.kind === 'figure');
  const model = recognized.filter(block => !nativeFigures.some(figure =>
    overlap(block.rect, figure.rect) / Math.min(area(block.rect), area(figure.rect)) > .62));
  const uncovered = local.filter(block => block.kind !== 'figure' && !(block.kind === 'ink' && area(block.rect) > .95) && !model.some(other =>
    overlap(block.rect, other.rect) / area(block.rect) > .52
    || block.kind === 'ink' && overlap(block.rect, other.rect) / area(other.rect) > .9 && area(block.rect) < area(other.rect) * 2.2));
  const combined = [...nativeFigures, ...model.map(makeBlock), ...uncovered];
  return combined.length <= layoutLimit ? ordered(combined) : local;
}

export function layoutMarkdown(blocks) {
  return blocks.map(block => {
    if (block.kind === 'math') return block.body.trim() ? '$$\n' + block.body.trim() + '\n$$' : '[수식 판독 확인]';
    if (block.kind === 'figure') return block.body.trim() ? '[그림] ' + block.body.trim() : '[그림 · 원본 구역]';
    if (block.kind === 'ink') return '[판독 확인 · 원본 구역]';
    return block.body.trim();
  }).filter(Boolean).join('\n\n');
}
