// A selection can cover several disjoint ranges, such as the bodies of successive pages.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { isBodySelection } from './body-selection.js';

/** Visits the nodes in each selected range, including the blocks holding a caret or text range. */
export function visitSelectedNodes(
  { doc, selection }: EditorState,
  visit: Parameters<ProseMirrorNode['nodesBetween']>[2],
): void {
  if (isBodySelection(selection)) {
    // Each complete body is already resolved. Starting from the root for each page would scan
    // every preceding section repeatedly while the toolbar reads the selected text's formatting.
    for (const { $from } of selection.ranges) {
      const body = $from.parent;
      body.nodesBetween(0, body.content.size, visit, $from.pos);
    }
  } else {
    for (const { $from, $to } of selection.ranges) doc.nodesBetween($from.pos, $to.pos, visit);
  }
}
