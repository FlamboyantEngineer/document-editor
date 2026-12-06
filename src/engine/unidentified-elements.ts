// Whether a document needs its element ids repaired, read without making the repaired document:
// the walk stops at the first element `withElementIds` would give an id, or the first table whose
// columns it would name.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { ELEMENT_ID_PATTERN } from '../model/element-id.js';
import { getRegionKind, isStructureNode } from '../model/index.js';
import { namedColumns } from '../model/table-columns.js';
import { isString } from '../utils/value-guards.js';

/**
 * Whether `withElementIds` would change the document: an element without a valid id of its own
 * (none, malformed, or one an earlier element holds), or a table whose columns it would name.
 */
export function hasUnidentifiedElements(doc: ProseMirrorNode): boolean {
  const seen = new Set<string>();
  // `elements` is false inside the regions the pagination draws, which hold no stored elements
  // but may hold tables.
  const unidentified = (node: ProseMirrorNode, elements: boolean): boolean => {
    if (node.isTextblock && !elements) return false;
    if (node.type.spec.tableRole === 'table' && namedColumns(node) !== null) return true;
    if (node.isText) return false;
    const kind = getRegionKind(node);
    const inside = elements && (kind === null || kind === 'content');
    if (inside && !isStructureNode(node) && node.type.spec.unstored !== true && !ownId(node, seen))
      return true;
    for (let index = 0; index < node.childCount; index += 1)
      if (unidentified(node.child(index), inside)) return true;
    return false;
  };
  for (let index = 0; index < doc.childCount; index += 1)
    if (unidentified(doc.child(index), true)) return true;
  return false;
}

// Whether a node's id is valid and no earlier element holds it, which it then holds.
function ownId(node: ProseMirrorNode, seen: Set<string>): boolean {
  const id: unknown = node.attrs.dataId;
  if (!isString(id) || !ELEMENT_ID_PATTERN.test(id) || seen.has(id)) return false;
  seen.add(id);
  return true;
}
