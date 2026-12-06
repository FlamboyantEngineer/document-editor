import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { appendElement } from '../../test/elements.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { getSelectionAddress, revealRange, scrollRangeIntoView } from './reveal.js';

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});

function stateOf(...content: StoredNode[]) {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc });
}

function posOf(state: EditorState, value: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) {
      found = pos + (node.text.indexOf(value) ?? 0);
    }
    return found < 0;
  });
  if (found < 0) throw new Error(`The document holds ${value}`);
  return found;
}

const selecting = (state: EditorState, from: number, to: number) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));

const originalScroll = Element.prototype.scrollIntoView;

// A view in an area 300 pixels high and 400 wide at the window's top, inside another area that
// scrolls, its text `top` down the window and 16 pixels high.
function viewIn(state: EditorState, top: number) {
  const outer = appendElement(document.body, 'div');
  outer.style.overflowY = 'auto';
  const scroller = appendElement(outer, 'div');
  scroller.style.overflowY = 'auto';
  Object.defineProperties(scroller, {
    clientHeight: { value: 300 },
    clientWidth: { value: 400 },
    scrollWidth: { value: 400 },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  scroller.scrollTo = vi.fn();
  const view = new EditorView(appendElement(scroller, 'div'), { state });
  view.coordsAtPos = () => ({ top, bottom: top + 16, left: 10, right: 10 });
  return { view, scroller };
}

afterEach(() => {
  Element.prototype.scrollIntoView = originalScroll;
  document.body.replaceChildren();
});

describe('content addresses', () => {
  it('DOCE-OUTLINE-3.1 gives the selection as an element id and offsets in its text', () => {
    let state = stateOf(paragraph('p0000001', 'Power budget'), paragraph('p0000002', 'Margins'));
    const at = posOf(state, 'budget');
    state = selecting(state, at, at + 6);
    expect(getSelectionAddress(state)).toEqual({ elementId: 'p0000001', from: 6, to: 12 });
    state = selecting(state, at, posOf(state, 'Margins') + 2);
    expect(getSelectionAddress(state)).toBeNull();
  });

  it('DOCE-OUTLINE-3.1 DOCE-OUTLINE-3.2 round trips offsets beside equations and a line break', () => {
    const state = stateOf({
      type: 'paragraph',
      attrs: { id: 'p0000001' },
      content: [
        { type: 'text', text: 'A🌙' },
        { type: 'math', attrs: { source: 'x+y' } },
        { type: 'lineBreak' },
        { type: 'math', attrs: { source: 'z' } },
        { type: 'text', text: 'end' },
      ],
    });
    Element.prototype.scrollIntoView = vi.fn();
    const view = new EditorView(document.createElement('div'), { state });
    for (const [from, to] of [
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 9],
      [9, 9],
    ] as const) {
      const address = { elementId: 'p0000001', from, to };
      expect(revealRange(view, address, { select: true })).toBe(true);
      expect(getSelectionAddress(view.state)).toEqual(address);
      if (from === 6)
        expect(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to)).toBe(
          'end',
        );
    }
    view.destroy();
  });

  it('DOCE-OUTLINE-3.2 scrolls a range into view and selects it when asked', () => {
    const state = stateOf(paragraph('p0000001', 'Power budget'));
    const { view, scroller } = viewIn(state, 900);
    expect(revealRange(view, { elementId: 'p0000001', from: 6, to: 12 }, { select: true })).toBe(
      true,
    );
    expect(scroller.scrollTo).toHaveBeenCalledWith({ top: 895, left: 0, behavior: 'smooth' });
    expect(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to)).toBe(
      'budget',
    );
    expect(revealRange(view, { elementId: 'p0000001', from: 6, to: 40 })).toBe(false);
    expect(revealRange(view, { elementId: 'gone' })).toBe(false);
    view.destroy();
  });
});

describe('scrolling a range into view', () => {
  it('DOCE-EDITING-2.12 scrolls only the area scrolling the document, as little as shows the range', () => {
    const { view, scroller } = viewIn(stateOf(paragraph('p0000001', 'Power budget')), 900);
    const outer = scroller.parentElement;
    expect(scrollRangeIntoView(view, { from: 2, to: 4 })).toBe(true);
    expect(scroller.scrollTop).toBe(621);
    expect(outer?.scrollTop).toBe(0);
    expect(window.scrollY).toBe(0);
    view.destroy();
  });

  it('DOCE-EDITING-2.12 centres a range when asked, and scrolls nothing for one in view', () => {
    const { view, scroller } = viewIn(stateOf(paragraph('p0000001', 'Power budget')), 900);
    expect(scrollRangeIntoView(view, { from: 2, to: 4 }, { align: 'center' })).toBe(true);
    expect(scroller.scrollTop).toBe(758);
    scroller.scrollTop = 0;
    const shown = viewIn(stateOf(paragraph('p0000001', 'Power budget')), 120);
    expect(scrollRangeIntoView(shown.view, { from: 2, to: 4 }, { align: 'center' })).toBe(true);
    expect(shown.scroller.scrollTop).toBe(0);
    view.destroy();
    shown.view.destroy();
  });

  it('DOCE-EDITING-2.12 keeps a range clear of what floats over the area, its scroll padding', () => {
    const { view, scroller } = viewIn(stateOf(paragraph('p0000001', 'Power budget')), 60);
    scroller.style.scrollPaddingTop = '80px';
    scroller.scrollTop = 200;
    expect(scrollRangeIntoView(view, { from: 2, to: 4 })).toBe(true);
    expect(scroller.scrollTop).toBe(175);
    view.destroy();
  });

  it('DOCE-EDITING-2.12 is refused where the view cannot place the range', () => {
    const { view } = viewIn(stateOf(paragraph('p0000001', 'Power budget')), 900);
    view.coordsAtPos = () => ({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(scrollRangeIntoView(view, { from: 2 })).toBe(false);
    view.destroy();
  });
});
