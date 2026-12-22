import assert from 'node:assert/strict';
import {test} from 'node:test';
import {extractPdfLayout} from '../dist/vercel/pdf-layout.js';

const viewport = {width: 300, height: 420, convertToViewportRectangle: rect => rect};
const line = (x0, y0, x1, y1) => ({
  subtype: 'Ink',
  rect: [Math.min(x0, x1) - 1, Math.min(y0, y1) - 1, Math.max(x0, x1) + 1, Math.max(y0, y1) + 1],
  inkLists: [new Float32Array([x0, y0, x1, y1])],
});
function raster(segments, color = [0, 0, 0]) {
  const {width, height} = viewport;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const [x0, y0, x1, y1] of segments) {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2;
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + (x1 - x0) * i / steps);
      const y = Math.round(y0 + (y1 - y0) * i / steps);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const offset = ((y + dy) * width + x + dx) * 4;
          data.set(color, offset);
        }
      }
    }
  }
  return {width, height, data};
}
const figures = blocks => blocks.filter(block => block.kind === 'figure');

test('connected straight edges identify a grayscale triangle', () => {
  const image = raster([[60, 80, 180, 138], [180, 138, 60, 210], [60, 210, 60, 80]]);
  const result = extractPdfLayout(viewport, [], [], image);
  assert.equal(figures(result).length, 1);
  const [block] = figures(result);
  assert.ok(block.rect.x < 60 / 300 && block.rect.x + block.rect.w > 180 / 300);
});

test('a colored triangle retains its whole outline when a printed label touches a side', () => {
  const image = raster([[40, 180, 172, 95], [172, 95, 159, 180], [159, 180, 40, 180]], [18, 36, 185]);
  const items = [{str: 'r₁', width: 11, height: 10, transform: [10, 0, 0, 10, 80, 179]},
    {str: 'r₂', width: 11, height: 10, transform: [10, 0, 0, 10, 101, 140]}];
  const [figure] = figures(extractPdfLayout(viewport, items, [], image));
  assert.ok(figure.rect.x < 40 / 300 && figure.rect.x + figure.rect.w > 172 / 300);
});

test('long underlines and isolated fraction bars stay with transcription', () => {
  const ink = [line(60, 60, 150, 60), line(70, 105, 130, 105), line(84, 89, 89, 98)];
  const image = raster([[55, 218, 155, 218], [75, 230, 133, 230]]);
  const result = extractPdfLayout(viewport, [], ink, image);
  assert.equal(figures(result).length, 0);
  assert.ok(result.some(block => block.kind === 'ink'));
});

test('pen lines with three separate ticks and a separate long arrow are figures', () => {
  const ink = [
    line(40, 115, 155, 115), line(55, 108, 55, 121),
    line(92, 109, 92, 122), line(132, 108, 132, 121),
    line(55, 145, 64, 145), line(58, 148, 66, 148),
    line(213, 181, 213, 255), line(201, 242, 213, 255), line(213, 255, 225, 242),
  ];
  const result = extractPdfLayout(viewport, [], ink, null);
  assert.equal(figures(result).length, 2);
  assert.ok(result.some(block => block.kind === 'ink' && block.rect.y > .31 && block.rect.y < .4));
});
