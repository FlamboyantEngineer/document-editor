// Where an undo or a redo takes the reader (DOCE-EDITING-2.11): the change it makes comes into view
// about a third of the way down the area that scrolls the document, clear of what floats over it,
// and a change already in view scrolls nothing.

import type { Node } from 'prosemirror-model';
import { Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { revealBox, scrollerOf } from '../utils/scroll-frame.js';

// The documents an undo or a redo made, which the view then reveals as one.
const revealed = new WeakSet<Node>();

/**
 * Marks a transaction as an undo's or a redo's: it scrolls to its selection, which
 * `revealHistoryChange` then brings a third of the way down the view. A transaction that changes
 * neither the document nor the selection, as a refused undo, is left as it is.
 */
export function revealingChange(tr: Transaction): Transaction {
  if (!tr.docChanged && !tr.selectionSet) return tr;
  revealed.add(tr.doc);
  return tr.scrollIntoView();
}

/**
 * Scrolls an undo's or a redo's change into view (a `handleScrollToSelection` prop): its selection
 * a third of the way down the area that scrolls the view, unless it shows there already. Any other
 * scroll is left to the view.
 */
export function revealHistoryChange(view: EditorView): boolean {
  const { doc, selection } = view.state;
  // Revealed once: a later scroll of the same document, as a caret moved by a key, is the view's.
  if (!revealed.delete(doc)) return false;
  const scroller = scrollerOf(view.dom);
  if (!scroller) return false;
  revealBox(scroller, view.coordsAtPos(selection.head), { align: 'third' });
  return true;
}

/** The plugin that brings an undo's or a redo's change into view (`revealHistoryChange`). */
export function createHistoryReveal(): Plugin {
  return new Plugin({
    key: new PluginKey('history-reveal'),
    props: { handleScrollToSelection: revealHistoryChange },
  });
}
