import {lineRect, pageSections, readPageXml, textFromPdf} from './document-formats.js';
import {extractPdfLayout, layoutMarkdown, mergeRecognizedLayout} from './pdf-layout.js';
import {createLayoutEditor} from './layout-editor.js';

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
  const takeText = field('extract'), printed = field('printed'), recognize = field('recognize');
  const previous = field('previous'), next = field('next'), confirm = field('apply'), download = field('download');
  const warning = field('uncertain'), warningCount = field('uncertain-count');
  const range = field('range'), firstPage = field('first'), lastPage = field('last'), method = field('method');
  const convertRange = field('convert'), stop = field('stop'), exportAll = field('export-all');
  const layoutStart = field('layout'), layoutToggle = field('layout-toggle'), composition = field('layout-composition');
  const regions = new Map(), drafts = new Map(savedPages), layouts = new Map(savedLayouts);
  const references = new Map(savedLines);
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
    root: composition, original: canvas, canRecognize, signal,
    onChange(blocks) {
      layouts.set(page, blocks);
      editor.value = layoutMarkdown(blocks);
      drafts.set(page, editor.value);
      refresh();
    },
    showSource: rect => revealSource(rect, true),
    readBlock: rect => work(() => readHandwriting(rect)),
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
    takeText.hidden = !pdf || hasLayout;
    takeText.disabled = busy || !pdfPage;
    printed.hidden = recognize.hidden = field('import').hidden = hasLayout;
    recognize.disabled = busy || !canRecognize || !count;
    pick.disabled = busy || !count;
    printed.disabled = busy || !count;
    xml.disabled = busy || !count;
    editor.disabled = busy || !count;
    editor.readOnly = hasLayout;
    confirm.disabled = busy || !count || !isDirty(page);
    download.disabled = busy || !currentText().trim();
    range.hidden = !pdf || count < 2;
    firstPage.max = lastPage.max = String(count || 1);
    for (const control of [firstPage, lastPage, method, convertRange]) control.disabled = busy;
    method.querySelector('[value=vision]').disabled = !canRecognize;
    stop.hidden = !batching;
    exportAll.disabled = busy || ![...drafts.values()].some(text => text.trim());
    const uncertain = currentText().match(/\[판독 확인\]/g)?.length || 0;
    warning.disabled = !uncertain || busy || composing;
    warningCount.textContent = uncertain ? '판독 확인 ' + uncertain + '곳' : '';
    savedStatus.textContent = savedPages.has(page) ? (confirm.disabled ? '저장한 전사' : '수정 중')
      : currentText() ? '검토 중인 초안' : '';
    number.value = String(page);
    number.max = String(count || 1);
    field('count').textContent = count ? '/ ' + count + '쪽' : '';
    layoutStart.disabled = busy || !count;
    layoutStart.textContent = hasLayout ? '배치 전사 다시 만들기' : '배치 자동 전사';
    layoutToggle.hidden = !hasLayout;
    layoutToggle.disabled = busy;
    layoutToggle.textContent = composing ? '글 목록 보기' : '배치 편집';
    renderButton.hidden = composing;
    field('guide').textContent = composing
      ? '원본이나 초안에서 블록을 눌러 내용을 고치세요. 선택한 블록은 끌어 옮길 수 있어요.'
      : canRecognize
        ? '배치 전사는 현재 쪽 이미지를 연결된 AI에 보내요. 인쇄 OCR은 이 브라우저에서 처리해요.'
        : 'PDF의 글과 그림 위치를 찾고, 판독이 필요한 펜 획은 원본 구역으로 보여줘요.';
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
    setMessage('');
  }

  function setText(value) {
    if (value.length > maxPageLength) throw new Error('쪽의 전사 내용이 너무 길어요.');
    editor.value = value;
    drafts.set(page, value);
    if (!preview.hidden) usePreview(true);
  }

  function replaceText(value, label, lines = []) {
    if (currentText().trim() && value !== currentText() && !window.confirm('이 쪽의 현재 편집 내용을 새 초안으로 바꿀까요?')) return;
    setText(value);
    references.set(page, lines);
    usePreview(false);
    setMessage(label);
  }

  function applyRecognition(value, crop, message, lines = []) {
    if (crop && currentText().trim()) {
      const position = editor.selectionEnd;
      const before = currentText().slice(0, position), after = currentText().slice(position);
      setText([before.trimEnd(), value, after.trimStart()].filter(Boolean).join('\n\n'));
      references.set(page, lines);
      usePreview(false);
      setMessage('선택한 구역의 전사를 커서 위치에 추가했어요.');
    } else {
      replaceText(value, message, lines);
    }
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
    if (!canRecognize || signal.aborted) return {blocks: local, recognized: false, providerFailed: false};
    try {
      setMessage('배치와 손글씨·수식을 읽는 중…');
      const {image} = await captureRecognition();
      const {blocks} = await requestRecognition(image, signal, 'layout');
      return {blocks: mergeRecognizedLayout(local, blocks), recognized: true, providerFailed: false};
    } catch {
      return {blocks: local, recognized: false, providerFailed: true};
    }
  }

  function setLayout(blocks) {
    const text = layoutMarkdown(blocks);
    setText(text);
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
  listen(layoutStart, 'click', () => work(async () => {
    if (currentText().trim() && !window.confirm('현재 초안을 새 배치 전사로 바꿀까요?')) return;
    setMessage('원본 쪽의 글과 그림 위치를 찾는 중…');
    const {blocks, recognized, providerFailed} = await readLayout();
    if (signal.aborted) return;
    setLayout(blocks);
    const pending = blocks.filter(block => block.kind === 'ink').length;
    const detail = pending ? ' 판독 대기 ' + pending + '곳은 원본으로 남겼어요.' : '';
    setMessage((recognized ? '배치 전사 초안을 만들었어요.' : providerFailed
      ? '손글씨 모델 응답을 적용하지 못했어요. 원본에서 찾은 배치를 표시했어요.' : '원본에서 찾은 배치를 표시했어요.') + detail);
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
      stopPicking();
      placeRegion();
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
    pick.setAttribute('aria-pressed', 'true');
    setMessage('선택한 구역만 인식해요. 구역을 다시 누르면 전체 쪽을 선택해요.');
  });
  listen(takeText, 'click', () => work(async () => {
    const text = textFromPdf((await pdfPage.getTextContent()).items);
    if (!text) throw new Error('이 쪽에는 PDF 텍스트가 없어요. 손글씨·수식 인식이나 PAGE XML 가져오기를 사용해 주세요.');
    replaceText(text, 'PDF에서 텍스트를 읽었어요. 원본의 수식과 줄 순서를 확인해 주세요.');
  }));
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

  listen(printed, 'click', () => work(async () => {
    const crop = regions.get(page);
    const {body, lines} = await readPrinted(crop);
    if (signal.aborted) return;
    if (!body) throw new Error('읽을 수 있는 인쇄 글자를 찾지 못했어요.');
    applyRecognition(body, crop, '인쇄 글자를 읽었어요. 원본과 대조해 주세요.', lines);
  }));
  listen(recognize, 'click', () => work(async () => {
    const crop = regions.get(page);
    const text = await readHandwriting(crop);
    if (signal.aborted) return;
    applyRecognition(text, crop, '전사 초안을 만들었어요. 원본과 대조해 주세요.');
  }));
  listen(stop, 'click', () => {
    stopRequested = true;
    setMessage('현재 쪽을 마치면 중단해요.');
  });
  listen(convertRange, 'click', () => work(async () => {
    const from = firstPage.valueAsNumber, until = lastPage.valueAsNumber;
    if (!Number.isInteger(from) || !Number.isInteger(until) || from < 1 || until > count || from > until) {
      throw new Error('문서 안에서 시작 쪽과 마지막 쪽을 선택해 주세요.');
    }
    const selected = method.value;
    if (selected === 'vision' && !canRecognize) return;
    if ((selected === 'vision' || selected === 'layout' && canRecognize)
        && !window.confirm('선택한 범위의 쪽 이미지를 AI에 한 장씩 보내 전사할까요?')) return;
    let converted = 0, skipped = 0, recognizedPages = 0;
    const unread = [], layoutFallbacks = [];
    batching = true;
    stopRequested = false;
    refresh();
    try {
      for (let index = from; index <= until && !stopRequested && !signal.aborted; index++) {
        if (drafts.get(index)?.trim()) { skipped++; continue; }
        try {
          await showPage(index);
          if (signal.aborted) break;
          setMessage(index + '쪽을 읽는 중… (마지막 ' + until + '쪽)');
          if (selected === 'layout') {
            const {blocks, recognized, providerFailed} = await readLayout();
            if (!signal.aborted) {
              setLayout(blocks);
              converted++;
              if (recognized) recognizedPages++;
              if (providerFailed) layoutFallbacks.push(index);
            }
            continue;
          }
          const {body, lines} = selected === 'vision' ? {body: await readHandwriting(), lines: []}
            : selected === 'printed' ? await readPrinted() : {body: textFromPdf((await pdfPage.getTextContent()).items), lines: []};
          if (!signal.aborted && body.trim()) {
            setText(body);
            references.set(page, lines);
            converted++;
          } else if (!signal.aborted) unread.push(index);
        } catch {
          if (!signal.aborted) unread.push(index);
        }
      }
    } finally {
      batching = false;
    }
    if (!signal.aborted) {
      setMessage((stopRequested ? '중단했어요. ' : '') + '초안 ' + converted + '쪽'
        + (selected === 'layout' && canRecognize ? ' · 모델 전사 ' + recognizedPages + '쪽' : '')
        + (layoutFallbacks.length ? ' · 원본 배치만 적용 ' + layoutFallbacks.join(', ') + '쪽' : '')
        + (skipped ? ' · 기존 초안 ' + skipped + '쪽 유지' : '')
        + (unread.length ? ' · 판독 결과 없음 ' + unread.join(', ') + '쪽' : '') + '.');
    }
  }));
  listen(xml, 'change', () => work(async () => {
    const [file] = xml.files;
    xml.value = '';
    if (!file) return;
    if (file.size > 1_000_000) throw new Error('1 MB 이하의 PAGE XML 파일을 선택해 주세요.');
    const {body, references: lines} = readPageXml(await file.text());
    replaceText(body, 'eScriptorium에서 전사한 줄을 읽었어요.', lines);
  }));
  listen(confirm, 'click', () => work(async () => {
    const body = currentText().trim();
    if (!body) throw new Error('저장할 글을 입력해 주세요.');
    const lines = (references.get(page) || []).filter(({text}) => text.length <= 1000 && body.includes(text)).slice(0, 240);
    await apply(page, pageSections(body), lines, layouts.get(page));
    if (signal.aborted) return;
    drafts.set(page, body);
    savedPages.set(page, body);
    if (layouts.has(page)) savedLayouts.set(page, layouts.get(page));
    editor.value = body;
    setMessage(page + '쪽 전사를 노트에 저장했어요.');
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
    method.value = 'layout';
    range.open = false;
    if (!signal.aborted) await showPage(Math.min(count, initialPage || 1));
  } catch (error) {
    if (!signal.aborted) setMessage(error?.name === 'PasswordException'
      ? '암호를 해제한 PDF를 업로드해 주세요.' : '원본을 미리 볼 수 없어요. 파일을 다시 열어 주세요.');
  } finally {
    busy = false;
    if (!signal.aborted) refresh();
  }
}
