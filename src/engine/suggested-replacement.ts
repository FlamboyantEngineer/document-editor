// Replacing whole blocks while suggesting, as Select All then Delete or typing does: the blocks are
// suggested for deletion, each text block whole where its writer can be told, and the text blocks
// put in their place, before them, as an insertion of the same suggestion (DOCE-SUGGESTIONS-1.11).

import type { Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { isMissing } from '../utils/value-guards.js';
import { insertedBlock, markBlocksInserted } from './suggested-blocks.js';
import { cannotSuggestDeleting, hasKindAttrs, isWholeBlock } from './suggested-objects.js';
import { suggestDeletion, type Suggesting } from './suggestions.js';

interface Block {
  readonly node: ProseMirrorNode;
  readonly pos: number;
}

// The blocks of one parent a range covers, from its start to its end.
function blocksIn(doc: ProseMirrorNode, [from, to]: readonly [number, number]): Block[] {
  const blocks: Block[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    const whole = pos >= from && pos + node.nodeSize <= to;
    if (whole) blocks.push({ node, pos });
    return !whole;
  });
  return blocks;
}

/**
 * Whether a change puts closed text blocks in place of whole blocks of one parent, as replacing the
 * body of a page does.
 */
export function replacesWholeBlocks(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  slice: Slice,
): boolean {
  if (from >= to || slice.openStart || slice.openEnd || !slice.content.childCount) return false;
  const $from = doc.resolve(from);
  if ($from.parent.inlineContent || !$from.sameParent(doc.resolve(to))) return false;
  let textBlocks = true;
  slice.content.forEach((node) => {
    textBlocks &&= node.isTextblock && hasKindAttrs(node);
  });
  return textBlocks;
}

// The text blocks a range covers whole, in a list or a quote too, but not those of a block
// suggested whole, as a figure's caption.
function textBlocksIn(doc: ProseMirrorNode, [from, to]: readonly [number, number]): Block[] {
  const blocks: Block[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (isWholeBlock(node)) return false;
    if (!node.isTextblock) return true;
    if (pos >= from && pos + node.nodeSize <= to) blocks.push({ node, pos });
    return false;
  });
  return blocks;
}

// Where the new blocks go: at the start of the range, or at the start of the first page's content
// in it when the range starts at a page's structure, as an all-selection does.
function insertionPoint(doc: ProseMirrorNode, [from, to]: readonly [number, number]): number {
  const after = doc.resolve(from).nodeAfter;
  if (!after || after.type.isInGroup('block') || after.type.isInGroup('layout')) return from;
  let content: number | null = null;
  doc.nodesBetween(from, to, (node, pos) => {
    if (content === null && node.type.name === 'page_content') content = pos + 1;
    return content === null && !node.isTextblock;
  });
  return content ?? from;
}

const isOwnInserted = (node: ProseMirrorNode, author: string | null) =>
  node.attrs.suggestionSplitKind === 'insertion' && node.attrs.dataAuthor === author;

// Whether a text block is deleted whole, as a join deletes it: no suggested block already and no
// part of a block laid out across pages, whose text starts with the deletion just made, which
// names the block's deletion the writer's, as a shared room reads it.
// Whether a block or inline node holds another writer's pending insertion or deletion.
const othersMark = (node: ProseMirrorNode, author: string | null) =>
  node.marks.some(
    (mark) =>
      (mark.type.name === 'insertion' || mark.type.name === 'deletion') &&
      mark.attrs.dataAuthor !== author,
  );

// Whether a block the deletion `group` strikes whole in a range holds another writer's pending
// insertion or deletion.
function struckHoldsOthers(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  { group, author }: { readonly group: string; readonly author: string | null },
): boolean {
  let held = false;
  doc.nodesBetween(from, to, (node) => {
    if (held) return false;
    if (node.attrs.suggestionSplitKind !== 'deletion' || node.attrs.suggestionSplitId !== group)
      return true;
    node.descendants((child) => {
      held ||= othersMark(child, author);
      return !held;
    });
    return false;
  });
  return held;
}

const deletesWhole = (node: ProseMirrorNode, id: string) =>
  node.isTextblock &&
  hasKindAttrs(node) &&
  !node.attrs.suggestionSplitKind &&
  isMissing(node.attrs.splitPartIndex) &&
  Boolean(
    node.firstChild?.isText &&
    node.firstChild.marks.some((mark) => mark.type.name === 'deletion' && mark.attrs.dataId === id),
  );

/**
 * Suggests putting a slice's closed text blocks in place of the whole blocks from `from` to `to`
 * (`replacesWholeBlocks`): the writer's own suggested text blocks go outright; the rest is
 * suggested deleted as a deletion records it, each text block whole where its text starts with that
 * deletion, so accepting removes it, and figures, tables and layout sections as blocks; the slice's
 * blocks go before them as an insertion of the same suggestion. Blocks that cannot be deleted
 * whole, as a list or a code block, keep their place, their text suggested deleted. Returns the
 * caret, at the end of the inserted blocks, or null when the deletion cannot be suggested.
 */
export function suggestWholeBlocks(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  slice: Slice,
): number | null {
  const { tr, author } = suggesting;
  if (cannotSuggestDeleting(tr.doc, [from, to], author)) return null;
  const start = tr.steps.length;
  const own = blocksIn(tr.doc, [from, to]).filter(
    ({ node }) => node.isTextblock && isOwnInserted(node, author),
  );
  for (const { node, pos } of own.reverse()) tr.delete(pos, pos + node.nodeSize);
  let map = tr.mapping.slice(start);
  const range = [map.map(from, -1), map.map(to, 1)] as const;
  const deleting = tr.steps.length;
  const group = range[0] < range[1] ? suggestDeletion(suggesting, range) : null;
  map = tr.mapping.slice(deleting);
  const begin = map.map(range[0], -1);
  const id = group ?? suggesting.newId();
  const deleted = textBlocksIn(tr.doc, [begin, map.map(range[1], 1)]);
  if (group) {
    for (const { node, pos } of deleted) {
      if (!deletesWhole(node, group)) continue;
      tr.setNodeMarkup(pos, null, {
        ...node.attrs,
        suggestionSplitKind: 'deletion',
        suggestionSplitId: id,
      });
    }
  }
  const struck = [begin, map.map(range[1], 1)] as const;
  const at = insertionPoint(tr.doc, struck);
  // Blocks struck whole that hold other writers' suggestions are deleted beside the new blocks,
  // not replaced by them, which would ask the new blocks to copy those (DOCE-SUGGESTIONS-1.4).
  const inserting =
    group && struckHoldsOthers(tr.doc, struck, { group, author }) ? suggesting.newId() : id;
  const blocks: ProseMirrorNode[] = [];
  slice.content.forEach((node) => blocks.push(insertedBlock(suggesting, node, { id: inserting })));
  const size = blocks.reduce((sum, node) => sum + node.nodeSize, 0);
  tr.insert(at, blocks);
  markBlocksInserted(suggesting, [at, at + size], inserting);
  return at + size - 1;
}
