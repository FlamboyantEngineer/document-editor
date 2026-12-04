// The copies of deleted blocks the pages lay out between a document's blocks, as a comparison with
// an older version shows them: blocks only the pages hold, as repeated header rows are. Each copy
// is told by its element id; numbering passes over it, and joining the pages drops it.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transform } from 'prosemirror-transform';
import { isString } from '../../utils/value-guards.js';

/** The start of the element id of each deleted block's copy the pages lay out. */
export const DELETED_COPY_ID = 'deleted-copy:';

// Whether a node's own element id names it a copy.
function hasCopyId(node: ProseMirrorNode): boolean {
  const id: unknown = node.attrs.dataId;
  return isString(id) && id.startsWith(DELETED_COPY_ID);
}

/**
 * Whether a node is a deleted block's copy the pages lay out, not the document's content: its
 * element id says so, or, for a block that takes no element id (a caption's holder, which the
 * stored format does not store), the id of a block it holds does.
 */
export function isDeletedCopy(node: ProseMirrorNode): boolean {
  if (node.type.spec.unstored !== true) return hasCopyId(node);
  let found = false;
  node.forEach((child) => {
    found ||= hasCopyId(child);
  });
  return found;
}

/** Deletes the deleted blocks' copies a transform's document holds, so it holds its content only. */
export function dropDeletedCopies(tr: Transform): void {
  const copies: { from: number; to: number }[] = [];
  tr.doc.descendants((node, pos) => {
    if (isDeletedCopy(node)) copies.push({ from: pos, to: pos + node.nodeSize });
    return !node.isTextblock && !isDeletedCopy(node);
  });
  for (const { from, to } of copies.reverse()) tr.delete(from, to);
}
