import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { DecorationSet, EditorView, type NodeView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { expectInstance, expectPresent } from '../../../test/narrowing.js';
import { createDocumentSchema } from '../../model/index.js';
import { canvasPageView } from './canvas-page-view.js';

// jsdom has no HTML-in-Canvas API: these tests give its canvas the API's shape (the `content`
// attribute reflected, `requestPaint`, `updateElementGeometry` and a context that draws elements),
// and fire the `paint` event the browser would.

const schema = createDocumentSchema();
const pageNode = (): ProseMirrorNode => {
  const page = schema.nodes['page']?.createAndFill();
  if (!page) throw new Error('No page node.');
  return page;
};

interface FakeApi {
  readonly drawn: [Element, number, number, number, number][];
  readonly geometry: Element[];
}

const originalContext = HTMLCanvasElement.prototype.getContext;

// Gives every canvas a member of the API, as a browser with it does.
const giveCanvas = (name: string, value: PropertyDescriptor) =>
  Object.defineProperty(HTMLCanvasElement.prototype, name, { configurable: true, ...value });

// A context that draws elements, as the API's does, through `drawElementImage`.
const drawingContext = (drawElementImage: (...args: DrawnElement) => void) => ({
  value: () => ({ reset() {}, drawElementImage }),
});

type DrawnElement = [Element, number, number, number, number];

function installApi(): FakeApi {
  const api: FakeApi = { drawn: [], geometry: [] };
  giveCanvas('content', {
    get(this: HTMLCanvasElement) {
      return this.getAttribute('content') ?? 'fallback';
    },
  });
  giveCanvas('requestPaint', { value: () => undefined });
  giveCanvas('updateElementGeometry', { value: (element: Element) => api.geometry.push(element) });
  giveCanvas(
    'getContext',
    drawingContext((...args) => api.drawn.push(args)),
  );
  return api;
}

afterEach(() => {
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'content');
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'requestPaint');
  Reflect.deleteProperty(HTMLCanvasElement.prototype, 'updateElementGeometry');
  giveCanvas('getContext', { value: originalContext, writable: true, enumerable: true });
});

function mountPage(node = pageNode()): NodeView {
  const place = document.createElement('div');
  document.body.append(place);
  const view = new EditorView(place, { state: EditorState.create({ schema }) });
  const shown = canvasPageView(node, view, () => 0, [], DecorationSet.empty);
  view.dom.append(shown.dom);
  return shown;
}

// Gives the canvas a box of `width` by `height` CSS pixels and fires the browser's paint.
function paint(canvas: HTMLCanvasElement, width: number, height: number) {
  canvas.getBoundingClientRect = () => new DOMRect(10, 20, width, height);
  canvas.dispatchEvent(new Event('paint'));
}

// The record of a change to the DOM, as the view's observer takes it.
function recorded(target: Node, change: () => void): MutationRecord {
  const observer = new MutationObserver(() => undefined);
  observer.observe(target, { attributes: true, childList: true, characterData: true });
  change();
  const [record] = observer.takeRecords();
  observer.disconnect();
  return expectPresent(record);
}

describe('canvasPageView', () => {
  it('DOCE-EDITOR-1.9 keeps the page in the DOM where the browser has no HTML-in-Canvas API', () => {
    const shown = mountPage();
    expect(shown.dom).toHaveClass('pm-page');
    expect(shown.dom).toHaveAttribute('data-canvas-fallback', 'unsupported');
    expect(shown.contentDOM).toBe(shown.dom);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('DOCE-EDITOR-1.9 holds the page in a canvas and paints it at the canvas’s pixel size', () => {
    const api = installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    expect(shown.dom).toHaveClass('de-document-editor__canvas-page');
    expect(canvas).toHaveClass('de-document-editor__canvas');
    expect(canvas).toHaveAttribute('content', 'drawable');
    const page = canvas.firstElementChild;
    expect(page).toHaveClass('pm-page');
    expect(shown.contentDOM).toBe(page);
    expect(page).toHaveAttribute('drawable', '');
    paint(canvas, 794, 1123);
    expect([canvas.width, canvas.height]).toEqual([794, 1123]);
    expect(api.drawn).toEqual([[page, 0, 0, 794, 1123]]);
    expect(api.geometry).toEqual([page]);
  });

  it('DOCE-EDITOR-1.9 rounds the bitmap to the pixels the canvas’s edges snap to', () => {
    const api = installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    // From 10.4 to 803.9 CSS pixels: 10 to 804 on the pixel grid, 794 pixels wide.
    canvas.getBoundingClientRect = () => new DOMRect(10.4, 20, 793.5, 100.2);
    canvas.dispatchEvent(new Event('paint'));
    expect([canvas.width, canvas.height]).toEqual([794, 100]);
    expect(api.drawn[0]?.slice(3)).toEqual([794, 100]);
  });

  it('DOCE-EDITOR-1.9 puts the page back in the DOM when it holds media the canvas leaves out', () => {
    const api = installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    const image = document.createElement('img');
    image.src = 'https://media.example/picture.png';
    canvas.querySelector('.pm-page')?.append(image);
    paint(canvas, 794, 1123);
    expect(api.drawn).toEqual([]);
    expect(shown.dom.querySelector('canvas')).toBeNull();
    expect(shown.dom.firstElementChild).toHaveClass('pm-page');
    expect(shown.dom.firstElementChild).toHaveAttribute('data-canvas-fallback', 'media');
  });

  it('DOCE-EDITOR-1.9 puts the page back in the DOM when a canvas that large cannot be made', () => {
    const api = installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    paint(canvas, 800, 20_000);
    expect(api.drawn).toEqual([]);
    expect(shown.dom.firstElementChild).toHaveClass('pm-page');
    expect(shown.dom.firstElementChild).toHaveAttribute('data-canvas-fallback', 'size');
  });

  it('DOCE-EDITOR-1.9 puts the page back in the DOM when a paint fails', () => {
    installApi();
    giveCanvas(
      'getContext',
      drawingContext(() => {
        throw new Error('Not painted.');
      }),
    );
    const shown = mountPage();
    paint(expectInstance(shown.dom.firstElementChild, HTMLCanvasElement), 794, 1123);
    expect(shown.dom.firstElementChild).toHaveClass('pm-page');
    expect(shown.dom.firstElementChild).toHaveAttribute('data-canvas-fallback', 'paint');
    expect(shown.dom.firstElementChild).not.toHaveAttribute('drawable');
  });

  it('DOCE-EDITOR-1.9 leaves painting to itself and edits in the page to the view', () => {
    installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    const page = expectInstance(canvas.firstElementChild, HTMLElement);
    const text = document.createTextNode('Text');
    page.append(text);
    const canvasChange = recorded(canvas, () => canvas.setAttribute('data-shown', 'yes'));
    const pageChange = recorded(page, () => page.setAttribute('data-shown', 'yes'));
    const added = recorded(page, () => page.append(document.createElement('span')));
    const typed = recorded(text, () => (text.data = 'Typed'));
    expect(shown.ignoreMutation?.(canvasChange)).toBe(true);
    expect(shown.ignoreMutation?.(pageChange)).toBe(true);
    expect(shown.ignoreMutation?.(added)).toBe(false);
    expect(shown.ignoreMutation?.(typed)).toBe(false);
    expect(shown.ignoreMutation?.({ type: 'selection', target: page })).toBe(false);
  });

  it('DOCE-EDITOR-1.9 gives the bitmap back and stops painting once destroyed', () => {
    const api = installApi();
    const shown = mountPage();
    const canvas = expectInstance(shown.dom.firstElementChild, HTMLCanvasElement);
    paint(canvas, 794, 1123);
    shown.destroy?.();
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    paint(canvas, 794, 1123);
    expect(api.drawn).toHaveLength(1);
  });
});
