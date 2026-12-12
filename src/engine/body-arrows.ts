// A footnote entry is editable text next to the page body in the DOM. In the document it
// can be hundreds of words away. Extending a selection into it can erase all those words.
import type { ResolvedPos } from 'prosemirror-model';
import { Selection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { findRegionAt } from '../model/index.js';

type Direction = -1 | 1;

// Which edge a movement key takes. Horizontal arrows follow the direction the view is drawn in.
export function backFromSelection(dom: HTMLElement, key: string): boolean | null {
  if (key === 'ArrowUp') return true;
  if (key === 'ArrowDown') return false;
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const rtl = dom.ownerDocument.defaultView?.getComputedStyle(dom).direction === 'rtl';
  return (key === 'ArrowLeft') !== rtl;
}

// Leave native movement alone unless it would cross editable notes. Skip each region as a
// whole, including on intervening pages without body text.
function acrossNotes(head: ResolvedPos, direction: Direction): ResolvedPos | null {
  const { doc } = head;
  let pos = direction > 0 ? head.after() : head.before();
  let notes = false;
  for (;;) {
    const next = Selection.findFrom(doc.resolve(pos), direction, true)?.$head;
    if (!next) return notes ? doc.resolve(direction > 0 ? head.end() : head.start()) : null;
    const region = findRegionAt(next);
    if (!region || region.kind === 'content') return notes ? next : null;
    if (region.kind === 'footnotes') notes = true;
    pos = direction > 0 ? next.after(region.depth) : next.before(region.depth);
  }
}

// Only leave a paragraph on its outer line. Keep the caret's horizontal position where
// possible, falling back to the body text itself if a point hits page furniture.
function adjacentLine(view: EditorView, next: ResolvedPos, direction: Direction) {
  const head = view.state.selection.$head;
  const caret = view.coordsAtPos(head.pos);
  const edge = view.coordsAtPos(direction > 0 ? head.end() : head.start(), -direction);
  if (caret.bottom <= edge.top || caret.top >= edge.bottom) return null;
  if (next.sameParent(head)) return next;
  const line = view.coordsAtPos(next.pos, direction);
  const hit = view.posAtCoords({ left: caret.left, top: (line.top + line.bottom) / 2 });
  const found = hit && head.doc.resolve(hit.pos);
  return found?.sameParent(next) ? found : next;
}

// Only look past a block for a horizontal arrow pressed at the corresponding text edge.
function arrowTarget(view: EditorView, key: string, head: ResolvedPos) {
  const vertical = key === 'ArrowUp' || key === 'ArrowDown';
  if (!vertical && head.parentOffset !== 0 && head.parentOffset !== head.parent.content.size)
    return null;
  if (findRegionAt(head)?.kind !== 'content') return null;
  const back = backFromSelection(view.dom, key);
  if (back === null || (!vertical && head.pos !== (back ? head.start() : head.end()))) return null;
  const direction = back ? -1 : 1;
  const next = acrossNotes(head, direction);
  return next && vertical ? adjacentLine(view, next, direction) : next;
}

/** Keeps arrows and Shift+arrows in the body across editable footnotes. */
export function movePastFootnotes(view: EditorView, event: KeyboardEvent): boolean {
  if (!event.key.startsWith('Arrow') || event.isComposing || view.composing || !view.editable)
    return false;
  // Command+arrows go to a line or document edge, never one block past the notes.
  if (event.metaKey) return false;
  const { selection } = view.state;
  if (!(selection instanceof TextSelection) || (!selection.empty && !event.shiftKey)) return false;
  const target = arrowTarget(view, event.key, selection.$head);
  if (!target) return false;
  const moved = new TextSelection(event.shiftKey ? selection.$anchor : target, target);
  if (!selection.eq(moved)) view.dispatch(view.state.tr.setSelection(moved).scrollIntoView());
  return true;
}
