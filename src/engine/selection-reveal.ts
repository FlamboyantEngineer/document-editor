// Where the caret is sent, the reader sees it (DOCE-EDITING-2.12). ProseMirror scrolls to the
// selection only while the browser's selection is in the document, and scrolls every area around
// it, the host's window too. So the editor scrolls to the selection itself, in the area that
// scrolls the document only (`scrollRangeIntoView`): as little as shows the caret clear of what
// floats over the document while the writer works in it, and to the middle of the view when the
// caret was sent from outside the document (the find bar, a host's button, a panel, a menu).

import { NodeSelection, Plugin, PluginKey } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isElement } from '../utils/is-element.js';
import { revealBox, scrollerOf, type WindowBox } from '../utils/scroll-frame.js';
import { revealHistoryChange } from './history-reveal.js';
import { scrollRangeIntoView } from './reveal.js';

// How many transactions moved the selection and asked to show it, so the view can tell one came.
const sentKey = new PluginKey<number>('selection-reveal');

const isPlaced = (box: DOMRect) =>
  box.top !== 0 || box.bottom !== 0 || box.left !== 0 || box.right !== 0;

// The browser's selection when it is in the view's document; null when focus is elsewhere.
function selectionInside(view: EditorView): Selection | null {
  const selection = view.dom.ownerDocument.getSelection();
  const focus = selection?.focusNode;
  if (!selection || !focus) return null;
  const element = focus.nodeType === 1 ? focus : focus.parentNode;
  return element && view.dom.contains(element) ? selection : null;
}

// The box of a node beside a DOM position: the one after it, else the one before, else its own.
function besideBox(container: Node, offset: number): DOMRect | null {
  const node = container.childNodes[offset] ?? container.childNodes[offset - 1] ?? container;
  if (isElement(node)) return node.getBoundingClientRect();
  const range = node.ownerDocument?.createRange();
  if (!range) return null;
  range.selectNodeContents(node);
  return range.getBoundingClientRect();
}

/**
 * The caret's box as the browser draws it: the focus end of the browser's selection, or for a
 * selected node, the node's box. It is the selection the pages show, so a caret in a repeated
 * header or a footnote's copy is found where the writer sees it. Null while the selection is
 * outside the view or not drawn.
 */
export function caretBox(view: EditorView): WindowBox | null {
  const selection = selectionInside(view);
  if (!selection?.focusNode) return null;
  const { focusNode, focusOffset } = selection;
  if (view.state.selection instanceof NodeSelection) {
    const dom = view.nodeDOM(view.state.selection.from);
    if (isElement(dom)) return dom.getBoundingClientRect();
  }
  const range = view.dom.ownerDocument.createRange();
  range.setStart(focusNode, focusOffset);
  const box = range.getClientRects()[0] ?? besideBox(focusNode, focusOffset);
  return box && isPlaced(box) ? box : null;
}

/**
 * Scrolls the caret into view as the writer works in the document (a `handleScrollToSelection`
 * prop): as little as shows it, clear of what floats over the document. False, leaving the scroll
 * to the view, when the caret cannot be found.
 */
export function revealCaret(view: EditorView): boolean {
  const box = caretBox(view);
  const scroller = scrollerOf(view.dom);
  if (!box || !scroller) return false;
  revealBox(scroller, box);
  return true;
}

// Brings a selection sent from outside the document into view: an undo's change as an undo shows
// it (DOCE-EDITING-2.11), anything else in the middle of the view unless it is already in view.
function revealSent(view: EditorView) {
  if (revealHistoryChange(view)) return;
  scrollRangeIntoView(view, view.state.selection, { align: 'center' });
}

/**
 * The plugin that brings the caret into view wherever it is sent (DOCE-EDITING-2.12): in the
 * document as the writer works there (`revealCaret`), and from outside it, where ProseMirror
 * scrolls nothing, by a transaction that sets the selection and asks to show it.
 */
export function createSelectionReveal(): Plugin<number> {
  return new Plugin<number>({
    key: sentKey,
    state: {
      init: () => 0,
      apply: (tr, sent) => (tr.scrolledIntoView && tr.selectionSet ? sent + 1 : sent),
    },
    props: { handleScrollToSelection: revealCaret },
    view(start) {
      let seen = sentKey.getState(start.state) ?? 0;
      return {
        update(view) {
          const sent = sentKey.getState(view.state) ?? seen;
          if (sent === seen) return;
          seen = sent;
          if (!selectionInside(view)) revealSent(view);
        },
      };
    },
  });
}
