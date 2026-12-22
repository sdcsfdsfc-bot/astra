import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validBoard, detachSourceLinks} from '../worker/board.js';

const legacy = {cards: [], edges: [], strokes: []};
const equation = {
  id: 'solution-1', title: '적분', type: 'math', body: '\\int x^2\\,dx', page: 1,
  rect: {x: 0.125, y: 0.75, w: 0.875, h: 0.15},
};

test('legacy layouts and ordered source blocks validate without losing editing data', () => {
  assert.ok(validBoard(legacy));
  const sourceBlocks = [equation, {...equation, id: 'source-2', page: 412, rect: null}];
  assert.ok(validBoard({...legacy, sourceBlocks}));
  assert.ok(validBoard({...legacy, sourceBlocks: [{...equation, page: null, rect: null}]}));
  for (const bad of [
    [equation, equation],
    [{...equation, page: 2}],
    [{...equation, page: null}],
    [{...equation, page: 10001, rect: null}],
    [{...equation, rect: {...equation.rect, x: 0.5}}],
    [{...equation, rect: {...equation.rect, h: NaN}}],
    [{...equation, type: 'html'}],
    [{...equation, body: 'x'.repeat(4001)}],
  ]) assert.equal(validBoard({...legacy, sourceBlocks: bad}), false);

  const board = {...legacy, sourceBlocks};
  const updated = detachSourceLinks(board);
  assert.deepEqual(updated.sourceBlocks, sourceBlocks.map(block => ({...block, page: null, rect: null})));
  assert.equal(board.sourceBlocks[0].rect.x, 0.125);
  assert.equal(detachSourceLinks(legacy), legacy);
});
