import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { appendElement } from '../../test/elements.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createPageKeys } from './page-keys.js';

// An editor in an area 300 pixels high whose content is 3000 pixels tall, every position drawn
// on screen where the area scrolls it, at `positionTop` down the document.
function editorIn({
  editable = true,
  doc = parseMarkup('<p>Alpha</p><p>Beta</p><p>Gamma</p>'),
} = {}) {
  const scroller = appendElement(document.body, 'div');
  scroller.style.overflowY = 'auto';
  Object.defineProperties(scroller, {
    clientHeight: { value: 300 },
    scrollHeight: { value: 3000 },
  });
  let top = 0;
  Object.defineProperty(scroller, 'scrollTop', {
    get: () => top,
    set: (value: number) => {
      top = Math.min(Math.max(value, 0), 2700);
    },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  const state = EditorState.create({
    doc,
    plugins: [createPageKeys()],
  });
  const view = new EditorView(appendElement(scroller, 'div'), {
    state,
    editable: () => editable,
  });
  // Each position 100 pixels below the one before it, the paragraph text 10 wide.
  view.coordsAtPos = (pos) => ({
    top: pos * 100 - top,
    bottom: pos * 100 - top + 16,
    left: 10,
    right: 10,
  });
  view.posAtCoords = ({ top: at }) => {
    const pos = Math.round((at + top) / 100);
    return pos >= 1 && pos <= view.state.doc.content.size - 1 ? { pos, inside: -1 } : null;
  };
  return { view, scroller };
}

const press = (view: EditorView, key: string, init: KeyboardEventInit = {}) =>
  view.someProp('handleKeyDown', (handle) =>
    handle(view, new KeyboardEvent('keydown', { key, ...init })),
  );

afterEach(() => {
  document.body.replaceChildren();
});

describe('paging keys', () => {
  it('DOCE-EDITING-2.13 skips a repeated header and page gaps when paging into a new section', () => {
    const doc = documentWithRegions('Alpha', 'Beta');
    const { view, scroller } = editorIn({ doc });
    const start = positionOf(doc, 'Alpha');
    const end = positionOf(doc, 'Beta');
    const header = positionOf(doc, 'Header 2');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, start)));
    view.posAtCoords = ({ top }) => ({ pos: top > 250 ? header : end, inside: -1 });
    press(view, 'PageDown', { shiftKey: true });
    expect([view.state.selection.anchor, view.state.selection.head]).toEqual([start, end]);
    view.posAtCoords = () => ({ pos: 0, inside: -1 });
    press(view, 'PageDown');
    expect(scroller.scrollTop).toBe(600);
    expect([view.state.selection.anchor, view.state.selection.head]).toEqual([start, end]);
    view.destroy();
  });

  it('DOCE-EDITING-2.13 pages to the body edges while the scroller cannot move', () => {
    const doc = documentWithRegions('Alpha', 'Beta');
    const { view, scroller } = editorIn({ doc });
    press(view, 'PageUp');
    expect(view.state.selection.head).toBe(positionOf(doc, 'Alpha'));
    scroller.scrollTop = 2700;
    press(view, 'PageDown');
    expect(view.state.selection.head).toBe(positionOf(doc, 'Beta') + 'Beta'.length);
    view.destroy();
  });

  it('DOCE-EDITING-2.13 moves the caret a view down and up, the area scrolling with it', () => {
    const { view, scroller } = editorIn();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    expect(press(view, 'PageDown')).toBe(true);
    expect(scroller.scrollTop).toBe(300);
    expect(view.state.selection.head).toBe(5);
    expect(press(view, 'PageUp')).toBe(true);
    expect(scroller.scrollTop).toBe(0);
    expect(view.state.selection.head).toBe(2);
    view.destroy();
  });

  it('DOCE-EDITING-2.13 extends the selection with Shift', () => {
    const { view } = editorIn();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 2)));
    press(view, 'PageDown', { shiftKey: true });
    expect([view.state.selection.anchor, view.state.selection.head]).toEqual([2, 5]);
    view.destroy();
  });

  it('DOCE-EDITING-2.13 leaves other keys, and Alt with a paging key, to the view', () => {
    const { view } = editorIn();
    expect(press(view, 'ArrowDown')).toBeFalsy();
    expect(press(view, 'PageDown', { altKey: true })).toBeFalsy();
    expect(press(view, 'Home')).toBeFalsy();
    view.destroy();
  });

  it('DOCE-EDITING-2.13 goes to the first and last text with Mod-Home and Mod-End', () => {
    const { view, scroller } = editorIn();
    expect(press(view, 'End', { ctrlKey: true })).toBe(true);
    expect(view.state.selection.head).toBe(view.state.doc.content.size - 1);
    expect(press(view, 'Home', { ctrlKey: true })).toBe(true);
    expect(view.state.selection.head).toBe(1);
    expect(scroller.scrollTop).toBe(0);
    view.destroy();
  });

  it('DOCE-EDITING-2.13 only scrolls a document that cannot be edited', () => {
    const { view, scroller } = editorIn({ editable: false });
    const before = view.state.selection;
    press(view, 'PageDown');
    expect(scroller.scrollTop).toBe(300);
    press(view, 'End', { ctrlKey: true });
    expect(scroller.scrollTop).toBe(2700);
    expect(view.state.selection.eq(before)).toBe(true);
    view.destroy();
  });
});
