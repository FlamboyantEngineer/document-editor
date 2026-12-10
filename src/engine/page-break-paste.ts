// A page break breaks pages in a section's flow, never in a table cell or a list item, and a stored
// document holding one there cannot be read (DOCE-FORMAT-1.9): a paste or drop there leaves the
// page breaks it carries out, as does a pasted cell or list item for those it holds.

import { Fragment, type Node, type ResolvedPos, Slice } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';

// The nodes a page break breaks no page in.
const NO_PAGE_BREAK = new Set(['table_cell', 'table_header', 'list_item']);

// Whether a position is inside a table cell or a list item.
function inHolder($pos: ResolvedPos): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if (NO_PAGE_BREAK.has($pos.node(depth).type.name)) return true;
  return false;
}

// The content without the page breaks inside a holder, `inside` telling whether it is in one.
function withoutBreaks(content: Fragment, inside: boolean): Fragment {
  const kept: Node[] = [];
  content.forEach((node) => {
    if (inside && node.type.name === 'page_break') return;
    const holds = inside || NO_PAGE_BREAK.has(node.type.name);
    kept.push(node.isLeaf ? node : node.copy(withoutBreaks(node.content, holds)));
  });
  return Fragment.from(kept);
}

/** A pasted slice without the page breaks it would put in a table cell or a list item. */
export function dropHeldPageBreaks(slice: Slice, state: EditorState): Slice {
  const content = withoutBreaks(slice.content, inHolder(state.selection.$from));
  return content.eq(slice.content) ? slice : new Slice(content, slice.openStart, slice.openEnd);
}
