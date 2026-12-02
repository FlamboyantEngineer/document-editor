// Where the caret goes beside what a comparison shows deleted. A press on a deleted block drawn
// between the newer version's blocks (DOCE-VERSIONS-2.7), which is not the document's, puts the
// caret beside it in the document: at the end of what comes before it when pressed in its upper
// half, else at the start of what comes after it, and never starts a selection across it, as a
// double or triple press would. A caret a click leaves inside a deleted word's wrapper moves out of
// it, so End and the arrows keep to its line.

import { Selection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isElement } from '../utils/is-element.js';

const DELETED_BLOCK = '[data-diff-deleted-block]';

// The element a press is on: its target, or the element holding the text it is on.
function elementOf(target: EventTarget | null): Element | null {
  if (isElement(target)) return target;
  const parent = (target as Node | null)?.parentNode;
  return isElement(parent) ? parent : null;
}

// The outermost deleted block a press is in, such as a deleted table for a press on one of its
// rows; null outside one.
function pressedBlock(view: EditorView, target: EventTarget | null): Element | null {
  let block = elementOf(target)?.closest(DELETED_BLOCK);
  if (!block || !view.dom.contains(block)) return null;
  for (let outer = block.parentElement?.closest(DELETED_BLOCK); outer;) {
    block = outer;
    outer = outer.parentElement?.closest(DELETED_BLOCK);
  }
  return block;
}

// The document position where a deleted block is drawn: between the blocks it shows between.
function placeOf(view: EditorView, block: Element): number | null {
  const parent = block.parentNode;
  if (!parent) return null;
  try {
    return view.posAtDOM(parent, Array.prototype.indexOf.call(parent.childNodes, block) as number);
  } catch {
    return null;
  }
}

/** Puts the caret beside a deleted block a press is on; false for a press elsewhere. */
export function pressOnDeletedBlock(view: EditorView, event: MouseEvent): boolean {
  if (event.button !== 0) return false;
  const block = pressedBlock(view, event.target);
  if (!block) return false;
  event.preventDefault();
  const pos = placeOf(view, block);
  if (pos === null) return true;
  const box = block.getBoundingClientRect();
  const after = event.clientY > box.top + box.height / 2;
  const { state } = view;
  const $pos = state.doc.resolve(Math.min(Math.max(pos, 0), state.doc.content.size));
  view.dispatch(state.tr.setSelection(Selection.near($pos, after ? 1 : -1)));
  view.focus();
  return true;
}

// A widget ProseMirror drew, which the writer cannot edit.
const isWidget = (node: Node | null): boolean =>
  isElement(node) &&
  node.classList.contains('ProseMirror-widget') &&
  node.getAttribute('contenteditable') === 'false';

/**
 * Moves a collapsed caret out of the element a renderer wraps a widget in, to just after it: a
 * click past the end of a line that ends in deleted words leaves the caret there, after the words
 * but inside their wrapper, where the browser's End and arrows lose the line and go on to a later
 * block. Run before a key and after a press; it changes nothing ProseMirror reads.
 */
export function caretOutOfWidget(view: EditorView): void {
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection?.isCollapsed) return;
  const { anchorNode: wrapper, anchorOffset } = selection;
  if (!isElement(wrapper) || wrapper === view.dom || !view.dom.contains(wrapper)) return;
  if (anchorOffset !== wrapper.childNodes.length || wrapper.childNodes.length !== 1) return;
  if (!isWidget(wrapper.firstChild) || wrapper.classList.contains('ProseMirror-widget')) return;
  const parent = wrapper.parentNode;
  if (!parent) return;
  selection.collapse(parent, Array.prototype.indexOf.call(parent.childNodes, wrapper) + 1);
}
