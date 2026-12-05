import { history } from 'prosemirror-history';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { appendElement } from '../../test/elements.js';
import { createHistoryReveal, revealingChange } from './history-reveal.js';
import { caretBox, createSelectionReveal } from './selection-reveal.js';

// An editor in an area 300 pixels high at the window's top, with a find box outside it; its
// positions are drawn `top` down the window.
function editorIn(top: number) {
  const scroller = appendElement(document.body, 'div');
  scroller.style.overflowY = 'auto';
  Object.defineProperty(scroller, 'clientHeight', { value: 300 });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  const box = appendElement(document.body, 'input');
  const state = EditorState.create({
    doc: parseMarkup('<p>Alpha</p><p>Beta</p>'),
    plugins: [history(), createHistoryReveal(), createSelectionReveal()],
  });
  const view = new EditorView(appendElement(scroller, 'div'), { state });
  view.coordsAtPos = () => ({ top, bottom: top + 16, left: 0, right: 0 });
  return { view, scroller, box };
}

const drawnRects = Range.prototype.getClientRects;

afterEach(() => {
  Range.prototype.getClientRects = drawnRects;
  document.body.replaceChildren();
});

describe('selection reveal', () => {
  it('DOCE-EDITING-2.12 brings a selection sent from outside the document to the middle of the view', () => {
    const { view, scroller, box } = editorIn(900);
    box.focus();
    const at = TextSelection.create(view.state.doc, 9);
    view.dispatch(view.state.tr.setSelection(at).scrollIntoView());
    expect(scroller.scrollTop).toBe(758);
    view.destroy();
  });

  it('DOCE-EDITING-2.12 scrolls nothing for a selection sent without asking, or already in view', () => {
    const { view, scroller, box } = editorIn(900);
    box.focus();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)));
    expect(scroller.scrollTop).toBe(0);
    view.dispatch(view.state.tr.insertText('x', 2).scrollIntoView());
    expect(scroller.scrollTop).toBe(0);
    view.destroy();
    const shown = editorIn(120);
    shown.box.focus();
    shown.view.dispatch(
      shown.view.state.tr
        .setSelection(TextSelection.create(shown.view.state.doc, 9))
        .scrollIntoView(),
    );
    expect(shown.scroller.scrollTop).toBe(0);
    shown.view.destroy();
  });

  it('DOCE-EDITING-2.11 DOCE-EDITING-2.12 shows an undo run from outside the document a third of the way down', () => {
    const { view, scroller, box } = editorIn(900);
    view.dispatch(view.state.tr.insertText('x', 2));
    box.focus();
    const undo = view.state.tr.setSelection(TextSelection.create(view.state.doc, 9));
    view.dispatch(revealingChange(undo));
    expect(scroller.scrollTop).toBe(800);
    view.destroy();
  });

  it('DOCE-EDITING-2.12 finds the caret where the browser draws it, and nothing while focus is outside', () => {
    const { view, box } = editorIn(900);
    box.focus();
    expect(caretBox(view)).toBeNull();
    const text = view.dom.querySelector('p')?.firstChild;
    if (!text) throw new Error('The editor draws its text');
    document.getSelection()?.collapse(text, 2);
    const drawn = new DOMRect(10, 640, 1, 16);
    const rects = [drawn];
    Range.prototype.getClientRects = () =>
      Object.assign(rects, { item: (index: number) => rects[index] ?? null });
    expect(caretBox(view)).toBe(drawn);
    view.destroy();
  });
});
