(function () {
  'use strict';

  const BLOCK_LIMIT = 100;
  const PAGE_LIMIT = 10000;
  const TYPES = {text: '텍스트', math: '수식', figure: '그림 설명'};
  const MATH_TEMPLATES = [
    ['분수', '\\frac{', '}{b}', 'a'],
    ['제곱근', '\\sqrt{', '}', 'x'],
    ['제곱', '{', '}^{2}', 'x'],
    ['적분', '\\int ', '\\,dx', 'f(x)'],
    ['합', '\\sum_{n=1}^{\\infty} ', '', 'a_n'],
    ['알파', '\\alpha ', '', ''],
    ['세타', '\\theta ', '', ''],
  ];

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, click, className = 'btn compact') {
    const node = element('button', className, text);
    node.type = 'button';
    node.addEventListener('click', click);
    return node;
  }

  function label(text, field) {
    const node = element('label', 'sl-label');
    node.append(element('span', '', text), field);
    return node;
  }

  function validRect(rect) {
    if (!rect || ![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) return null;
    if (rect.x < 0 || rect.y < 0 || rect.x >= 1 || rect.y >= 1 || rect.w <= 0 || rect.h <= 0) return null;
    if (rect.x + rect.w > 1 + 1e-9 || rect.y + rect.h > 1 + 1e-9) return null;
    return {x: rect.x, y: rect.y, w: Math.min(rect.w, 1 - rect.x), h: Math.min(rect.h, 1 - rect.y)};
  }

  function rectangleBetween(first, last) {
    if (!first || !last || ![first.x, first.y, last.x, last.y].every(Number.isFinite)) return null;
    const clamp = value => Math.max(0, Math.min(1, value));
    const left = clamp(Math.min(first.x, last.x));
    const right = clamp(Math.max(first.x, last.x));
    const top = clamp(Math.min(first.y, last.y));
    const bottom = clamp(Math.max(first.y, last.y));
    if (right - left < 0.01 || bottom - top < 0.01) return null;
    return validRect({x: left, y: top, w: right - left, h: bottom - top});
  }

  function detachSourceReferences(note) {
    if (!Array.isArray(note?.board?.sourceBlocks)) return false;
    let changed = false;
    for (const block of note.board.sourceBlocks) {
      if (!block || (block.page == null && block.rect == null)) continue;
      block.page = null;
      block.rect = null;
      changed = true;
    }
    return changed;
  }

  function attachmentType(note) {
    const mediaType = note?.attachment?.type || '';
    if (mediaType === 'application/pdf') return 'pdf';
    if (mediaType.startsWith('image/')) return 'image';
    return null;
  }

  function safeMediaUrl(attachment) {
    if (!attachment?.url) return null;
    try {
      const url = new URL(attachment.url, window.location.href);
      if (url.protocol === 'https:' || url.origin === window.location.origin) {
        if (url.origin === window.location.origin || url.hostname.endsWith('.supabase.co')) return url;
      }
    } catch {
      return null;
    }
    return null;
  }

  function selectedCoordinates(event, preview) {
    const box = preview.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return {x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height};
  }

  function positionRectangle(node, rect) {
    node.hidden = !rect;
    if (!rect) return;
    node.style.left = rect.x * 100 + '%';
    node.style.top = rect.y * 100 + '%';
    node.style.width = rect.w * 100 + '%';
    node.style.height = rect.h * 100 + '%';
  }

  function setMathPreview(preview, body) {
    const tex = window.AstraMarkup.mathSource(body);
    preview.replaceChildren();
    if (!tex) {
      preview.textContent = '입력한 수식이 여기에 표시돼요.';
      return;
    }
    try {
      if (!window.katex) throw new Error('KaTeX unavailable');
      window.katex.render(tex, preview, {displayMode: true, throwOnError: true, trust: false, maxExpand: 1000, maxSize: 14});
    } catch {
      preview.textContent = tex;
    }
  }

  function insertMath(field, before, after, placeholder) {
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const selected = field.value.slice(start, end) || placeholder;
    const insertion = before + selected + after;
    if (field.value.length - (end - start) + insertion.length > field.maxLength) return;
    field.setRangeText(insertion, start, end, 'end');
    field.focus();
    if (selected) field.setSelectionRange(start + before.length, start + before.length + selected.length);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  }

  function figurePreview(block) {
    const src = block.figure?.jpg;
    if (typeof src !== 'string' || src.length > 185_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) return null;
    const image = element('img', 'figure-preview');
    image.alt = block.title || '정리한 그림';
    image.src = src;
    image.loading = 'lazy';
    return image;
  }

  function init({container, getNote, onChange, onSelect, canDraft, onDraft, onFigure, onDocument}) {
    if (!container || typeof getNote !== 'function') throw new TypeError('Source links need a container and a note getter.');

    let currentId;
    let activeId = null;
    let removed = null;
    let titleField = null;
    let typeField = null;
    let notice = '';
    let noticeOutput = null;
    container.classList.add('sl-source-editor');

    function announce(message) {
      notice = message;
      if (noticeOutput) noticeOutput.textContent = message;
    }

    function change(note, message) {
      if (message) announce(message);
      if (typeof onChange === 'function') onChange(note);
    }

    function addBlock(note, type) {
      const blocks = Array.isArray(note.board.sourceBlocks) ? note.board.sourceBlocks : [];
      if (blocks.length >= BLOCK_LIMIT) {
        announce('구역은 노트마다 최대 100개까지 만들 수 있어요.');
        return;
      }
      const block = {
        id: crypto.randomUUID(), type, title: '', body: '',
        page: attachmentType(note) === 'image' ? 1 : null,
        rect: null,
      };
      if (note.board.sourceBlocks !== blocks) note.board.sourceBlocks = blocks;
      blocks.push(block);
      activeId = block.id;
      onSelect?.(note, block);
      change(note, '구역을 추가했어요.');
      render();
      titleField?.focus();
    }

    function moveBlock(note, block, distance) {
      const blocks = note.board.sourceBlocks;
      const from = blocks.findIndex(entry => entry.id === block.id);
      const to = from + distance;
      if (from < 0 || to < 0 || to >= blocks.length) return;
      blocks.splice(to, 0, blocks.splice(from, 1)[0]);
      change(note, '구역을 ' + (to + 1) + '번으로 옮겼어요.');
      render();
      container.querySelector(distance < 0 ? '.sl-earlier:not(:disabled)' : '.sl-later:not(:disabled)')?.focus();
      if (!container.contains(document.activeElement)) titleField?.focus();
    }

    function removeBlock(note, block) {
      const blocks = note.board.sourceBlocks;
      const index = blocks.findIndex(entry => entry.id === block.id);
      if (index < 0) return;
      removed = {index, block: blocks.splice(index, 1)[0]};
      activeId = blocks[Math.min(index, blocks.length - 1)]?.id || null;
      onSelect?.(note, blocks.find(entry => entry.id === activeId));
      change(note, '구역을 삭제했어요. 아래에서 되돌릴 수 있어요.');
      render();
      container.querySelector('.sl-restore')?.focus();
    }

    function restoreBlock(note) {
      if (!removed || note.board.sourceBlocks.length >= BLOCK_LIMIT) return;
      const {index, block} = removed;
      note.board.sourceBlocks.splice(Math.min(index, note.board.sourceBlocks.length), 0, block);
      removed = null;
      activeId = block.id;
      onSelect?.(note, block);
      change(note, '삭제한 구역을 복원했어요.');
      render();
      titleField?.focus();
    }

    function sourceDescription(block, mode) {
      if (!block.page) return '원본 연결 없음';
      if (mode === 'image') return block.rect ? '사진 구역 연결됨' : '사진 원본';
      return '원본 ' + block.page + '쪽';
    }

    function addImageTools(panel, note, block, url, describe) {
      const figure = element('figure', 'sl-photo');
      const image = element('img', 'sl-source-image');
      image.alt = (note.attachment?.name || '필기 사진') + ' 원본';
      const outline = element('span', 'sl-region');
      outline.setAttribute('aria-hidden', 'true');
      const corner = element('span', 'sl-first-corner');
      corner.hidden = true;
      corner.setAttribute('aria-hidden', 'true');

      let picking = false;
      let first = null;
      const start = button('사진에서 범위 지정', () => {
        picking = true;
        first = null;
        target.hidden = false;
        start.hidden = true;
        cancel.hidden = false;
        corner.hidden = true;
        hint.textContent = '사진에서 첫 번째 모서리를 누르세요.';
        target.focus();
      });
      start.disabled = true;

      const cancel = button('지정 취소', () => finish('범위 지정을 취소했어요.', true));
      cancel.hidden = true;

      const manual = element('details', 'sl-manual');
      const details = element('summary', '', '숫자로 범위 지정');
      const fieldsWrap = element('div', 'sl-range-fields');
      const form = element('form', 'sl-range-form');
      const fields = {};
      const specs = {x: '왼쪽', y: '위쪽', w: '너비', h: '높이'};
      for (const key of Object.keys(specs)) {
        const input = element('input', 'sl-control');
        input.type = 'number';
        input.inputMode = 'decimal';
        input.min = key === 'w' || key === 'h' ? '0.01' : '0';
        input.max = '100';
        input.step = 'any';
        input.required = true;
        fields[key] = input;
        fieldsWrap.append(label(specs[key] + ' (%)', input));
      }
      const apply = element('button', 'btn compact', '범위 적용');
      apply.type = 'submit';
      form.append(fieldsWrap, apply);
      manual.append(details, form);

      const clear = button('구역 표시 해제', () => {
        block.rect = null;
        refresh();
        change(note, '사진 전체로 연결했어요.');
        start.focus();
      });

      const hint = element('p', 'sl-help', '사진 위에 풀이가 있는 범위를 연결하거나 숫자로 지정할 수 있어요.');
      hint.setAttribute('role', 'status');
      const target = button('', event => {
        if (!picking) return;
        if (!event.detail) {
          finish('숫자로 범위를 지정할 수 있어요.', false);
          manual.open = true;
          fields.x.focus();
          return;
        }
        const point = selectedCoordinates(event, image);
        if (!point) return;
        if (!first) {
          first = point;
          corner.style.left = point.x * 100 + '%';
          corner.style.top = point.y * 100 + '%';
          corner.hidden = false;
          hint.textContent = '맞은편 모서리를 누르세요.';
          return;
        }
        const rect = rectangleBetween(first, point);
        if (!rect) {
          first = null;
          corner.hidden = true;
          hint.textContent = '선택 범위가 작아요. 첫 모서리와 맞은편 모서리를 다시 누르세요.';
          return;
        }
        applyRect(rect);
        finish('사진에 구역을 표시했어요.', true);
      }, 'sl-photo-target');
      target.setAttribute('aria-label', '사진에서 모서리 선택');
      target.hidden = true;

      target.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        finish('범위 지정을 취소했어요.', true);
      });

      function finish(message, refocus) {
        picking = false;
        first = null;
        target.hidden = true;
        start.hidden = false;
        cancel.hidden = true;
        corner.hidden = true;
        hint.textContent = message;
        if (refocus) start.focus();
      }

      function refresh() {
        const rect = validRect(block.rect);
        positionRectangle(outline, rect);
        clear.hidden = !rect;
        for (const [key, input] of Object.entries(fields)) {
          const fallback = key === 'w' || key === 'h' ? 1 : 0;
          input.value = String(Number(((rect?.[key] ?? fallback) * 100).toFixed(4)));
        }
        describe();
      }

      function applyRect(rect) {
        block.page = 1;
        block.rect = rect;
        refresh();
        change(note, '원본 사진과 구역을 연결했어요.');
      }

      form.addEventListener('submit', event => {
        event.preventDefault();
        const rect = validRect(Object.fromEntries(
          Object.entries(fields).map(([key, input]) => [key, Number(input.value) / 100]),
        ));
        if (!rect) {
          hint.textContent = '왼쪽과 너비, 위쪽과 높이를 각각 더했을 때 100% 이하여야 해요.';
          return;
        }
        applyRect(rect);
        finish('사진에 구역을 표시했어요.', false);
      });

      image.addEventListener('load', () => { start.disabled = false; });
      image.addEventListener('error', () => {
        start.disabled = true;
        finish('사진을 불러올 수 없어요.', false);
      });
      figure.append(image, outline, corner, target);
      const tools = element('div', 'sl-actions');
      const open = element('a', 'btn compact', '사진 크게 열기');
      open.href = url.toString();
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      tools.append(start, cancel, clear, open);
      panel.append(figure, tools, hint, manual);
      image.src = url.toString();
      refresh();
    }

    function addPdfTools(panel, note, block, url, describe) {
      const input = element('input', 'sl-control');
      input.type = 'number';
      input.min = '1';
      input.max = String(PAGE_LIMIT);
      input.step = '1';
      input.inputMode = 'numeric';
      input.required = true;
      input.value = String(block.page || 1);
      const frame = element('iframe', 'sl-pdf');
      frame.loading = 'lazy';
      frame.referrerPolicy = 'no-referrer';
      const open = element('a', 'btn compact', 'PDF 새 탭에서 열기');
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      const link = element('button', 'btn compact', 'PDF 쪽 연결');
      link.type = 'submit';
      const clear = button('쪽 연결 해제', () => {
        block.page = null;
        block.rect = null;
        update();
        change(note, '원본 쪽 연결을 해제했어요.');
        input.focus();
      });
      const form = element('form', 'sl-pdf-form');
      form.append(label('PDF 쪽', input), link, clear, open);
      form.addEventListener('submit', event => {
        event.preventDefault();
        const page = Number(input.value);
        if (!Number.isInteger(page) || page < 1 || page > PAGE_LIMIT) return;
        block.page = page;
        block.rect = null;
        update();
        change(note, 'PDF ' + page + '쪽에 연결했어요.');
      });

      function update() {
        const page = block.page || 1;
        const jump = new URL(url);
        jump.hash = 'page=' + page;
        if (frame.src !== jump.href) frame.src = jump.href;
        frame.title = '손필기 PDF 원본 ' + page + '쪽';
        open.href = jump.href;
        clear.hidden = block.page == null;
        describe();
      }
      panel.append(form, frame, element('p', 'sl-help', 'PDF는 쪽 번호로 연결돼요. 내장 뷰어가 지정한 쪽을 열지 않으면 새 탭에서 열어 해당 쪽으로 이동하세요.'));
      update();
    }

    function useNote(note) {
      if (currentId !== note?.id) {
        currentId = note?.id;
        activeId = null;
        removed = null;
        notice = '';
      }
    }

    function render() {
      const note = getNote();
      titleField = null;
      typeField = null;
      useNote(note);
      container.replaceChildren();
      if (!note?.board) return;
      const blocks = Array.isArray(note.board.sourceBlocks) ? note.board.sourceBlocks : [];
      const mode = attachmentType(note);
      const filename = note.attachment?.name;
      const source = safeMediaUrl(note.attachment);

      const top = element('div', 'sl-top');
      const intro = element('div', 'sl-intro');
      intro.append(element('h3', '', '원본과 연결한 풀이'), element('p', '', '편집할 구역을 추가하고 원본 위치와 연결하세요.'));
      const tools = element('div', 'sl-actions');
      for (const [type, name] of Object.entries(TYPES)) {
        const add = button(name + ' 추가', () => addBlock(note, type));
        add.disabled = blocks.length >= BLOCK_LIMIT;
        tools.append(add);
      }
      noticeOutput = element('p', 'sl-notice', notice);
      noticeOutput.setAttribute('role', 'status');
      top.append(intro, tools, noticeOutput);
      if (removed) {
        const restore = button('삭제 취소', () => restoreBlock(note), 'btn compact sl-restore');
        restore.disabled = blocks.length >= BLOCK_LIMIT;
        top.append(restore);
      }
      container.append(top);

      if (!blocks.length) {
        container.append(element('p', 'sl-empty', '풀이의 한 줄이나 그림 하나부터 정리할 수 있어요.'));
        return;
      }

      const selected = blocks.find(block => block.id === activeId) || blocks[0];
      activeId = selected.id;
      const index = blocks.indexOf(selected);
      const list = element('ol', 'sl-list');
      list.setAttribute('aria-label', '정리 순서');
      for (const [i, block] of blocks.entries()) {
        const entry = element('li', 'sl-list-entry');
        const choose = button('', () => {
          activeId = block.id;
          onSelect?.(note, block);
          render();
          container.querySelector('.sl-list-button[aria-pressed="true"]')?.focus();
        }, 'sl-list-button');
        const name = element('span', 'sl-list-name', block.title || TYPES[block.type] || '구역');
        choose.append(element('span', 'sl-list-index', String(i + 1)), name);
        choose.setAttribute('aria-pressed', String(block.id === activeId));
        if (block.id === activeId) name.classList.add('sl-current-name');
        entry.append(choose);
        list.append(entry);
      }
      container.append(list);

      const edit = element('section', 'sl-edit');
      edit.setAttribute('aria-label', '선택한 구역 편집');
      const fields = element('div', 'sl-edit-fields');

      titleField = element('input', 'sl-control');
      titleField.type = 'text';
      titleField.maxLength = 130;
      titleField.value = selected.title;
      titleField.addEventListener('input', () => {
        selected.title = titleField.value;
        const name = container.querySelector('.sl-current-name');
        if (name) name.textContent = titleField.value || TYPES[selected.type];
        change(note);
      });

      typeField = element('select', 'sl-control');
      for (const [type, name] of Object.entries(TYPES)) {
        const option = element('option', '', name);
        option.value = type;
        typeField.append(option);
      }
      typeField.value = selected.type;
      typeField.addEventListener('change', () => {
        selected.type = typeField.value;
        change(note);
        render();
        typeField?.focus();
      });
      fields.append(label('구역 제목', titleField), label('종류', typeField));

      const body = element('textarea', 'sl-control');
      body.maxLength = 4000;
      body.rows = 4;
      body.spellcheck = selected.type !== 'math';
      body.value = selected.body;
      const math = element('div', 'sl-math-preview');
      math.setAttribute('aria-label', '수식 미리보기');
      body.addEventListener('input', () => {
        selected.body = body.value;
        if (selected.type === 'math') setMathPreview(math, body.value);
        change(note);
      });
      const actions = element('div', 'sl-actions');
      const copy = button(selected.type === 'math'?'LaTeX 복사':'내용 복사', async () => {
        if (!body.value.trim()) return;
        try {
          await navigator.clipboard.writeText(selected.type==='math' ? window.AstraMarkup.mathSource(body.value) : body.value);
          announce('구역 내용을 복사했어요.');
        } catch {
          body.focus();body.select();
          announce('선택한 구역 내용을 복사해 주세요.');
        }
      });
      const before = button('앞으로', () => moveBlock(note, selected, -1), 'btn compact sl-earlier');
      before.disabled = index === 0;
      const after = button('뒤로', () => moveBlock(note, selected, 1), 'btn compact sl-later');
      after.disabled = index === blocks.length - 1;
      actions.append(before, after, copy, button('구역 삭제', () => removeBlock(note, selected)));
      edit.append(fields, label(selected.type === 'math' ? 'LaTeX 수식' : (selected.type === 'figure' ? '그림 설명' : '내용'), body));
      if (selected.type === 'math') {
        const symbols = element('div', 'sl-actions sl-math-tools');
        symbols.setAttribute('aria-label', '수식 템플릿');
        for (const [name, beforeText, afterText, placeholder] of MATH_TEMPLATES) {
          symbols.append(button(name, () => insertMath(body, beforeText, afterText, placeholder)));
        }
        setMathPreview(math, body.value);
        edit.append(symbols, math);
      }
      edit.append(actions);
      container.append(edit);

      const original = element('section', 'sl-original');
      original.setAttribute('aria-label', '구역의 원본 위치');
      const heading = element('div', 'sl-source-heading');
      const description = element('p', 'sl-source-state');
      const draft = source && mode === 'image' && canDraft?.() && onDraft
        ? button('선택 구역 AI 초안', () => onDraft(note, selected)) : null;
      const pictureTools = element('div', 'sl-actions');
      const cropActions = [];
      const picture = onFigure && (selected.type === 'figure' || selected.figure);
      if (picture) {
        if (selected.figure) {
          pictureTools.append(button(selected.figure.kind === 'image' ? '이미지 보기 · JPG 저장' : '그림 편집 · JPG 저장',
            () => onFigure('edit', note, selected)));
        }
        if (source && mode === 'image') {
          for (const [action, label] of [
            ['lines', '편집 가능한 선으로 정리'],
            ['image', '이미지 그대로 넣기'],
            ['trace', '윤곽을 선으로 바꾸기'],
          ]) {
            const control = button(label, () => onFigure(action, note, selected));
            cropActions.push(control);
            pictureTools.append(control);
          }
        }
        pictureTools.append(button('그래프 좌표 가져오기', () => onFigure('graph', note, selected)));
      }
      const describe = () => {
        description.textContent = sourceDescription(selected, mode);
        const hasCrop = Boolean(validRect(selected.rect));
        if (draft) draft.disabled = !hasCrop;
        for (const control of cropActions) control.disabled = !hasCrop;
      };
      heading.append(element('h3', '', filename || '원본 위치'), description);
      original.append(heading);
      if (source && mode === 'image') addImageTools(original, note, selected, source, describe);
      else if (source && mode === 'pdf') addPdfTools(original, note, selected, source, describe);
      else {
        describe();
        original.append(element('p', 'sl-help', '원본 사진이나 PDF를 업로드하면 구역을 연결할 수 있어요.'));
      }
      if (draft) original.append(draft);
      if (source && mode === 'pdf' && onDocument) {
        original.append(button('이 쪽 전사', () => onDocument(selected.page || 1)));
      }
      container.append(original);
      if (picture) {
        const figure = element('section', 'sl-edit figure-tools');
        figure.setAttribute('aria-label', '그림 도구');
        const preview = figurePreview(selected);
        if (preview) figure.append(preview);
        figure.append(pictureTools);
        container.append(figure);
      }
    }

    function focusBlock(id) {
      const note = getNote();
      const blocks = note?.board?.sourceBlocks;
      const block = Array.isArray(blocks) && blocks.find(entry => entry.id === id);
      if (!block) return false;
      useNote(note);
      activeId = id;
      onSelect?.(note, block);
      render();
      titleField?.focus();
      return true;
    }

    function sourceChanged() {
      if (removed) removed.block = {...removed.block, page: null, rect: null};
      render();
    }

    return {render, focusBlock, sourceChanged};
  }

  window.AstraSourceLinks = Object.freeze({init, detachSourceReferences, rectangleBetween, figurePreview});
})();
