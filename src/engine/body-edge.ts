// Mod-Home and Mod-End: the caret to the document's first or last text, or the selection extended
// there, past an object that holds no caret, such as a list of contents opening the document, which
// the browser cannot move past.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, Selection, TextSelection } from 'prosemirror-state';
import { findRegionAt } from '../model/index.js';

// A canonical section still holds its header, notes and footer. Skip each such region as a
// whole, even in an outer section with no body text of its own.
function textEdge(doc: ProseMirrorNode, direction: -1 | 1): Selection | null {
  let from = direction < 0 ? 0 : doc.content.size;
  for (;;) {
    const edge = Selection.findFrom(doc.resolve(from), -direction, true);
    if (!edge) return null;
    const region = findRegionAt(edge.$head);
    if (!region || region.kind === 'content') return edge;
    from = direction < 0 ? region.pos + region.node.nodeSize : region.pos;
  }
}

/** Puts the caret at the document's first (`-1`) or last (`1`) text, or extends the selection there. */
export function moveToBodyEdge(direction: -1 | 1, extend: boolean): Command {
  return (state, dispatch) => {
    const edge = textEdge(state.doc, direction);
    if (!edge) return false;
    const anchor = extend ? state.selection.$anchor : edge.$head;
    dispatch?.(
      state.tr.setSelection(TextSelection.between(anchor, edge.$head, direction)).scrollIntoView(),
    );
    return true;
  };
}

/** The keys that go to the document's first and last text. */
export const BODY_EDGE_KEYS = {
  'Mod-Home': moveToBodyEdge(-1, false),
  'Mod-End': moveToBodyEdge(1, false),
  'Shift-Mod-Home': moveToBodyEdge(-1, true),
  'Shift-Mod-End': moveToBodyEdge(1, true),
} satisfies Readonly<Record<string, Command>>;
