// PageDown, PageUp, Mod-Home and Mod-End in the document (DOCE-EDITING-2.13). The browser's own
// paging in an editable element aligns the caret with the top left of every area that scrolls,
// moving the document sideways and the host's window with it. The editor pages itself instead:
// the area that scrolls the document moves by its height, vertically only, and the caret moves
// with it, keeping its place on screen; with Shift the selection grows there. Mod-Home and
// Mod-End put the caret at the document's first or last text and show the document's top or end.
// In a document that cannot be edited, the keys only scroll.

import { Plugin, PluginKey, Selection, TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { scrollerOf, viewingFrameOf, type WindowBox } from '../utils/scroll-frame.js';
import { movePastFootnotes } from './body-arrows.js';
import { moveToBodyEdge } from './body-edge.js';
import { caretBox, revealCaret } from './selection-reveal.js';

type Direction = -1 | 1;

// The keys the editor pages by, with their direction; null for any other key.
function pagingKey(event: KeyboardEvent): { kind: 'page' | 'edge'; direction: Direction } | null {
  if (event.altKey || event.isComposing) return null;
  const mod = event.ctrlKey || event.metaKey;
  if (!mod && (event.key === 'PageDown' || event.key === 'PageUp')) {
    return { kind: 'page', direction: event.key === 'PageDown' ? 1 : -1 };
  }
  if (mod && !(event.ctrlKey && event.metaKey) && (event.key === 'Home' || event.key === 'End')) {
    return { kind: 'edge', direction: event.key === 'End' ? 1 : -1 };
  }
  return null;
}

// The caret's box: as the browser draws it, else where the view places the selection's head.
function headBox(view: EditorView): WindowBox | null {
  const drawn = caretBox(view);
  if (drawn) return drawn;
  try {
    return view.coordsAtPos(view.state.selection.head);
  } catch {
    return null;
  }
}

// Scrolls an area by a distance, vertically; how far it moved, short of it at either end.
function scrollBy(scroller: Element, distance: number): number {
  const before = scroller.scrollTop;
  scroller.scrollTop = before + distance;
  return scroller.scrollTop - before;
}

// The document position on screen at a point, looking a line above and below in turn, within the
// area's frame, while the point is on something with no place in the document, such as a gap
// between pages.
function positionNear(view: EditorView, at: { left: number; top: number }, frame: WindowBox) {
  const line = 16;
  for (let step = 0; step < 64; step += 1) {
    const top = at.top + Math.ceil(step / 2) * line * (step % 2 === 0 ? 1 : -1);
    if (top <= frame.top || top >= frame.bottom) continue;
    const found = view.posAtCoords({ left: at.left, top });
    if (found) return found.pos;
  }
  return null;
}

// Moves the caret a page down or up, the area scrolling the document moving by its height, or to
// the document's edge on its last page; the selection grows there when asked.
function movePage(view: EditorView, direction: Direction, extend: boolean): boolean {
  const scroller = scrollerOf(view.dom);
  if (!scroller) return false;
  const frame = viewingFrameOf(scroller);
  const page = frame.bottom - frame.top;
  if (!view.editable) {
    scrollBy(scroller, page * direction);
    return true;
  }
  const caret = headBox(view);
  if (!caret) return false;
  const moved = scrollBy(scroller, page * direction);
  const line = caret.bottom - caret.top;
  const middle = (caret.top + caret.bottom) / 2 + page * direction - moved;
  const top = Math.min(Math.max(middle, frame.top + line), frame.bottom - line);
  const { state } = view;
  // On the last page the caret goes to the document's edge; a page with no text on screen, as a
  // full-page figure, keeps it where it was.
  const pos = moved === 0 ? null : positionNear(view, { left: caret.left, top }, frame);
  if (moved !== 0 && pos === null) return true;
  const head =
    pos === null
      ? Selection[direction > 0 ? 'atEnd' : 'atStart'](state.doc).$head
      : state.doc.resolve(pos);
  const anchor = extend ? state.selection.$anchor : head;
  const selection = TextSelection.between(anchor, head, direction);
  view.dispatch(state.tr.setSelection(selection).scrollIntoView());
  return true;
}

// Puts the caret at the document's first or last text, the document's top showing with the first,
// as a list of contents before it.
function moveToEdge(view: EditorView, direction: Direction, extend: boolean): boolean {
  const scroller = scrollerOf(view.dom);
  if (!view.editable) {
    if (scroller) scroller.scrollTop = direction < 0 ? 0 : scroller.scrollHeight;
    return true;
  }
  if (!moveToBodyEdge(direction, extend)(view.state, view.dispatch, view)) return false;
  if (scroller && direction < 0) {
    scroller.scrollTop = 0;
    revealCaret(view);
  }
  return true;
}

/**
 * The plugin that pages the document by PageDown and PageUp, and goes to its edges by Mod-Home
 * and Mod-End, with Shift extending the selection, scrolling only the area that scrolls the
 * document, vertically (DOCE-EDITING-2.13).
 */
export function createPageKeys(): Plugin {
  return new Plugin({
    key: new PluginKey('page-keys'),
    props: {
      handleKeyDown(view, event) {
        const key = pagingKey(event);
        if (!key) return movePastFootnotes(view, event);
        return key.kind === 'page'
          ? movePage(view, key.direction, event.shiftKey)
          : moveToEdge(view, key.direction, event.shiftKey);
      },
    },
  });
}
