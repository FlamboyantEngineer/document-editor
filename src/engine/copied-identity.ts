// Pasted content as new elements, as a copy is: its identity cleared, so the element ids give it
// fresh ids attributed to its paster (DOCE-EDITING-1.5).

import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { clearIdentityAttrs } from '../model/schema/element-attributes.js';

// A node as a new copy: its own identity cleared, and its contributors' marks on its text removed.
function copyOf(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) {
    const marks = node.marks.filter((mark) => mark.type.name !== 'contributor');
    return marks.length === node.marks.length ? node : node.mark(marks);
  }
  return node.type.create(
    clearIdentityAttrs(node.type, node.attrs),
    copiesOf(node.content),
    node.marks,
  );
}

function copiesOf(fragment: Fragment): Fragment {
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node) => nodes.push(copyOf(node)));
  return Fragment.fromArray(nodes);
}

/**
 * Pasted content as new elements: every element's identity attributes that a copy clears are
 * cleared (DOCE-SCHEMA-2.3), and the contributor marks on its text removed, so the element ids give
 * the copy fresh ids and attribute it to its paster, and the original keeps its own. Content moved
 * by dragging it within the document is the same content, and keeps its identity.
 */
export function clearCopiedIdentity(slice: Slice): Slice {
  return new Slice(copiesOf(slice.content), slice.openStart, slice.openEnd);
}
