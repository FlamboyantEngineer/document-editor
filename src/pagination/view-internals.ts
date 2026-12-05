// What ProseMirror keeps of a view and of a decoration set and does not type: the view's reader of
// its DOM (`domObserver`, declared with the view's other internals in utils/dom-selection.ts), and
// the set's own constructor. The pages reach them where ProseMirror gives no public way.

import { type Decoration, DecorationSet, type EditorView } from 'prosemirror-view';

/**
 * Runs a method of a view's DOM reader: `flush` reads the DOM's changes now, `setCurSelection`
 * takes the browser's selection as the one the view wrote. Nothing when the view has no reader.
 */
export function runDomObserver(view: EditorView, method: 'flush' | 'setCurSelection'): void {
  const observer = view.domObserver;
  if (method === 'flush') observer?.flush();
  else observer?.setCurSelection();
}

/**
 * A set built from its own decorations and its children's kept sets, as ProseMirror's internal
 * constructor takes them: local decorations, then each child's start, end and set. Building a
 * container's set from its children's kept sets is what lets the view skip every unchanged block.
 */
export function makeSet(
  local: readonly Decoration[],
  children: readonly (number | DecorationSet)[],
): DecorationSet {
  const set: unknown = Reflect.construct(DecorationSet, [local, children]);
  if (!(set instanceof DecorationSet)) throw new TypeError('A decoration set was not made.');
  return set;
}
