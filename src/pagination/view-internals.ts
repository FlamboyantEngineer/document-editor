// What ProseMirror keeps of a view and of a decoration set and does not type: the view's reader of
// its DOM (`domObserver`), and the set's own constructor. The pages reach them where ProseMirror
// gives no public way; each is checked where it is reached instead of asserted.

import { type Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { isFunction, isObject } from '../utils/value-guards.js';

/**
 * Runs a method of a view's DOM reader: `flush` reads the DOM's changes now, `setCurSelection`
 * takes the browser's selection as the one the view wrote. Nothing when the view has no reader.
 */
export function runDomObserver(view: EditorView, method: 'flush' | 'setCurSelection'): void {
  const observer = 'domObserver' in view ? view.domObserver : undefined;
  if (!isObject(observer)) return;
  const flush = 'flush' in observer ? observer.flush : undefined;
  const select = 'setCurSelection' in observer ? observer.setCurSelection : undefined;
  const run = method === 'flush' ? flush : select;
  if (isFunction(run)) run.call(observer);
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
