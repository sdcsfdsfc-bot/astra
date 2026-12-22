export const figureLimit = 160;
export const pointLimit = 600;
export const drawingTypes = new Set(['line', 'arrow', 'rectangle', 'ellipse', 'diamond', 'text', 'freedraw']);

function validPoint(point) {
  return Array.isArray(point) && point.length === 2
    && point.every(value => Number.isFinite(value) && Math.abs(value) <= 100_000);
}

function polyline(points, {start = false, end = false, color = '#1b1b1f'} = {}) {
  if (!Array.isArray(points) || points.length < 2 || points.length > pointLimit || !points.every(validPoint)) return null;
  const [x, y] = points[0];
  if (points.every(point => point[0] === x && point[1] === y)) return null;
  return {
    type: start || end ? 'arrow' : 'line',
    x, y, points: points.map(([px, py]) => [px - x, py - y]),
    startArrowhead: start ? 'arrow' : null,
    endArrowhead: end ? 'arrow' : null,
    strokeColor: color, strokeWidth: 2, roughness: 0, roundness: null,
  };
}

export function detectedDrawing({nodes, edges}) {
  const shapes = nodes.map(({shape, x, y, w, h, polygon}) => {
    const type = {rectangle: 'rectangle', rounded_rectangle: 'rectangle', diamond: 'diamond',
      ellipse: 'ellipse', circle: 'ellipse'}[shape];
    if (!type) return polygon?.length ? polyline([...polygon, polygon[0]]) : null;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
    return {type, x, y, width: w, height: h, strokeWidth: 2, roughness: 0};
  });
  return [...shapes, ...edges.map(edge => polyline(edge.points, edge))].filter(Boolean);
}

export function tracedDrawing({paths}) {
  return paths.map(path => polyline(path.points, {color: path.color})).filter(Boolean);
}

export function graphDrawing(csv) {
  const rows = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(line => line.trim());
  const num = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
  const points = [];
  for (const [index, row] of rows.entries()) {
    const columns = row.trim().split(row.includes('\t') ? '\t' : row.includes(';') ? ';' : ',')
      .map(value => value.trim().replace(/^"([^"]*)"$/, '$1'));
    if (columns.length >= 2 && columns.slice(0, 2).every(value => num.test(value) && Number.isFinite(Number(value)))) {
      points.push(columns.slice(0, 2).map(Number));
    } else if (index || columns.length < 2 || !columns.slice(0, 2).every(value => /^[a-zA-Z][\w ()\/.-]*$/.test(value))) {
      throw new Error('숫자로 된 X·Y 좌표가 필요해요. WebPlotDigitizer에서 데이터 한 세트를 CSV로 내보내 주세요.');
    }
  }
  if (points.length < 2 || points.length > pointLimit) throw new Error('좌표가 2~600개인 CSV를 선택해 주세요.');
  const xValues = points.map(([x]) => x), yValues = points.map(([, y]) => y);
  const left = Math.min(...xValues), right = Math.max(...xValues);
  const bottom = Math.min(...yValues), top = Math.max(...yValues);
  if ((left === right && bottom === top) || !Number.isFinite(right - left) || !Number.isFinite(top - bottom)) {
    throw new Error('서로 다른 범위 안의 좌표를 두 개 이상 선택해 주세요.');
  }
  const width = 600, height = 350, margin = 30;
  const xAt = x => margin + (right === left ? width / 2 : width * ((x - left) / (right - left)));
  const yAt = y => margin + (top === bottom ? height / 2 : height * ((top - y) / (top - bottom)));
  const xAxis = polyline([[margin, margin + height], [margin + width + 12, margin + height]], {end: true});
  const yAxis = polyline([[margin, margin + height], [margin, margin - 12]], {end: true});
  const curve = polyline(points.map(([x, y]) => [xAt(x), yAt(y)]), {color: '#21614f'});
  const text = (value, x, y) => ({type: 'text', x, y, text: String(Number(value.toPrecision(5))), fontSize: 15, fontFamily: 2});
  return [xAxis, yAxis, curve, text(left, xAt(left), margin + height + 8), text(bottom, 0, yAt(bottom) - 8),
    ...(right !== left ? [text(right, xAt(right) - 18, margin + height + 8)] : []),
    ...(top !== bottom ? [text(top, 0, yAt(top) - 8)] : [])];
}
