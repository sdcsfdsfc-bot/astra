const directions = Array.from({length: 24}, (_, index) => {
  const angle = index * Math.PI / 24;
  return [Math.cos(angle), Math.sin(angle)];
});

// A straight edge should remain dense along its length, even after projecting a slightly slanted line.
export function hasConnectedStraightEdges(cells, columns, minLength) {
  const supported = [];
  for (const [cos, sin] of directions) {
    const offsets = new Map();
    for (const value of cells) {
      const x = value % columns, y = Math.floor(value / columns);
      const normal = Math.round((-sin * x + cos * y) / 2.4);
      const along = Math.round(cos * x + sin * y);
      let row = offsets.get(normal);
      if (!row) offsets.set(normal, row = new Set());
      row.add(along);
    }
    const hasEdge = [...offsets.values()].some(row => {
      if (row.size < minLength * .7) return false;
      const points = [...row].sort((a, b) => a - b);
      let start = 0;
      for (let i = 1; i < points.length; i++) {
        if (points[i] - points[i - 1] > 2) start = i;
        const span = points[i] - points[start];
        if (span >= minLength && (i - start) / span >= .84) return true;
      }
      return false;
    });
    if (!hasEdge) continue;
    if (supported.some(([x, y]) => Math.abs(x * cos + y * sin) < .83)) return true;
    supported.push([cos, sin]);
  }
  return false;
}

function inkCoordinate(list, index) {
  const point = list[index];
  return typeof point === 'object' ? [point?.x, point?.y] : [list[index * 2], list[index * 2 + 1]];
}

function straightInkSegment(list, annotation, unit) {
  if (!list || list.length < 2) return null;
  const count = typeof list[0] === 'object' ? list.length : Math.floor(list.length / 2);
  if (count < 2) return null;
  const start = inkCoordinate(list, 0), end = inkCoordinate(list, count - 1);
  const dx = end[0] - start[0], dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < unit * .006) return null;
  const cos = dx / length, sin = dy / length;
  let previous = start, traveled = 0, deviation = 0;
  for (let i = 1; i < count; i++) {
    const point = inkCoordinate(list, i);
    if (!point.every(Number.isFinite)) return null;
    traveled += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    deviation = Math.max(deviation, Math.abs(-sin * (point[0] - start[0]) + cos * (point[1] - start[1])));
    previous = point;
  }
  const short = length < unit * .03;
  const straightness = length / traveled;
  const closeToChord = short && deviation <= Math.max(unit * .0011, length * .07);
  if (straightness < (closeToChord ? .77 : .89) || deviation > Math.max(unit * .0016, length * .053)) return null;
  return {annotation, start, end, cos, sin, length};
}

function tickPosition(axis, tick, unit) {
  if (tick.annotation === axis.annotation || tick.length > axis.length * .35
      || Math.abs(axis.cos * tick.cos + axis.sin * tick.sin) > .56) return null;
  const [x, y] = axis.start;
  const cross = ([px, py]) => -(px - x) * axis.sin + (py - y) * axis.cos;
  const a = cross(tick.start), b = cross(tick.end);
  const tolerance = unit * .0018;
  if (a * b > 0 && Math.min(Math.abs(a), Math.abs(b)) > tolerance) return null;
  const midX = (tick.start[0] + tick.end[0]) / 2 - x, midY = (tick.start[1] + tick.end[1]) / 2 - y;
  const t = (midX * axis.cos + midY * axis.sin) / axis.length;
  return t > .035 && t < .965 ? t : null;
}

function arrowWing(shaft, segment, tip, end, unit) {
  if (shaft.annotation === segment.annotation || segment.length > shaft.length * .34) return 0;
  const nearStart = Math.hypot(segment.start[0] - tip[0], segment.start[1] - tip[1]);
  const nearEnd = Math.hypot(segment.end[0] - tip[0], segment.end[1] - tip[1]);
  if (Math.min(nearStart, nearEnd) > unit * .009) return 0;
  const [x, y] = nearStart < nearEnd ? segment.end : segment.start;
  const dx = x - tip[0], dy = y - tip[1];
  const back = (dx * shaft.cos + dy * shaft.sin) * (end ? -1 : 1);
  const side = -dx * shaft.sin + dy * shaft.cos;
  return back > segment.length * .27 && Math.abs(side) > segment.length * .28 ? Math.sign(side) : 0;
}

export function inkFigures(annotations, unit) {
  const segments = annotations.flatMap(annotation => annotation.subtype === 'Ink'
    && Array.isArray(annotation.inkLists)
    ? annotation.inkLists.map(list => straightInkSegment(list, annotation, unit)).filter(Boolean) : []);
  const used = new Set(), figures = [];
  for (const axis of segments.filter(segment => segment.length >= unit * .068).sort((a, b) => b.length - a.length)) {
    if (used.has(axis.annotation)) continue;
    const ticks = [];
    for (const segment of segments) {
      if (used.has(segment.annotation)) continue;
      const position = tickPosition(axis, segment, unit);
      if (position !== null && !ticks.some(tick => Math.abs(tick.position - position) < .12)) {
        ticks.push({position, annotation: segment.annotation});
      }
    }
    let edges = ticks.length >= 3 ? ticks.map(tick => tick.annotation) : [];
    if (!edges.length) {
      for (const [end, tip] of [axis.start, axis.end].entries()) {
        const left = segments.find(candidate => !used.has(candidate.annotation) && arrowWing(axis, candidate, tip, end, unit) === -1);
        const right = segments.find(candidate => !used.has(candidate.annotation) && arrowWing(axis, candidate, tip, end, unit) === 1);
        if (left && right && left.annotation !== right.annotation) {
          edges = [left.annotation, right.annotation];
          break;
        }
      }
    }
    if (!edges.length) continue;
    const group = [axis.annotation, ...edges];
    group.forEach(annotation => used.add(annotation));
    figures.push(group);
  }
  return figures;
}
