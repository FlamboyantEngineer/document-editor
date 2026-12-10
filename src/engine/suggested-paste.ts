// Pasting paragraphs while suggesting (DOCE-SUGGESTIONS-1.12): more than one paragraph pasted into
// text is suggested as a split is, the pasted paragraphs between the halves, rather than refused.

import type {
  Attrs,
  Fragment,
  Node as ProseMirrorNode,
  ResolvedPos,
  Slice,
} from 'prosemirror-model';
import { canSplit } from 'prosemirror-transform';
import { isMissing, requireDefined } from '../utils/value-guards.js';
import { noteCopiedStep } from './provenance.js';
import { insertedBlock, isOwnInserted, isSplit, markBlocksInserted } from './suggested-blocks.js';
import { breakRecord, ownBreakTyping } from './suggested-breaks.js';
import { type Block, siblingBlocks } from './suggested-joins.js';
import { hasKindAttrs, inUnmarkedText } from './suggested-objects.js';
import { markInserted, suggestDeleting, type Suggesting } from './suggestions.js';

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
  const joined = requireDefined(
    atEnd ? nodes.shift() : nodes.pop(),
    '(atEnd ? nodes.shift() : nodes.pop())',
  );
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
  const first = requireDefined(blocks[0], 'blocks[0]');
  const last = requireDefined(blocks.at(-1), 'blocks.at(-1)');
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

// Pastes outright into a block the writer added by Enter and typed (`ownBreakTyping`): each block
// the paste adds after it records a break of the same suggestion, and all its text is inserted.
// Returns the caret, after the pasted text.
function pasteInOwnBreak(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { slice, id }: { slice: Slice; id: string },
): number | null {
  const { tr } = suggesting;
  const start = tr.steps.length;
  const block = tr.doc.resolve(from).before();
  const end = block + tr.doc.resolve(from).parent.nodeSize;
  tr.replace(from, to, slice);
  const map = tr.mapping.slice(start);
  const pasted = blocksBetween(tr.doc, block, map.map(end, 1));
  if (!pasted.every(({ node }) => 'suggestionBreak' in node.attrs)) return null;
  const record = breakRecord('insert', id, suggesting.author);
  for (const { node, pos } of pasted.slice(1))
    tr.setNodeMarkup(pos, null, {
      ...node.attrs,
      dataId: null,
      dataAuthor: suggesting.author,
      suggestionBreak: record,
    });
  markBlocksInserted(suggesting, [block, map.map(end, 1)], id);
  return map.map(to, 1);
}

// Whether pasted blocks can be suggested at a place: in text, not in an equation's source, which
// takes no suggestion marks.
const takesPastedBlocks = ($pos: ResolvedPos): boolean =>
  $pos.parent.isTextblock && !inUnmarkedText($pos.doc, $pos.pos);

/**
 * Suggests pasting blocks (`isBlocksPaste`) over the range from `from` to `to` in sibling text
 * blocks, copying no text (DOCE-SUGGESTIONS-1.12): at the end or the start of a block, the pasted
 * text joins it as an insertion beside inserted blocks; inside it, the block splits as a suggested
 * break with the pasted blocks between its halves (`pasteThroughBreak`); over a selection, the
 * selection is suggested for deletion and the paste goes where it ends. The writer's own suggested
 * blocks take the paste outright. Returns the caret, after the pasted text, or null when it cannot
 * be suggested: across blocks that are not siblings, where the deletion or the split cannot be, or
 * with a pasted block no suggestion can insert, or in an equation's source.
 */
export function suggestPaste(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  slice: Slice,
): number | null {
  const { tr, author } = suggesting;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if (!takesPastedBlocks($from) || !takesPastedBlocks($to)) return null;
  const blocks = siblingBlocks($from, $to);
  if (!blocks?.length) return null;
  if (blocks.every(({ node }) => isOwnInserted(node, author)))
    return pasteInOwn(suggesting, [from, to], { slice, blocks });
  const typed =
    blocks.length === 1 && blocks[0] ? ownBreakTyping(blocks[0].node, suggesting) : null;
  if (typed) return pasteInOwnBreak(suggesting, [from, to], { slice, id: typed });
  const edge =
    from === to && blocks.length === 1 ? pasteAtBlockEdge(suggesting, $from, slice) : undefined;
  if (edge !== undefined) return edge;
  if (from === to) return pasteThroughBreak(suggesting, from, slice);
  // Over a selection, the selection is suggested for deletion, as typing over it is, and the
  // paste goes where it ends.
  const start = tr.steps.length;
  if (suggestDeleting(suggesting, [from, to]) === null) return null;
  const at = tr.mapping.slice(start).map(to, 1);
  return suggestPaste(suggesting, [at, at], slice);
}

// A paste at the end or start of a block that is no suggested block, which joins it as an
// insertion beside inserted blocks; undefined anywhere else.
function pasteAtBlockEdge(
  suggesting: Suggesting,
  $at: ResolvedPos,
  slice: Slice,
): number | null | undefined {
  const node = $at.parent;
  if (node.attrs.suggestionSplitKind || !hasKindAttrs(node)) return undefined;
  const atEnd = $at.parentOffset === node.content.size;
  if (!atEnd && $at.parentOffset !== 0) return undefined;
  return pasteAtEdge(
    suggesting,
    { pos: $at.pos, block: { node, pos: $at.before() }, atEnd },
    slice,
  );
}

/**
 * Pastes blocks inside a text block as a split is suggested (DOCE-SUGGESTIONS-1.4), no text
 * copied: the block splits for real where the paste goes and the block after it records the
 * break; the first pasted text ends the first half and the last pasted text starts the second,
 * which takes the last pasted block's type as a paste made directly does, and the pasted blocks
 * between are inserted whole, all one suggestion. Returns the caret, after the pasted text.
 */
function pasteThroughBreak(suggesting: Suggesting, pos: number, slice: Slice): number | null {
  const { tr, author } = suggesting;
  const source = tr.doc.resolve(pos).parent;
  if (source.attrs.suggestionSplitKind || !isMissing(source.attrs.splitPartIndex)) return null;
  const nodes = childrenOf(slice.content);
  const first = requireDefined(nodes.shift(), 'nodes.shift()');
  const last = requireDefined(nodes.pop(), 'nodes.pop()');
  const id = suggesting.newId();
  const between = pastedBlocks(suggesting, nodes, id);
  if (!between || !('suggestionBreak' in source.attrs) || !('suggestionBreak' in last.attrs))
    return null;
  const after = { type: last.type, attrs: breakBlockAttrs(last, { id, author }) };
  if (!canSplit(tr.doc, pos, 1, [after])) return null;
  // The split moves the text after the paste into the new block; it writes none.
  noteCopiedStep(tr);
  tr.split(pos, 1, [after]);
  const size = between.reduce((sum, node) => sum + node.nodeSize, 0);
  // From the end, so each insert leaves the places before it.
  tr.insert(pos + 2, last.content);
  if (last.content.size) markInserted(suggesting, [pos + 2, pos + 2 + last.content.size], id);
  tr.insert(pos + 1, between);
  markBlocksInserted(suggesting, [pos + 1, pos + 1 + size], id);
  tr.insert(pos, first.content);
  if (first.content.size) markInserted(suggesting, [pos, pos + first.content.size], id);
  return pos + first.content.size + size + 2 + last.content.size;
}

// The attributes of the block a pasted break starts: the pasted block's, as a new element of the
// writer's that records the break and no other suggestion.
function breakBlockAttrs(
  node: ProseMirrorNode,
  { id, author }: { id: string; author: string | null },
) {
  const attrs = {
    ...node.attrs,
    dataId: null,
    dataAuthor: author,
    splitPartIndex: null,
    suggestionSplitKind: null,
    suggestionSplitId: null,
    suggestionBreak: breakRecord('insert', id, author),
  } satisfies Attrs;
  if ('suggestionFormat' in attrs) attrs.suggestionFormat = null;
  return attrs;
}
