// Pasting paragraphs while suggesting (DOCE-SUGGESTIONS-1.12): more than one paragraph pasted into
// text is suggested as a split is, the pasted paragraphs between the halves, rather than refused.

import type { Fragment, Mark, Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { Transform } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/index.js';
import { noteCopiedStep } from './provenance.js';
import {
  insertedBlock,
  isOwnInserted,
  isSplit,
  markBlocksCopied,
  markBlocksInserted,
} from './suggested-blocks.js';
import { type Block, siblingBlocks } from './suggested-joins.js';
import { hasKindAttrs } from './suggested-objects.js';
import { inlineRuns, markInserted, markOf, type Suggesting } from './suggestions.js';

/**
 * Whether a change pastes more than one block into text: a slice open at both ends by one level,
 * whose first and last blocks join the text around it, as pasted paragraphs are, and not a split.
 */
export const isBlocksPaste = (slice: Slice): boolean =>
  slice.openStart === 1 &&
  slice.openEnd === 1 &&
  slice.content.childCount > 1 &&
  !isSplit(slice) &&
  Boolean(slice.content.firstChild?.isTextblock && slice.content.lastChild?.isTextblock);

// The pasted blocks as suggested blocks can hold them: each a block a suggestion can insert.
function pastedBlocks(suggesting: Suggesting, nodes: readonly ProseMirrorNode[], id: string) {
  return nodes.every(hasKindAttrs)
    ? nodes.map((node) => insertedBlock(suggesting, node, { id }))
    : null;
}

const childrenOf = (content: Fragment) =>
  Array.from({ length: content.childCount }, (_, index) => content.child(index));

// Whether a mark is a suggestion by another writer than the one suggesting.
const isOthers = (mark: Mark, author: string | null) =>
  (mark.type.name === 'insertion' || mark.type.name === 'deletion') &&
  mark.attrs.dataAuthor !== author;

// Pastes at the end or the start of a text block that is no suggested block: the first pasted
// text joins the block's end, or the last its start, as an insertion, and the other pasted blocks
// go after it, or before it, as inserted blocks of the same suggestion. Returns the caret.
function pasteAtEdge(
  suggesting: Suggesting,
  { pos, block, atEnd }: { pos: number; block: Block; atEnd: boolean },
  slice: Slice,
): number | null {
  const { tr } = suggesting;
  const id = suggesting.newId();
  const nodes = childrenOf(slice.content);
  const joined = (atEnd ? nodes.shift() : nodes.pop()) as ProseMirrorNode;
  const blocks = pastedBlocks(suggesting, nodes, id);
  if (!blocks) return null;
  const size = blocks.reduce((sum, node) => sum + node.nodeSize, 0);
  const text = joined.content;
  if (atEnd) {
    tr.insert(pos, text);
    if (text.size) markInserted(suggesting, [pos, pos + text.size], id);
    const after = block.pos + block.node.nodeSize + text.size;
    tr.insert(after, blocks);
    markBlocksInserted(suggesting, [after, after + size], id);
    return after + size - 1;
  }
  tr.insert(block.pos, blocks);
  markBlocksInserted(suggesting, [block.pos, block.pos + size], id);
  const at = pos + size;
  tr.insert(at, text);
  if (text.size) markInserted(suggesting, [at, at + text.size], id);
  return at + text.size;
}

// Whether a block can be struck by a paste, as a join strikes it (DOCE-SUGGESTIONS-1.9): a text
// block that is no suggested block and no part of a block laid out across pages, whose text starts
// with text no one suggested deleting, so the struck block names the writer.
const strikable = ({ node }: Block) =>
  node.isTextblock &&
  hasKindAttrs(node) &&
  !node.attrs.suggestionSplitKind &&
  node.attrs.splitPartIndex == null &&
  Boolean(node.firstChild?.isText) &&
  !node.firstChild?.marks.some((mark) => mark.type.name === 'deletion');

// The sibling blocks from the one at `from` to `to`.
function blocksBetween(doc: ProseMirrorNode, from: number, to: number): Block[] {
  const $from = doc.resolve(from);
  const blocks: Block[] = [];
  for (let index = $from.index(), pos = from; pos < to; index += 1) {
    const node = $from.parent.child(index);
    blocks.push({ node, pos });
    pos += node.nodeSize;
  }
  return blocks;
}

// Pastes into the writer's own suggested blocks outright, the pasted blocks joining their
// suggestion. Returns the caret, after the pasted text.
function pasteInOwn(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { slice, blocks }: { slice: Slice; blocks: readonly Block[] },
): number | null {
  const { tr } = suggesting;
  const first = blocks[0] as Block;
  const last = blocks.at(-1) as Block;
  const id = String(first.node.attrs.suggestionSplitId);
  const start = tr.steps.length;
  tr.replace(from, to, slice);
  const map = tr.mapping.slice(start);
  const end = map.map(last.pos + last.node.nodeSize, 1);
  const pasted = blocksBetween(tr.doc, first.pos, end);
  if (!pasted.every(({ node }) => hasKindAttrs(node))) return null;
  for (const { node, pos } of pasted)
    tr.setNodeMarkup(pos, null, insertedBlock(suggesting, node, { id }).attrs);
  markBlocksInserted(suggesting, [first.pos, end], id);
  return map.map(to, 1);
}

/**
 * Suggests pasting blocks (`isBlocksPaste`) over the range from `from` to `to` in sibling text
 * blocks, as a split is suggested (DOCE-SUGGESTIONS-1.4): at the end or the start of a block, the
 * pasted text joins it as an insertion beside inserted blocks; elsewhere the blocks the range
 * touches are struck and after them go the blocks the paste makes, as inserted blocks of the same
 * suggestion: the first block's text before the range and the first pasted text, the pasted blocks
 * between, and the last pasted text with the last block's text after the range. The text they keep
 * is copied with the suggestions it holds (`markBlocksCopied`), the pasted text is the writer's
 * insertion. The writer's own suggested blocks take the paste outright. Returns the caret, after
 * the pasted text, or null when it cannot be suggested: across blocks that are not siblings, in a
 * block suggested for deletion or by another writer, over another writer's suggestion, or with a
 * pasted block no suggestion can insert.
 */
export function suggestPaste(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  slice: Slice,
): number | null {
  const { tr, author } = suggesting;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if (!$from.parent.isTextblock || !$to.parent.isTextblock) return null;
  const blocks = siblingBlocks($from, $to);
  if (!blocks?.length) return null;
  if (blocks.every(({ node }) => isOwnInserted(node, author)))
    return pasteInOwn(suggesting, [from, to], { slice, blocks });
  const only = blocks.length === 1 && from === to ? blocks[0] : undefined;
  if (only && !only.node.attrs.suggestionSplitKind && hasKindAttrs(only.node)) {
    if ($from.parentOffset === only.node.content.size)
      return pasteAtEdge(suggesting, { pos: from, block: only, atEnd: true }, slice);
    if ($from.parentOffset === 0)
      return pasteAtEdge(suggesting, { pos: from, block: only, atEnd: false }, slice);
  }
  if (!blocks.every(strikable)) return null;
  if (inlineRuns(tr.doc, from, to).some((run) => run.marks.some((m) => isOthers(m, author))))
    return null;
  return strikeAndPaste(suggesting, [from, to], { slice, blocks });
}

// Strikes the blocks a paste touches and adds after them the blocks the paste makes of them.
function strikeAndPaste(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { slice, blocks }: { slice: Slice; blocks: readonly Block[] },
): number | null {
  const { tr } = suggesting;
  const first = blocks[0] as Block;
  const last = blocks.at(-1) as Block;
  const end = last.pos + last.node.nodeSize;
  // The blocks the paste makes, as the change made directly makes them.
  const made = new Transform(tr.doc).replace(from, to, slice);
  const result = made.doc.slice(first.pos, made.mapping.map(end, 1)).content;
  const id = suggesting.newId();
  const inserted = pastedBlocks(suggesting, childrenOf(result), id);
  if (!inserted) return null;
  for (const { node, pos } of blocks) {
    tr.setNodeMarkup(pos, null, {
      ...node.attrs,
      suggestionSplitKind: 'deletion',
      suggestionSplitId: id,
    });
    const range = { from: pos + 1, to: pos + node.nodeSize - 1 };
    if (range.from < range.to)
      addMarkInOrder(tr, range, markOf(suggesting, suggesting.deletion, id));
  }
  const size = inserted.reduce((sum, node) => sum + node.nodeSize, 0);
  // The blocks copy the struck text, which keeps its writers' contributor marks, as a split's
  // halves do; the pasted text between is inserted again in a step of its own, as the writer's.
  noteCopiedStep(tr);
  tr.insert(end, inserted);
  // The pasted text, between the first block's text before the range and the last's after it.
  const pastedFrom = end + 1 + tr.doc.resolve(from).parentOffset;
  const pastedTo = end + size - 1 - (last.node.content.size - tr.doc.resolve(to).parentOffset);
  if (pastedFrom < pastedTo) {
    const pasted = tr.doc.slice(pastedFrom, pastedTo);
    tr.delete(pastedFrom, pastedTo).replace(pastedFrom, pastedFrom, pasted);
  }
  markBlocksCopied(suggesting, [end, end + size], id);
  if (pastedFrom < pastedTo) markBlocksInserted(suggesting, [pastedFrom, pastedTo], id);
  return pastedTo;
}
