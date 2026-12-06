// Whether a new editor document can hold other content than the one before it, read by node
// identity alone, so the writer's keys never measure the whole document (DOCE-SESSION-2.1).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { getRegionKind, isStructureNode } from '../model/index.js';

/**
 * Whether two documents certainly hold the same content: every stored block and footnote is the
 * same node, and the structure around them the same, whatever the page headers and footers hold. A change
 * ProseMirror made shares the nodes it did not touch, so this reads only the structure and the
 * blocks beside it. False means the content may differ and is measured when it is saved.
 */
export function sameStoredContent(one: ProseMirrorNode, other: ProseMirrorNode): boolean {
  if (one === other) return true;
  if (one.type !== other.type) return false;
  // Headers and footers hold nothing stored; footnote areas hold the footnotes' text.
  const kind = getRegionKind(one);
  if (kind === 'header' || kind === 'footer') return true;
  if (!isStructureNode(one) && one.type !== one.type.schema.topNodeType) return false;
  if (!one.sameMarkup(other) || one.childCount !== other.childCount) return false;
  for (let index = 0; index < one.childCount; index += 1)
    if (!sameStoredContent(one.child(index), other.child(index))) return false;
  return true;
}
