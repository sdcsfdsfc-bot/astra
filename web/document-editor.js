import {lineRect, pageSections, readPageXml, textFromPdf} from './document-formats.js';
import {extractPdfLayout, layoutMarkdown, mergeRecognizedLayout} from './pdf-layout.js';
import {createLayoutEditor} from './layout-editor.js';
import {layoutLimit} from './layout-model.js';

const pdfType = 'application/pdf';
const fullPage = {x: 0, y: 0, w: 1, h: 1};
const maxPageLength = 100_000;

async function encodeCanvas(canvas) {
  for (const quality of [.93, .82, .69]) {
    const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (image && image.size <= 2_000_000) return image;
  }
  throw new Error('전사할 쪽의 이미지가 커요. 범위를 좁혀 다시 시도해 주세요.');
}

async function imageFromSource(source, region) {
  const width = source.naturalWidth || source.width, height = source.naturalHeight || source.height;
  const area = window.AstraSourceDraft.cropBounds(width, height, region);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1900 / Math.max(area.width, area.height));
  canvas.width = Math.max(1, Math.round(area.width * scale));
  canvas.height = Math.max(1, Math.round(area.height * scale));
  const context = canvas.getContext('2d', {alpha: false});
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, area.x, area.y, area.width, area.height, 0, 0, canvas.width, canvas.height);
  return {image: await encodeCanvas(canvas), width: canvas.width, height: canvas.height};
}

async function imageFromPdf(page, region) {
  const base = page.getViewport({scale: 1});
  const scale = Math.min(6, 1900 / Math.max(base.width * region.w, base.height * region.h));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width * region.w));
  canvas.height = Math.max(1, Math.round(viewport.height * region.h));
  await page.render({
    canvas, canvasContext: canvas.getContext('2d', {alpha: false}), viewport,
    transform: [1, 0, 0, 1, -viewport.width * region.x, -viewport.height * region.y],
  }).promise;
  return {image: await encodeCanvas(canvas), width: canvas.width, height: canvas.height};
}

function saveMarkdown(title, label, body) {
  const url = URL.createObjectURL(new Blob([body + '\n'], {type: 'text/markdown;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = (title || 'Astra').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) + '-' + label + '.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function openDocument({dialog, attachment, title, initialPage, savedPages, savedLines, savedLayouts, canRecognize, requestRecognition, editDrawing, apply}) {
  if (dialog.open) return;
  const field = id => dialog.querySelector('[data-doc="' + id + '"]');
  const headings = field('title'), canvas = field('canvas'), overlay = field('overlay'), pick = field('pick');
  const highlight = field('line-overlay');
  const number = field('page'), editor = field('editor'), preview = field('preview-output');
  const status = field('status'), savedStatus = field('saved');
  const close = field('close'), xml = field('xml'), renderButton = field('preview');
  const transcribe = field('transcribe'), modelState = field('model-state'), target = field('target');
  const previous = field('previous'), next = field('next'), confirm = field('apply'), download = field('download');
  const warning = field('uncertain'), warningCount = field('uncertain-count');
  const range = field('range'), firstPage = field('first'), lastPage = field('last'), method = field('method');
  const stop = field('stop'), exportAll = field('export-all');
  const layoutToggle = field('layout-toggle'), composition = field('layout-composition');
  const regions = new Map(), drafts = new Map(savedPages), layouts = new Map(savedLayouts);
  const references = new Map(savedLines), outcomes = new Map();
  const scope = new AbortController();
  const {signal} = scope;
  const pdf = attachment.type === pdfType;
  let loadingTask, document, pdfPage, photoUrl, first, picking, imageSource, renderTask, ocr;
  let count = 0, page = 1, busy = true;
  let batching = false, stopRequested = false, composing = false;

  const listen = (node, event, fn) => node.addEventListener(event, fn, {signal});
  const setMessage = message => { status.textContent = message; };
  const isDirty = number => (drafts.get(number) || '') !== (savedPages.get(number) || '')
    || layouts.get(number) !== savedLayouts.get(number);
  const layoutEditor = createLayoutEditor({
    root: composition, original: canvas, signal,
    onChange(blocks) {
      layouts.set(page, blocks);
      editor.value = layoutMarkdown(blocks);
      drafts.set(page, editor.value);
      refresh();
    },
    onSelection: () => refresh(),
    showSource: rect => revealSource(rect, true),
    readBlock: rect => readHandwriting(rect),
    editDrawing: editDrawing && ((block, update) => editDrawing(block, async () => (await captureRecognition(block.source)).image, update)),
  });

  const usePreview = enabled => {
    renderButton.setAttribute('aria-pressed', String(enabled));
    editor.hidden = composing || enabled;
    preview.hidden = composing || !enabled;
    if (enabled && !composing) window.AstraMarkup.render(preview, editor.value);
  };
  const currentText = () => drafts.get(page) || '';
  const refresh = () => {
    previous.disabled = busy || page <= 1;
    next.disabled = busy || page >= count;
    number.disabled = busy || count <= 1;
    const hasLayout = layouts.has(page);
    const crop = target.value === 'crop', block = target.value === 'block';
    const selectableBlock = composing && canRecognize && layoutEditor.hasReadableSelection();
    target.querySelector('[value=all]').disabled = target.querySelector('[value=range]').disabled = !pdf || count < 2;
    target.querySelector('[value=block]').disabled = !selectableBlock;
    method.querySelector('[value=layout]').disabled = crop;
    method.querySelector('[value=text]').disabled = crop || !pdf;
    method.querySelector('[value=vision]').disabled = !canRecognize;
    if (method.selectedOptions[0]?.disabled) method.value = crop ? (canRecognize ? 'vision' : 'printed') : 'layout';
    transcribe.disabled = busy || !count || (crop && !regions.has(page)) || (block && !selectableBlock);
    transcribe.textContent = batching ? '전사 중…' : '전사하기';
    const selection = [target.value !== 'page' && target.selectedOptions[0]?.textContent,
      !block && method.value !== 'layout' && method.selectedOptions[0]?.textContent].filter(Boolean);
    field('action-scope').hidden = !selection.length;
    field('action-scope').textContent = selection.join(' · ');
    pick.hidden = !crop;
    pick.disabled = busy || !count || !crop;
    method.closest('label').hidden = block;
    xml.disabled = busy || !count;
    editor.disabled = busy || !count;
    editor.readOnly = hasLayout;
    confirm.disabled = busy || !count || !isDirty(page);
    download.disabled = busy || !currentText().trim();
    range.hidden = target.value !== 'range';
    firstPage.max = lastPage.max = String(count || 1);
    for (const control of [firstPage, lastPage, method, target]) control.disabled = busy || !count;
    stop.hidden = !batching;
    const hasDrafts = [...drafts.values()].some(text => text.trim());
    field('export').hidden = !hasDrafts;
    exportAll.disabled = busy || !hasDrafts;
    const uncertain = currentText().match(/\[판독 확인\]/g)?.length || 0;
    warning.disabled = !uncertain || busy || composing;
    field('review').hidden = !uncertain || composing;
    warningCount.textContent = uncertain ? '판독 확인 ' + uncertain + '곳' : '';
    savedStatus.textContent = savedPages.has(page) ? (confirm.disabled ? '저장한 전사' : '수정 중')
      : currentText() ? '검토 중인 초안' : '';
    number.value = String(page);
    number.max = String(count || 1);
    field('count').textContent = count ? '/ ' + count + '쪽' : '';
    layoutToggle.hidden = !hasLayout;
    layoutToggle.disabled = busy;
    layoutToggle.textContent = composing ? '글 목록 보기' : '배치 편집';
    renderButton.hidden = composing || !currentText().trim();
    const outcome = outcomes.get(page);
    modelState.dataset.state = outcome?.state || (canRecognize ? 'ready' : 'local');
    modelState.textContent = outcome?.label || (canRecognize ? 'AI 전사 대기' : '손글씨 AI 미설정');
  };

  function positionOverlay(control, rect) {
    control.hidden = !rect;
    if (!rect) return;
    Object.assign(control.style, {
      left: rect.x * 100 + '%', top: rect.y * 100 + '%',
      width: rect.w * 100 + '%', height: rect.h * 100 + '%',
    });
  }

  function placeRegion() {
    const region = regions.get(page);
    positionOverlay(overlay, region);
    pick.setAttribute('aria-pressed', String(Boolean(region)));
    pick.textContent = region ? '쪽 전체로' : '구역 선택';
    layoutEditor.selection(region ?? null);
  }

  function matchingLines() {
    let start = 0;
    const text = currentText();
    return (references.get(page) || []).flatMap(({text: line, rect}) => {
      const at = text.indexOf(line, start);
      if (at < 0) return [];
      start = at + line.length;
      return [{start: at, end: start, rect}];
    });
  }

  function revealSource(rect, scroll) {
    positionOverlay(highlight, rect);
    if (rect && scroll) {
      const paper = canvas.closest('.doc-paper');
      const visible = paper.getBoundingClientRect();
      const marker = highlight.getBoundingClientRect();
      if (marker.top < visible.top || marker.bottom > visible.bottom) paper.scrollTop += marker.top - visible.top - 24;
    }
  }

  function highlightSelection() {
    if (picking) return;
    const line = matchingLines().find(({start, end}) => start <= editor.selectionStart && editor.selectionStart < end);
    revealSource(line?.rect, true);
  }

  function stopPicking() {
    picking = false;
    first = null;
    canvas.classList.remove('is-picking');
    pick.setAttribute('aria-pressed', 'false');
  }

  async function work(operation) {
    if (busy || signal.aborted) return;
    busy = true;
    layoutEditor.busy(true);
    refresh();
    dialog.setAttribute('aria-busy', 'true');
    try {
      return await operation();
    } catch (error) {
      if (!signal.aborted) setMessage(error.message || '작업을 마치지 못했어요. 다시 시도해 주세요.');
    } finally {
      busy = false;
      if (!signal.aborted) {
        dialog.removeAttribute('aria-busy');
        layoutEditor.busy(false);
        refresh();
      }
    }
  }

  function showLayout(enabled) {
    composing = enabled;
    composition.hidden = !enabled;
    layoutEditor.show(enabled ? layouts.get(page) : []);
    usePreview(false);
    refresh();
  }

  async function showPage(target) {
    if (!Number.isInteger(target) || target < 1 || target > count) return;
    stopPicking();
    const context = canvas.getContext('2d', {alpha: false});
    if (pdf) {
      const upcoming = await document.getPage(target);
      const viewport = upcoming.getViewport({scale: 1});
      const sized = upcoming.getViewport({scale: Math.min(3, 1900 / Math.max(viewport.width, viewport.height))});
      canvas.width = Math.ceil(sized.width);
      canvas.height = Math.ceil(sized.height);
      renderTask = upcoming.render({canvas, canvasContext: context, viewport: sized});
      await renderTask.promise;
      if (pdfPage !== upcoming) pdfPage?.cleanup();
      pdfPage = upcoming;
    } else {
      const scale = Math.min(1, 1900 / Math.max(imageSource.naturalWidth, imageSource.naturalHeight));
      canvas.width = Math.max(1, Math.round(scale * imageSource.naturalWidth));
      canvas.height = Math.max(1, Math.round(scale * imageSource.naturalHeight));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(imageSource, 0, 0, canvas.width, canvas.height);
    }
    page = target;
    editor.value = currentText();
    positionOverlay(highlight, null);
    placeRegion();
    showLayout(layouts.has(page));
    refresh();
    setMessage(outcomes.get(page)?.message || '');
  }

  function setText(value) {
    if (value.length > maxPageLength) throw new Error('쪽의 전사 내용이 너무 길어요.');
    editor.value = value;
    drafts.set(page, value);
    if (!preview.hidden) usePreview(true);
  }

  function setPlainText(value, lines = []) {
    setText(value);
    layouts.delete(page);
    references.set(page, lines);
    showLayout(false);
  }

  function replaceText(value, label, lines = []) {
    if (currentText().trim() && value !== currentText() && !window.confirm('이 쪽의 현재 편집 내용을 새 초안으로 바꿀까요?')) return;
    setPlainText(value, lines);
    outcomes.delete(page);
    setMessage(label);
  }

  function captureRecognition(crop = fullPage) {
    return pdfPage ? imageFromPdf(pdfPage, crop) : imageFromSource(imageSource, crop);
  }

  function mayClose() {
    return ![...drafts.keys()].some(isDirty)
      || window.confirm('아직 저장하지 않은 쪽이 있어요. 전사 화면을 닫을까요?');
  }

  async function readLayout() {
    const viewport = pdfPage ? pdfPage.getViewport({scale: 1}) : canvas;
    const scale = Math.min(1.1, 610 / viewport.width);
    const raster = window.document.createElement('canvas');
    raster.width = Math.ceil(viewport.width * scale);
    raster.height = Math.ceil(viewport.height * scale);
    const context = raster.getContext('2d', {alpha: false, willReadFrequently: true});
    let items = [], annotations = [];
    if (pdfPage) {
      const [text, annotationsOnPage] = await Promise.all([
        pdfPage.getTextContent(), pdfPage.getAnnotations(),
        pdfPage.render({canvas: raster, canvasContext: context, viewport: pdfPage.getViewport({scale}), annotationMode: 0}).promise,
      ]);
      items = text.items;
      annotations = annotationsOnPage;
    } else {
      context.drawImage(canvas, 0, 0, raster.width, raster.height);
    }
    const local = extractPdfLayout(viewport, items, annotations, context.getImageData(0, 0, raster.width, raster.height));
    raster.width = raster.height = 1;
    if (!canRecognize || signal.aborted) return {blocks: local, recognized: false};
    try {
      setMessage('배치와 손글씨·수식을 읽는 중…');
      const {image} = await captureRecognition();
      const response = await requestRecognition(image, signal, 'layout');
      const blocks = mergeRecognizedLayout(local, response.blocks);
      const original = new Set(local);
      const recognized = blocks.some(block => !original.has(block) && ['text', 'math'].includes(block.kind));
      return recognized ? {blocks, recognized, model: response.model}
        : {blocks: local, recognized, issue: 'AI가 편집할 글이나 수식을 반환하지 못했어요.'};
    } catch (error) {
      return {blocks: local, recognized: false, issue: error.message};
    }
  }

  function setLayout(blocks) {
    const text = layoutMarkdown(blocks);
    setText(text);
    references.delete(page);
    layouts.set(page, blocks);
    showLayout(true);
  }

  headings.textContent = attachment.name || title;
  editor.value = '';
  preview.replaceChildren();
  usePreview(false);
  setMessage('원본을 여는 중…');
  overlay.hidden = true;
  highlight.hidden = true;
  composition.hidden = true;
  method.value = 'layout';
  target.value = 'page';
  field('options').open = field('export').open = false;
  dialog.removeAttribute('aria-busy');
  dialog.showModal();
  refresh();
  listen(close, 'click', () => { if (mayClose()) dialog.close(); });
  listen(dialog, 'cancel', event => { if (!mayClose()) event.preventDefault(); });
  listen(dialog, 'close', () => {
    scope.abort();
    renderTask?.cancel();
    void loadingTask?.destroy().catch(() => {});
    if (photoUrl) URL.revokeObjectURL(photoUrl);
    void ocr?.terminate();
    canvas.width = canvas.height = 1;
  });
  listen(previous, 'click', () => work(() => showPage(page - 1)));
  listen(next, 'click', () => work(() => showPage(page + 1)));
  listen(number, 'change', () => work(() => showPage(number.valueAsNumber)));
  listen(number, 'keydown', event => { if (event.key === 'Enter') number.blur(); });
  listen(editor, 'input', () => {
    drafts.set(page, editor.value);
    highlightSelection();
    refresh();
  });
  listen(editor, 'click', highlightSelection);
  listen(editor, 'keyup', highlightSelection);
  listen(renderButton, 'click', () => usePreview(preview.hidden));
  listen(layoutToggle, 'click', () => showLayout(!composing));
  listen(target, 'change', () => {
    if (target.value !== 'crop') stopPicking();
    refresh();
  });
  listen(method, 'change', refresh);
  listen(transcribe, 'click', () => work(async () => {
    field('options').open = false;
    const selected = target.value;
    if (selected === 'all' || selected === 'range') {
      await transcribeRange(selected === 'all' ? 1 : firstPage.valueAsNumber,
        selected === 'all' ? count : lastPage.valueAsNumber);
      return;
    }
    if (selected === 'block') {
      try {
        if (await layoutEditor.recognizeSelected()) showOutcome('model', 'AI 전사 적용', '선택한 블록을 전사했어요.');
      } catch (error) {
        if (!signal.aborted) showOutcome('error', 'AI 전사 실패', error.message);
      }
      return;
    }
    const crop = selected === 'crop' ? regions.get(page) : undefined;
    if (!crop && (currentText().trim() || layouts.has(page))
        && !window.confirm('이 쪽의 기존 초안을 새 전사 결과로 바꿀까요?')) return;
    await transcribePage(method.value, crop);
  }));
  listen(warning, 'click', () => {
    usePreview(false);
    const marker = '[판독 확인]';
    const from = editor.value.indexOf(marker, editor.selectionEnd);
    const at = from >= 0 ? from : editor.value.indexOf(marker);
    if (at >= 0) {
      editor.focus();
      editor.setSelectionRange(at, at + marker.length);
    }
  });
  listen(download, 'click', () => saveMarkdown(title, page + '쪽', currentText()));
  listen(exportAll, 'click', () => {
    const pages = [...drafts].filter(([, text]) => text.trim()).sort(([a], [b]) => a - b);
    saveMarkdown(title, '문서 전사', pages.map(([index, body]) => '## ' + index + '쪽\n\n' + body.trim()).join('\n\n'));
  });
  listen(pick, 'click', () => {
    if (regions.delete(page) || picking) {
      target.value = 'page';
      method.value = 'layout';
      stopPicking();
      placeRegion();
      refresh();
      setMessage('이 쪽 전체를 인식해요.');
      return;
    }
    picking = true;
    positionOverlay(highlight, null);
    canvas.classList.add('is-picking');
    pick.setAttribute('aria-pressed', 'true');
    setMessage('원본에서 구역의 첫 모서리와 맞은편 모서리를 누르세요.');
  });
  listen(canvas, 'click', event => {
    if (busy) return;
    const rect = canvas.getBoundingClientRect();
    const point = {x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height};
    if (!picking) {
      if (composing) {
        layoutEditor.pick(point);
        return;
      }
      const hit = matchingLines().find(({rect}) => point.x >= rect.x && point.x <= rect.x + rect.w
        && point.y >= rect.y && point.y <= rect.y + rect.h);
      if (hit) {
        usePreview(false);
        editor.focus();
        editor.setSelectionRange(hit.start, hit.end);
        positionOverlay(highlight, hit.rect);
        setMessage('');
      }
      return;
    }
    if (!first) {
      first = point;
      setMessage('맞은편 모서리를 누르세요.');
      return;
    }
    const region = window.AstraSourceLinks.rectangleBetween(first, point);
    if (!region) {
      first = null;
      setMessage('범위가 작아요. 두 모서리를 다시 지정해 주세요.');
      return;
    }
    regions.set(page, region);
    stopPicking();
    placeRegion();
    refresh();
    setMessage('선택한 구역만 인식해요. 구역을 다시 누르면 전체 쪽을 선택해요.');
  });
  async function readPrinted(crop) {
    setMessage('인쇄 글자 인식을 불러오는 중…');
    if (!ocr) {
      const tesseract = await import('/ocr/tesseract.esm.min.js');
      const create = tesseract.createWorker || tesseract.default.createWorker;
      ocr = await create(['kor', 'eng'], 1, {
        workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr/lang',
        workerBlobURL: false,
        errorHandler: error => setMessage(String(error)),
        logger: state => {
          if (!signal.aborted && state.status === 'recognizing text') {
            setMessage('인쇄 글자를 읽는 중… ' + Math.round(state.progress * 100) + '%');
          }
        },
      });
    }
    if (signal.aborted) { void ocr.terminate(); return {body: '', lines: []}; }
    const {image, width, height} = await captureRecognition(crop);
    const {data} = await ocr.recognize(image, {}, {blocks: true});
    const lines = (data.blocks || []).flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)).flatMap(line => {
      const {x0, y0, x1, y1} = line.bbox;
      const rect = lineRect(x0, y0, x1, y1, width, height, crop);
      return rect && line.text.trim() ? [{text: line.text.trim(), rect}] : [];
    });
    return {body: data.text.trim(), lines};
  }

  async function readHandwriting(crop) {
    setMessage('원본의 글자와 수식을 읽는 중…');
    const {image} = await captureRecognition(crop);
    const {body} = await requestRecognition(image, signal);
    return body.replace(/^\x60{3}(?:markdown|md)?[ \t]*\r?\n/i, '').replace(/\r?\n\x60{3}\s*$/, '');
  }

  function showOutcome(state, label, message) {
    outcomes.set(page, {state, label, message});
    setMessage(message);
    refresh();
  }

  async function savePageDraft() {
    const body = currentText().trim();
    if (!body) throw new Error('저장할 글을 입력해 주세요.');
    const lines = (references.get(page) || []).filter(({text}) => text.length <= 1000 && body.includes(text)).slice(0, 240);
    const layout = layouts.get(page);
    await apply(page, pageSections(body), lines, layout);
    if (signal.aborted) return;
    drafts.set(page, body);
    savedPages.set(page, body);
    if (layout) savedLayouts.set(page, layout);
    else savedLayouts.delete(page);
    editor.value = body;
  }

  async function transcribePage(mode, crop) {
    if (mode === 'layout') {
      setMessage('원본에서 글과 그림의 위치를 찾는 중…');
      const {blocks, recognized, issue, model} = await readLayout();
      if (signal.aborted) return;
      const keepDraft = Boolean(issue && (currentText().trim() || layouts.has(page)));
      if (!keepDraft) setLayout(blocks);
      const pending = blocks.filter(block => block.kind === 'ink').length;
      const detail = pending ? ' 판독 대기 ' + pending + '곳은 원본으로 남겼어요.' : '';
      if (recognized && model === 'PaddleOCR-VL-1.8') {
        setMessage('PaddleOCR 전사를 노트에 저장하는 중…');
        try {
          await savePageDraft();
          if (signal.aborted) return;
          showOutcome('model', 'PaddleOCR 전사 적용', page + '쪽 PaddleOCR 전사를 노트에 자동 저장했어요.' + detail);
          return {recognized, saved: true};
        } catch (error) {
          if (signal.aborted) return;
          showOutcome('save-error', '전사 완료 · 저장 실패', error.message + ' 전사 초안은 이 화면에 있어요.');
          return {recognized, saveFailed: true};
        }
      } else if (recognized) showOutcome('model', 'AI 전사 적용', 'AI가 글·수식 초안을 만들었어요.' + detail);
      else if (issue) showOutcome('error', 'AI 전사 실패', issue + (keepDraft
        ? ' 기존 초안을 유지했어요.' : ' 원본 배치만 표시했어요.' + detail));
      else showOutcome('local', '원본 배치만', '원본 배치를 표시했어요. 손글씨·수식 자동 전사에는 AI 연결이 필요해요.');
      return {recognized};
    }

    const layout = crop ? layouts.get(page) : undefined;
    if (layout?.length >= layoutLimit) throw new Error('이 쪽에 구역을 더 추가할 수 없어요.');
    let body, lines = [];
    if (mode === 'vision') {
      try {
        body = await readHandwriting(crop);
      } catch (error) {
        if (!signal.aborted) showOutcome('error', 'AI 전사 실패', error.message);
        return;
      }
    } else if (mode === 'printed') {
      ({body, lines} = await readPrinted(crop));
    } else {
      body = textFromPdf((await pdfPage.getTextContent()).items);
    }
    if (signal.aborted) return;
    if (!body.trim()) throw new Error(mode === 'text' ? '이 쪽에는 PDF 텍스트가 없어요.' : '읽을 수 있는 글자를 찾지 못했어요.');
    if (layout) {
      const isMath = /^\s*\$\$[\s\S]*\$\$\s*$/.test(body);
      const content = isMath ? window.AstraMarkup.mathSource(body) : body;
      setLayout([...layout, {id: crypto.randomUUID(), kind: isMath ? 'math' : 'text',
        body: content.slice(0, 4000), rect: {...crop}, source: {...crop}}]);
    } else if (crop && currentText().trim()) {
      const position = editor.selectionEnd;
      const segments = [currentText().slice(0, position).trimEnd(), body, currentText().slice(position).trimStart()];
      setPlainText(segments.filter(Boolean).join('\n\n'), lines);
    } else setPlainText(body, lines);
    if (mode === 'vision') showOutcome('model', 'AI 전사 적용', 'AI가 글·수식 초안을 만들었어요.');
    else showOutcome('local', mode === 'text' ? 'PDF 텍스트' : '인쇄 글자 OCR', mode === 'text'
      ? 'PDF에서 텍스트를 읽었어요.' : '인쇄 글자를 읽었어요. 원본과 대조해 주세요.');
  }

  listen(stop, 'click', () => {
    stopRequested = true;
    setMessage('현재 쪽을 마치면 중단해요.');
  });

  async function transcribeRange(from, until) {
    if (!Number.isInteger(from) || !Number.isInteger(until) || from < 1 || until > count || from > until) {
      throw new Error('문서 안에서 시작 쪽과 마지막 쪽을 선택해 주세요.');
    }
    const mode = method.value;
    const usesModel = canRecognize && ['layout', 'vision'].includes(mode);
    let converted = 0, skipped = 0, recognized = 0, saved = 0;
    const unread = [], localPages = [];
    let providerIssue;
    batching = true;
    stopRequested = false;
    refresh();
    try {
      for (let index = from; index <= until && !stopRequested && !signal.aborted; index++) {
        if (drafts.get(index)?.trim() || layouts.has(index)) { skipped++; continue; }
        try {
          await showPage(index);
          if (signal.aborted) break;
          setMessage(index + '쪽을 읽는 중… (마지막 ' + until + '쪽)');
          const result = await transcribePage(mode);
          if (signal.aborted) break;
          const outcome = outcomes.get(index);
          if (outcome?.state === 'model' || result?.recognized) recognized++;
          if (result?.saved) saved++;
          if (outcome?.state === 'error' || outcome?.state === 'save-error') providerIssue ??= outcome.message;
          if (currentText().trim() || layouts.has(index)) {
            converted++;
            if (mode === 'layout' && !result?.recognized) localPages.push(index);
          } else unread.push(index);
          if (result?.saveFailed) break;
        } catch {
          if (!signal.aborted) unread.push(index);
        }
      }
    } finally {
      batching = false;
    }
    if (!signal.aborted) {
      setMessage((stopRequested ? '중단했어요. ' : '') + '전사 결과 ' + converted + '쪽'
        + (usesModel ? ' · AI 전사 ' + recognized + '쪽' : '')
        + (saved ? ' · 자동 저장 ' + saved + '쪽' : '')
        + (localPages.length ? ' · 원본 배치만 ' + localPages.join(', ') + '쪽' : '')
        + (skipped ? ' · 기존 초안 ' + skipped + '쪽 유지' : '')
        + (unread.length ? ' · 판독 결과 없음 ' + unread.join(', ') + '쪽' : '') + '.'
        + (providerIssue ? ' ' + providerIssue : ''));
    }
  }
  listen(xml, 'change', () => work(async () => {
    const [file] = xml.files;
    xml.value = '';
    if (!file) return;
    if (file.size > 1_000_000) throw new Error('1 MB 이하의 PAGE XML 파일을 선택해 주세요.');
    const {body, references: lines} = readPageXml(await file.text());
    replaceText(body, 'eScriptorium에서 전사한 줄을 읽었어요.', lines);
  }));
  listen(confirm, 'click', () => work(async () => {
    await savePageDraft();
    if (!signal.aborted) {
      if (outcomes.get(page)?.state === 'save-error') {
        showOutcome('model', 'PaddleOCR 전사 적용', page + '쪽 전사를 노트에 저장했어요.');
      } else setMessage(page + '쪽 전사를 노트에 저장했어요.');
    }
  }));

  try {
    const original = await window.AstraSourceDraft.fetchOriginal(attachment, new Set([attachment.type]));
    if (signal.aborted) return;
    if (pdf) {
      const pdfjs = await import('/pdf/pdf.mjs');
      if (signal.aborted) return;
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf/pdf.worker.mjs';
      loadingTask = pdfjs.getDocument({
        data: new Uint8Array(await original.arrayBuffer()), isEvalSupported: false, enableXfa: false, useWasm: false, verbosity: 0,
        canvasMaxAreaInBytes: 64_000_000, cMapUrl: '/pdf/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf/standard_fonts/',
      });
      document = await loadingTask.promise;
      count = document.numPages;
    } else {
      photoUrl = URL.createObjectURL(original);
      imageSource = new Image();
      imageSource.src = photoUrl;
      await imageSource.decode();
      count = 1;
    }
    firstPage.value = '1';
    lastPage.value = String(count);
    if (!signal.aborted) await showPage(Math.min(count, initialPage || 1));
  } catch (error) {
    if (!signal.aborted) setMessage(error?.name === 'PasswordException'
      ? '암호를 해제한 PDF를 업로드해 주세요.' : '원본을 미리 볼 수 없어요. 파일을 다시 열어 주세요.');
  } finally {
    busy = false;
    if (!signal.aborted) refresh();
  }
}
