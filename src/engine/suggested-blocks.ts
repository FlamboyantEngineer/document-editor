// Suggested blocks: a block split as Enter does, suggested as the block deleted beside its two
// halves inserted, and whole blocks inserted (DOCE-SUGGESTIONS-1.4).

import type { Fragment, Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { addMarkInOrder } from '../model/index.js';
import { hasKindAttrs } from './suggested-objects.js';
import { inlineRuns, markInserted, markOf, type Suggesting } from './suggestions.js';

/** A copy of a block suggested as an insertion, without the original's id. */
export function insertedBlock(
  suggesting: Suggesting,
  node: ProseMirrorNode,
  { id, content = node.content }: { id: string; content?: Fragment },
): ProseMirrorNode {
  const attrs = {
    ...node.attrs,
    dataId: null,
    dataAuthor: suggesting.author,
    splitPartIndex: null,
    suggestionSplitKind: 'insertion',
    suggestionSplitId: id,
  };
  return node.type.create(attrs, content, node.marks);
}

/** Marks the inline content of every block in a range as inserted. */
export function markBlocksInserted(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  id: string,
) {
  for (const run of inlineRuns(suggesting.tr.doc, from, to)) {
    markInserted(suggesting, [run.from, run.to], id);
  }
}

// Whether text holds another writer's suggestion, which halves copying it would take as the
// splitter's own text, so deciding the split would decide it.
function holdsOthers(content: Fragment, author: string | null): boolean {
  let held = false;
  content.descendants((node) => {
    held ||= node.marks.some(
      (mark) =>
        (mark.type.name === 'insertion' || mark.type.name === 'deletion') &&
        mark.attrs.dataAuthor !== author,
    );
    return !held;
  });
  return held;
}

/**
 * Suggests splitting a text block at a position, as Enter does: at either end an empty block is
 * suggested before or after it; inside it, the block is suggested for deletion and its two halves
 * as insertions after it. Returns the caret's position, or null when it cannot be suggested, as
 * inside a block whose text holds another writer's suggestion, which the halves cannot copy.
 */
export function suggestSplit(suggesting: Suggesting, pos: number, slice: Slice): number | null {
  const { tr } = suggesting;
  const $pos = tr.doc.resolve(pos);
  const source = $pos.parent;
  const after = slice.content.lastChild;
  if (!source.isTextblock || !after || source.attrs.splitPartIndex != null) return null;
  const id = suggesting.newId();
  const start = $pos.before();
  const end = $pos.after();
  if ($pos.parentOffset === source.content.size) {
    if (!hasKindAttrs(after)) return null;
    tr.insert(end, insertedBlock(suggesting, after.type.create(after.attrs), { id }));
    return end + 1;
  }
  if (!hasKindAttrs(source)) return null;
  if ($pos.parentOffset === 0) {
    tr.insert(start, insertedBlock(suggesting, source.type.create(source.attrs), { id }));
    return start + 3;
  }
  if (holdsOthers(source.content, suggesting.author)) return null;
  const leading = insertedBlock(suggesting, source, {
    id,
    content: source.content.cut(0, $pos.parentOffset),
  });
  const trailing = insertedBlock(suggesting, hasKindAttrs(after) ? after : source, {
    id,
    content: source.content.cut($pos.parentOffset),
  });
  tr.setNodeMarkup(start, null, {
    ...source.attrs,
    suggestionSplitKind: 'deletion',
    suggestionSplitId: id,
  });
  addMarkInOrder(tr, { from: start + 1, to: end - 1 }, markOf(suggesting, suggesting.deletion, id));
  tr.insert(end, [leading, trailing]);
  markBlocksInserted(suggesting, [end, end + leading.nodeSize + trailing.nodeSize], id);
  return end + leading.nodeSize + 1;
}

/** Suggests inserting whole blocks at a block boundary. Null when one cannot record it. */
export function suggestBlocks(suggesting: Suggesting, pos: number, slice: Slice): number | null {
  if (slice.openStart || slice.openEnd) return null;
  const blocks: ProseMirrorNode[] = [];
  const id = suggesting.newId();
  let recordable = true;
  slice.content.forEach((node) => {
    if (!hasKindAttrs(node)) recordable = false;
    else blocks.push(insertedBlock(suggesting, node, { id }));
  });
  if (!recordable || !blocks.length) return null;
  const size = blocks.reduce((sum, node) => sum + node.nodeSize, 0);
  suggesting.tr.insert(pos, blocks);
  markBlocksInserted(suggesting, [pos, pos + size], id);
  return pos + size;
}

/** Whether a step splits one text block, as Enter does. */
export const isSplit = (slice: Slice) =>
  slice.openStart === 1 &&
  slice.openEnd === 1 &&
  slice.content.childCount === 2 &&
  slice.content.size === 4;
