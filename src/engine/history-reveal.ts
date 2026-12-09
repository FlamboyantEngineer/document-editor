// Where an undo or a redo takes the reader (DOCE-EDITING-2.11): the change it makes comes into view
// about a third of the way down the area that scrolls the document, clear of what floats over it,
// and a change already in view scrolls nothing.

import { Plugin, PluginKey, Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { revealBox, scrollerOf } from '../utils/scroll-frame.js';

type HistoryRevealRequest = WeakSet<EditorView>;

const historyRevealKey = new PluginKey<HistoryRevealRequest | null>('history-reveal');

function revealRequest(tr: Transaction): HistoryRevealRequest | null {
  const request: unknown = tr.getMeta(historyRevealKey);
  return request instanceof WeakSet ? request : null;
}

/**
 * Marks a transaction as an undo's or a redo's: it scrolls to its selection, which
 * `revealHistoryChange` then brings a third of the way down the view. A transaction that changes
 * neither the document nor the selection, as a refused undo, is left as it is.
 */
export function revealingChange(tr: Transaction): Transaction {
  if (!tr.docChanged && !tr.selectionSet) return tr;
  return tr.setMeta(historyRevealKey, new WeakSet<EditorView>()).scrollIntoView();
}

/**
 * Scrolls an undo's or a redo's change into view (a `handleScrollToSelection` prop): its selection
 * a third of the way down the area that scrolls the view, unless it shows there already. Any other
 * scroll is left to the view.
 */
export function revealHistoryChange(view: EditorView): boolean {
  const request = historyRevealKey.getState(view.state);
  // The out-of-focus and native scroll paths can both see the same request.
  if (!request || request.has(view)) return false;
  request.add(view);
  const scroller = scrollerOf(view.dom);
  if (!scroller) return false;
  revealBox(scroller, view.coordsAtPos(view.state.selection.head), { align: 'third' });
  return true;
}

/** The plugin that brings an undo's or a redo's change into view (`revealHistoryChange`). */
export function createHistoryReveal(): Plugin<HistoryRevealRequest | null> {
  return new Plugin<HistoryRevealRequest | null>({
    key: historyRevealKey,
    state: {
      init: () => null,
      apply(tr) {
        const root: unknown = tr.getMeta('appendedTransaction');
        return revealRequest(tr) ?? (root instanceof Transaction ? revealRequest(root) : null);
      },
    },
    props: { handleScrollToSelection: revealHistoryChange },
  });
}
