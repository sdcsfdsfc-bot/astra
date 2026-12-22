import {layoutKinds, layoutLimit, layoutRect} from './layout-model.js';

const labels = {text: '글', math: '수식', figure: '그림', ink: '판독 대기'};

function styleBox(element, rect) {
  Object.assign(element.style, {
    left: rect.x * 100 + '%', top: rect.y * 100 + '%',
    width: rect.w * 100 + '%', height: rect.h * 100 + '%',
  });
}

function blockImage(original, rect) {
  const image = document.createElement('canvas');
  const x = Math.floor(rect.x * original.width), y = Math.floor(rect.y * original.height);
  const w = Math.max(1, Math.min(original.width - x, Math.ceil(rect.w * original.width)));
  const h = Math.max(1, Math.min(original.height - y, Math.ceil(rect.h * original.height)));
  image.width = w;
  image.height = h;
  image.getContext('2d').drawImage(original, x, y, w, h, 0, 0, w, h);
  return image;
}

export function createLayoutEditor({root, original, showSource, onChange, readBlock, editDrawing, canRecognize, signal}) {
  const field = name => root.querySelector('[data-layout="' + name + '"]');
  const paper = field('paper'), choices = field('blocks'), form = field('properties');
  const kind = field('kind'), body = field('body'), reader = field('read'), draw = field('draw');
  const prev = field('earlier'), next = field('later'), remove = field('remove');
  const region = field('add'), coords = ['x', 'y', 'w', 'h'].map(name => field(name));
  let blocks = [], active, busy = false, crop, drag;
  const listen = (element, event, handler) => element.addEventListener(event, handler, {signal});
  const current = () => blocks.find(block => block.id === active);

  function showProperties() {
    const block = current();
    form.hidden = !block;
    choices.value = active || '';
    if (!block) {
      showSource(null);
      return;
    }
    kind.value = block.kind;
    body.value = block.body;
    body.placeholder = block.kind === 'math' ? 'LaTeX 수식 입력' : block.kind === 'figure' ? '그림 설명' : '원본을 보고 글을 입력하세요.';
    region.disabled = !crop || busy || blocks.length >= layoutLimit;
    reader.disabled = busy || !canRecognize || block.kind === 'figure';
    draw.hidden = !editDrawing || block.kind !== 'figure';
    draw.textContent = block.drawing ? '선과 점 수정' : '편집 가능한 선으로';
    prev.disabled = busy || blocks[0] === block;
    next.disabled = busy || blocks.at(-1) === block;
    for (const input of coords) input.value = String(Number((block.rect[input.name] * 100).toFixed(2)));
    showSource(block.source);
  }

  function select(id, focus = false) {
    active = id;
    for (const element of paper.children) element.setAttribute('aria-pressed', String(element.dataset.block === id));
    showProperties();
    if (focus) {
      form.scrollIntoView({block: 'nearest'});
      body.focus({preventScroll: true});
    }
  }

  function paint() {
    paper.style.aspectRatio = original.width + '/' + original.height;
    const options = [new Option('편집할 블록 선택', '')];
    const elements = [];
    for (const [index, block] of blocks.entries()) {
      const caption = block.body.replace(/\s+/g, ' ').slice(0, 42);
      const label = (index + 1) + '. ' + labels[block.kind] + (caption ? ' · ' + caption : '');
      options.push(new Option(label, block.id));
      const view = document.createElement('div');
      view.tabIndex = 0;
      view.setAttribute('role', 'button');
      view.setAttribute('aria-label', label);
      view.className = 'doc-layout-block doc-layout-' + block.kind;
      view.dataset.block = block.id;
      styleBox(view, block.rect);
      const font = block.rect.h * original.height / original.width * (block.kind === 'math' ? 56 : 68);
      view.style.setProperty('--block-font', Math.max(1.05, Math.min(3, font)) + 'cqw');
      if (block.kind === 'figure' || block.kind === 'ink') {
        const edited = block.drawing && window.AstraSourceLinks.figurePreview({title: block.body, figure: block.drawing});
        view.append(edited || blockImage(original, block.source));
      } else if (block.kind === 'math') {
        window.AstraMarkup.render(view, '$$\n' + block.body + '\n$$');
      } else {
        window.AstraMarkup.render(view, block.body);
      }
      elements.push(view);
    }
    choices.replaceChildren(...options);
    paper.replaceChildren(...elements);
    select(current()?.id);
    region.disabled = busy || !crop || blocks.length >= layoutLimit;
  }

  function commit(value) {
    blocks = value;
    paint();
    onChange(blocks);
  }

  function changeBlock(block, updates) {
    commit(blocks.map(value => value.id === block.id ? {...value, ...updates} : value));
  }

  function reorder(offset) {
    const index = blocks.findIndex(block => block.id === active);
    if (busy || index < 0 || !blocks[index + offset]) return;
    const updated = [...blocks];
    [updated[index], updated[index + offset]] = [updated[index + offset], updated[index]];
    commit(updated);
  }

  listen(choices, 'change', () => select(choices.value));
  listen(paper, 'click', event => {
    const node = event.target.closest('[data-block]');
    if (!busy && node && !drag?.moved) select(node.dataset.block);
  });
  listen(paper, 'keydown', event => {
    const node = event.target.closest('[data-block]');
    if (!busy && node && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      select(node.dataset.block, true);
    }
  });
  listen(paper, 'pointerdown', event => {
    const node = event.target.closest('[data-block]');
    if (busy || !node || event.button !== 0 || active !== node.dataset.block) return;
    const block = current();
    const {width, height} = paper.getBoundingClientRect();
    drag = {id: event.pointerId, node, block, width, height, x: event.clientX, y: event.clientY, moved: false};
  });
  listen(paper, 'pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) paper.setPointerCapture(event.pointerId);
    drag.moved = true;
    const {rect} = drag.block;
    drag.rect = {...rect, x: Math.max(0, Math.min(1 - rect.w, rect.x + dx / drag.width)),
      y: Math.max(0, Math.min(1 - rect.h, rect.y + dy / drag.height))};
    styleBox(drag.node, drag.rect);
  });
  for (const name of ['pointerup', 'pointercancel']) {
    listen(paper, name, event => {
      if (!drag || drag.id !== event.pointerId) return;
      const move = drag;
      drag = null;
      if (move.moved && name === 'pointerup') changeBlock(move.block, {rect: move.rect});
      else if (move.moved) styleBox(move.node, move.block.rect);
    });
  }
  listen(form, 'submit', event => {
    event.preventDefault();
    const block = current();
    if (!block || busy || !layoutKinds.includes(kind.value)) return;
    const rect = layoutRect(Object.fromEntries(coords.map(input => [input.name, input.valueAsNumber / 100])));
    if (!rect) {
      field('status').textContent = '위치와 크기가 쪽 안에 들어오도록 입력해 주세요.';
      return;
    }
    const value = kind.value === 'math' ? window.AstraMarkup.mathSource(body.value) : body.value.trim();
    const type = kind.value === 'ink' && value ? 'text' : kind.value;
    const {drawing, ...plain} = block;
    changeBlock(block, {...plain, drawing: type === 'figure' ? drawing : undefined, kind: type, body: value, rect});
    field('status').textContent = '블록 수정 내용을 적용했어요.';
  });
  listen(prev, 'click', () => reorder(-1));
  listen(next, 'click', () => reorder(1));
  listen(remove, 'click', () => {
    if (busy || !current()) return;
    if (blocks.length === 1) {
      field('status').textContent = '쪽에 블록을 하나 이상 남겨 주세요.';
      return;
    }
    commit(blocks.filter(block => block.id !== active));
  });
  listen(region, 'click', () => {
    if (!crop || busy || blocks.length >= layoutLimit) return;
    active = crypto.randomUUID();
    commit([...blocks, {id: active, kind: 'ink', rect: {...crop}, source: {...crop}, body: ''}]);
    select(active, true);
  });
  listen(reader, 'click', async () => {
    const block = current();
    if (!block || busy || !canRecognize) return;
    if (block.body && !window.confirm('이 블록을 새 전사 초안으로 바꿀까요?')) return;
    field('status').textContent = '이 원본 구역을 읽는 중…';
    try {
      const value = await readBlock(block.source);
      if (signal.aborted || !blocks.some(item => item.id === block.id)) return;
      if (!value) {
        field('status').textContent = '전사 초안을 받지 못했어요. 원본 구역을 확인하고 다시 시도해 주세요.';
        return;
      }
      const math = block.kind === 'math' || /^\s*\$\$[\s\S]*\$\$\s*$/.test(value);
      changeBlock(block, {kind: math ? 'math' : 'text', body: (math ? window.AstraMarkup.mathSource(value) : value).slice(0, 4000)});
      field('status').textContent = '이 구역의 전사 초안을 넣었어요.';
    } catch (error) {
      if (!signal.aborted) field('status').textContent = error.message;
    }
  });
  listen(draw, 'click', async () => {
    const block = current();
    if (busy || block?.kind !== 'figure' || !editDrawing) return;
    try {
      await editDrawing(block, figure => changeBlock(block, {drawing: figure}));
    } catch (error) {
      if (!signal.aborted) field('status').textContent = error.message;
    }
  });

  return {
    show(value) {
      active = undefined;
      blocks = value;
      field('status').textContent = '';
      paint();
    },
    busy(value) {
      busy = value;
      choices.disabled = value;
      for (const node of form.elements) node.disabled = value;
      showProperties();
      region.disabled = busy || !crop || blocks.length >= layoutLimit;
    },
    selection(rect) {
      crop = rect;
      region.disabled = busy || !crop || blocks.length >= layoutLimit;
    },
    pick(point) {
      const block = [...blocks].reverse().find(({source}) =>
        point.x >= source.x && point.y >= source.y && point.x <= source.x + source.w && point.y <= source.y + source.h);
      if (block) select(block.id);
    },
  };
}
