import { history, isHistoryTransaction } from 'prosemirror-history';
import { EditorState, Plugin, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseMarkup } from '../../test/document-markup.js';
import { appendElement } from '../../test/elements.js';
import { createHistoryReveal, revealHistoryChange } from './history-reveal.js';
import { redoCommand, undoCommand } from './undo-commands.js';

// A view in an area 300 pixels high from the window's top, its caret `caretTop` down the window.
function viewIn(state: EditorState, caretTop: number) {
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  Object.defineProperty(scroller, 'clientHeight', { value: 300 });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
  const dom = appendElement(scroller, 'div');
  document.body.append(scroller);
  const coords = { top: caretTop, bottom: caretTop + 16, left: 0, right: 0 };
  const view = new EditorView(dom, { state });
  vi.spyOn(view, 'coordsAtPos').mockReturnValue(coords);
  return { view, scroller };
}

// A state with a change made and then undone, and whether the undo asked to scroll.
function undone(...plugins: Plugin[]) {
  let state = EditorState.create({
    doc: parseMarkup('<p>Alpha</p>'),
    plugins: [history(), createHistoryReveal(), ...plugins],
  });
  let scrolls = false;
  const dispatch = (tr: Transaction) => {
    scrolls = tr.scrolledIntoView;
    state = state.apply(tr);
  };
  dispatch(state.tr.insertText(' beta', state.doc.content.size - 1));
  undoCommand(state, dispatch);
  return { state, scrolls };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('history reveal', () => {
  it('DOCE-EDITING-2.11 DOCE-EDITING-2.12 brings an undone change out of view a third of the way down', () => {
    const { state, scrolls } = undone();
    expect(scrolls).toBe(true);
    const { view, scroller } = viewIn(state, 900);
    expect(revealHistoryChange(view)).toBe(true);
    expect(scroller.scrollTop).toBe(800);
  });

  it('DOCE-EDITING-2.11 scrolls nothing for an undone change already in view', () => {
    const { view, scroller } = viewIn(undone().state, 120);
    expect(revealHistoryChange(view)).toBe(true);
    expect(scroller.scrollTop).toBe(0);
  });

  it('DOCE-EDITING-2.11 reveals the final document after a plugin appends to an undo or redo', () => {
    const appendToHistory = new Plugin({
      appendTransaction(transactions, _before, state) {
        if (!transactions.some(isHistoryTransaction)) return null;
        const prefix = state.doc.textContent.endsWith(' beta') ? 'r' : 'u';
        return state.tr.insertText(prefix, 1).setMeta('addToHistory', false);
      },
    });
    let { state } = undone(appendToHistory);
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('uAlpha');
    const undoneView = viewIn(state, 900);
    expect(revealHistoryChange(undoneView.view)).toBe(true);
    expect(undoneView.scroller.scrollTop).toBe(800);
    undoneView.view.destroy();

    redoCommand(state, (tr) => {
      state = state.apply(tr);
    });
    expect(state.doc.textBetween(0, state.doc.content.size)).toBe('rAlpha beta');
    const redoneView = viewIn(state, 900);
    expect(revealHistoryChange(redoneView.view)).toBe(true);
    expect(redoneView.scroller.scrollTop).toBe(800);
    redoneView.view.destroy();
  });

  it('DOCE-EDITING-2.11 leaves any other scroll, and a second one, to the view', () => {
    const plain = EditorState.create({ doc: parseMarkup('<p>Alpha</p>') });
    expect(revealHistoryChange(viewIn(plain, 900).view)).toBe(false);
    const { view } = viewIn(undone().state, 900);
    revealHistoryChange(view);
    expect(revealHistoryChange(view)).toBe(false);
  });
});
