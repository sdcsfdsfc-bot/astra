import {detectedDrawing, graphDrawing, tracedDrawing, figureLimit} from './figure-geometry.js';

const titles = {
  edit: '그림 편집',
  lines: '편집 가능한 선으로 정리',
  image: '이미지 그대로 넣기',
  trace: '윤곽을 선으로 바꾸기',
  graph: '그래프 좌표 가져오기',
};
const isJpeg = value => typeof value === 'string' && value.length <= 185_000
  && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);

function button(label, onClick, primary = false) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = primary ? 'btn primary' : 'btn';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

function download(value, name, extension) {
  const temporary = value instanceof Blob;
  const url = temporary ? URL.createObjectURL(value) : value;
  const link = document.createElement('a');
  link.download = (name || 'Astra 그림').replace(/[\\/:*?"<>|]/g, '_').slice(0, 110) + '.' + extension;
  link.href = url;
  link.click();
  if (temporary) setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function cropCanvas(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function notePreview(canvas) {
  const result = document.createElement('canvas');
  const ctx = result.getContext('2d');
  for (const size of [1200, 900, 650]) {
    const scale = Math.min(1, size / Math.max(canvas.width, canvas.height));
    result.width = Math.max(1, Math.round(canvas.width * scale));
    result.height = Math.max(1, Math.round(canvas.height * scale));
    ctx.drawImage(canvas, 0, 0, result.width, result.height);
    for (const quality of [.88, .76, .62]) {
      const jpg = result.toDataURL('image/jpeg', quality);
      if (isJpeg(jpg)) return jpg;
    }
  }
  throw new Error('그림을 저장하기 어려워요. 범위를 줄여서 다시 시도해 주세요.');
}

function toJpeg(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('JPG를 만들 수 없어요.')), 'image/jpeg', .94,
  ));
}

let editorPromise;
function loadEditor() {
  if (!editorPromise) {
    window.EXCALIDRAW_ASSET_PATH = '/figure-editor/';
    const styles = document.createElement('link');
    styles.rel = 'stylesheet';
    styles.href = '/figure-editor/figure-editor.css';
    const loaded = new Promise((resolve, reject) => {
      styles.onload = resolve;
      styles.onerror = reject;
    });
    document.head.append(styles);
    editorPromise = Promise.all([loaded, import('/figure-editor/figure-editor.js')])
      .then(([, editor]) => editor).catch(() => {
        styles.remove();
        editorPromise = null;
        throw new Error('그림 편집기를 불러올 수 없어요. Astra를 다시 열어 주세요.');
      });
  }
  return editorPromise;
}

export async function openFigure({dialog, mode, note, block, account, refreshSession, apply, capture}) {
  const title = dialog.querySelector('h2');
  const help = dialog.querySelector('.figure-help');
  const stage = dialog.querySelector('.figure-stage');
  const status = dialog.querySelector('.figure-status');
  const actions = dialog.querySelector('.figure-actions');
  const cancel = dialog.querySelector('.figure-close');
  const attachment = note.attachment;
  const rect = block.rect;
  let api, editor, unmount, original, busy = false, preview;
  let idleMessage = '';
  const settings = new AbortController();
  const {signal} = settings;
  const crop = async () => original ??= await (capture ? capture() : window.AstraSourceDraft.crop(attachment, rect));

  if (dialog.open) return;
  title.textContent = titles[mode];
  help.textContent = '';
  status.textContent = '';
  stage.className = 'figure-stage';
  stage.replaceChildren();
  actions.replaceChildren();
  cancel.onclick = () => dialog.close();
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  }, {signal});
  dialog.addEventListener('close', () => {
    settings.abort();
    unmount?.();
    stage.replaceChildren();
    actions.replaceChildren();
  }, {once: true});
  dialog.showModal();

  async function run(work) {
    if (busy || signal.aborted) return;
    busy = true;
    for (const control of [cancel, ...actions.querySelectorAll('button'), ...stage.querySelectorAll('input[type=file]')]) control.disabled = true;
    dialog.setAttribute('aria-busy', 'true');
    status.textContent = '처리 중…';
    try {
      await work();
      status.textContent = idleMessage;
    } catch (error) {
      status.textContent = error.message || '그림 작업을 완료할 수 없어요.';
    } finally {
      busy = false;
      cancel.disabled = false;
      dialog.removeAttribute('aria-busy');
      for (const control of [...actions.querySelectorAll('button'), ...stage.querySelectorAll('input[type=file]')]) control.disabled = false;
    }
  }

  async function showEditor(elements, imported) {
    if (elements.length > figureLimit) throw new Error('그림이 너무 복잡해요. 원본 범위를 나눠서 가져와 주세요.');
    editor = await loadEditor();
    stage.className = 'figure-stage is-editor';
    stage.replaceChildren();
    actions.replaceChildren();
    idleMessage = elements.length || !imported ? '' : '선이 감지되지 않았어요. 편집기에서 직접 그릴 수 있어요.';
    help.textContent = '선이나 화살표를 선택한 뒤 메뉴에서 꼭짓점 수정을 누르세요. PC에서는 Ctrl 또는 ⌘를 누른 채 두 번 클릭해도 열려요.';
    unmount = editor.mountEditor(stage, {elements, imported, onReady: instance => { api = instance; }});
    actions.append(
      button('JPG 저장', () => run(async () => {
        const canvas = await editor.renderDrawing(editor.drawingElements(api));
        download(await toJpeg(canvas), block.title, 'jpg');
      })),
      button('노트에 넣기', () => run(async () => {
        const elements = editor.drawingElements(api);
        const canvas = await editor.renderDrawing(elements);
        apply({kind: 'drawing', elements, jpg: notePreview(canvas)});
        dialog.close();
      }), true),
    );
  }

  async function extract() {
    const image = await crop();
    const send = () => fetch('/api/figure_extract?' + new URLSearchParams({mode}), {
      method: 'POST', cache: 'no-store', signal,
      headers: {'Content-Type': image.type, 'X-Astra-Figure': 'extract', 'X-Astra-Account': account},
      body: image,
    });
    let response = await send();
    if (response.status === 401) {
      await refreshSession();
      response = await send();
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || !result) throw new Error(result?.error || '그림 변환에 연결할 수 없어요.');
    return mode === 'lines' ? detectedDrawing(result) : tracedDrawing(result);
  }

  if (mode === 'graph') {
    help.textContent = '원본 구역을 WebPlotDigitizer에 열고 2D X–Y 축의 기준점 네 개를 지정하세요. 데이터가 담긴 CSV를 내려받아 여기에 넣으면 선으로 편집할 수 있어요.';
    const launch = document.createElement('a');
    launch.className = 'btn';
    launch.href = 'https://automeris.io/wpd/';
    launch.target = '_blank';
    launch.rel = 'noopener noreferrer';
    launch.textContent = 'WebPlotDigitizer 열기';
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    const label = document.createElement('label');
    label.append('좌표 CSV 가져오기', input);
    input.addEventListener('change', () => run(async () => {
      const [csv] = input.files;
      if (!csv) return;
      input.value = '';
      if (csv.size > 250_000) throw new Error('250 KB 이하의 좌표 파일을 선택해 주세요.');
      await showEditor(graphDrawing(await csv.text()), true);
    }));
    stage.append(label);
    const originalButton = button('원본 구역 받기', () => run(async () => {
      const image = await crop();
      download(image, block.title || '그래프 원본', image.type === 'image/png' ? 'png' : 'jpg');
    }));
    if (!attachment || !rect) originalButton.hidden = true;
    actions.append(originalButton, launch);
    return;
  }

  if (mode === 'image' || (mode === 'edit' && block.figure?.kind === 'image')) {
    help.textContent = '원본 위치에 연결된 구역을 이미지로 저장해요.';
    await run(async () => {
      const editing = mode === 'edit';
      const canvas = editing ? null : await cropCanvas(await crop());
      preview = editing ? block.figure : {kind: 'image', jpg: notePreview(canvas)};
      const image = window.AstraSourceLinks.figurePreview({figure: preview, title: block.title});
      if (!image) throw new Error('저장한 이미지를 열 수 없어요.');
      stage.append(image);
      actions.append(button('JPG 저장', () => run(async () =>
        download(canvas ? await toJpeg(canvas) : preview.jpg, block.title, 'jpg'))));
      if (!editing) actions.append(button('노트에 넣기', () => run(async () => {
        apply(preview);
        dialog.close();
      }), true));
    });
    return;
  }

  await run(async () => {
    if (mode === 'edit') {
      await showEditor(block.figure?.elements ?? [], false);
      return;
    }
    actions.append(button('직접 그리기', () => run(() => showEditor([], false))));
    const elements = await extract();
    await showEditor(elements, true);
  });
}
