import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const source = await readFile(new URL('../web/markup.js', import.meta.url), 'utf8');

function element(tag) {
  return {
    tagName: tag.toUpperCase(),
    id: '',
    classList: {add() {}},
    childNodes: [],
    replaceChildren(...children) {this.childNodes = children;},
    append(...children) {this.childNodes.push(...children);},
  };
}

function markup() {
  const window = {};
  const document = {
    createElement: element,
    createTextNode: textContent => ({textContent}),
  };
  runInNewContext(source, {window, document});
  return window.AstraMarkup;
}

test('unfinished math leaves subsequent prose and headings readable', () => {
  const target = element('article');
  const headings = markup().render(target, '$$ x + 1\n\n남아 있어야 할 문장\n\n## 다음 절');
  assert.equal(headings.length, 1);
  assert.equal(headings[0].label, '다음 절');
  assert.equal(target.childNodes[1].childNodes[0].textContent, '남아 있어야 할 문장');
});

test('publication headings with the same name in two parts get separate IDs', () => {
  const renderer = markup();
  const block = renderer.render(element('article'), '# 풀이', {headingPrefix: 'added-block-'});
  const transcript = renderer.render(element('article'), '## 풀이\n\n## 풀이');
  assert.notEqual(block[0].id, transcript[0].id);
  assert.notEqual(transcript[0].id, transcript[1].id);
});

test('links accept HTTP(S) and intra-note fragments while rendering other markup as text', () => {
  const renderer = markup();
  const target = element('article');
  renderer.inline(target, '<img src=x onerror=alert(1)> [강의](https://ocw.mit.edu/) [실행](javascript:alert(1))');
  assert.match(target.childNodes[0].textContent, /^<img/);
  assert.equal(target.childNodes[1].href, 'https://ocw.mit.edu/');
  assert.match(target.childNodes[2].textContent, /javascript:/);
  const internal = element('article');
  renderer.inline(internal, '[풀이 구역](#source-풀이-1)');
  assert.equal(internal.childNodes[0].href, '#source-풀이-1');
});

test('editor and export can normalize common formulas without double delimiters', () => {
  const {mathSource} = markup();
  assert.equal(mathSource(' $$ x^2 $$ '), 'x^2');
  assert.equal(mathSource('$x^2$'), 'x^2');
  assert.equal(mathSource('\\[ x^2 \\]'), 'x^2');
  assert.equal(mathSource('x^2'), 'x^2');
});
