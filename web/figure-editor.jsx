import {createRoot} from 'react-dom/client';
import {Excalidraw, convertToExcalidrawElements, exportToCanvas, MainMenu} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
import {drawingTypes, figureLimit, pointLimit} from './figure-geometry.js';

const supported = element => drawingTypes.has(element.type) && !element.isDeleted;

export function mountEditor(container, {elements, imported, onReady}) {
  const root = createRoot(container);
  root.render(
    <Excalidraw
      excalidrawAPI={onReady}
      initialData={{
        elements: imported ? convertToExcalidrawElements(elements) : elements.filter(supported),
        appState: {viewBackgroundColor: '#ffffff', currentItemRoughness: 0},
        scrollToContent: true,
      }}
      langCode="ko-KR"
      theme="light"
      validateEmbeddable={() => false}
      onLinkOpen={(_element, event) => event.preventDefault()}
      UIOptions={{
        canvasActions: {export: false, loadScene: false, saveToActiveFile: false, toggleTheme: false},
        tools: {image: false},
      }}
    >
      <MainMenu><MainMenu.DefaultItems.ClearCanvas /></MainMenu>
    </Excalidraw>,
  );
  return () => root.unmount();
}

export function drawingElements(api) {
  if (!api) throw new Error('편집기를 여는 중이에요. 잠시 뒤 다시 시도해 주세요.');
  const elements = api.getSceneElements();
  if (!elements.length) throw new Error('먼저 선이나 도형을 그려 주세요.');
  if (elements.some(element => !supported(element))) throw new Error('선, 화살표, 도형, 자유곡선, 글자만 저장할 수 있어요.');
  if (elements.length > figureLimit || elements.some(element => element.points?.length > pointLimit)) {
    throw new Error('그림이 너무 복잡해요. 선을 줄이거나 사진을 구역으로 나눠 보세요.');
  }
  return elements.map(element => {
    const {customData, ...drawing} = element;
    return {...drawing, link: null};
  });
}

export function renderDrawing(elements) {
  // Bound the canvas before allocating it, including when elements are far apart.
  return exportToCanvas({
    elements, appState: {exportBackground: true, viewBackgroundColor: '#ffffff'},
    files: {}, maxWidthOrHeight: 1500, exportPadding: 16,
  });
}
