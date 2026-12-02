// Joining text blocks while suggesting, as Backspace at a block's start, Delete at its end or a
// deletion across blocks do: the blocks are suggested for deletion and the joined block after them
// as an insertion, as a split is suggested the other way round (DOCE-SUGGESTIONS-1.9).

import type { Fragment, Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { addMarkInOrder } from '../model/index.js';
import { noteCopiedStep } from './provenance.js';
import { insertedBlock, isOwnInserted, markBlocksInserted } from './suggested-blocks.js';
import { hasKindAttrs } from './suggested-objects.js';
import { markOf, type Suggesting } from './suggestions.js';

export interface Block {
  readonly node: ProseMirrorNode;
  readonly pos: number;
}

// The blocks from the one holding `$from` to the one holding `$to`, when they are siblings: null
// when the two lie in different parents, as a list item and the paragraph after its list do.
export function siblingBlocks($from: ResolvedPos, $to: ResolvedPos): Block[] | null {
  const depth = $from.depth;
  if (depth < 1 || $to.depth !== depth || $from.start(depth - 1) !== $to.start(depth - 1))
    return null;
  const blocks: Block[] = [];
  let pos = $from.before(depth);
  const parent = $from.node(depth - 1);
  for (let index = $from.index(depth - 1); index <= $to.index(depth - 1); index += 1) {
    const node = parent.child(index);
    blocks.push({ node, pos });
    pos += node.nodeSize;
  }
  return blocks;
}

// Whether a range holds inline content or a whole block, rather than only the ends of blocks.
function holdsContent(doc: ProseMirrorNode, [from, to]: readonly [number, number]): boolean {
  let held = false;
  doc.nodesBetween(from, to, (node, pos) => {
    held ||= node.isInline || (pos >= from && pos + node.nodeSize <= to);
    return !held;
  });
  return held;
}

// Whether a range is one whole empty text block that is no suggested block, as Backspace after an
// empty line deletes.
function isEmptyBlock(doc: ProseMirrorNode, [from, to]: readonly [number, number]): boolean {
  const node = doc.nodeAt(from);
  return Boolean(
    node?.isTextblock &&
    !node.content.size &&
    !node.attrs.suggestionSplitKind &&
    to === from + node.nodeSize,
  );
}

// Whether a block is the writer's own suggested insertion, which joins outright.
const ownInserted = ({ node }: Block, author: string | null) => isOwnInserted(node, author);

// Removes the writer's own empty suggested blocks a join takes away, as Backspace after Enter
// does, when one other block is left and nothing is typed. Returns the caret: where the join
// began when the block left is the first, at the start of the block left otherwise; or null.
function removeOwnEmpty(
  suggesting: Suggesting,
  blocks: readonly Block[],
  { from, inline }: { from: number; inline: Fragment },
): number | null {
  const own = blocks.filter(
    (block) => ownInserted(block, suggesting.author) && !block.node.content.size,
  );
  const kept = blocks.filter((block) => !own.includes(block));
  if (!own.length || kept.length !== 1 || inline.size) return null;
  for (const { node, pos } of [...own].reverse()) suggesting.tr.delete(pos, pos + node.nodeSize);
  return kept[0] === blocks[0] ? from : (blocks[0]?.pos ?? 0) + 1;
}

// Whether a block can be suggested deleted and joined: a text block that is no suggested block
// already and no part of a block laid out across pages, whose text starts with text no one
// suggested deleting, so the block's deletion is the writer's, as a shared room reads it (the
// writer of the block's first deletion mark).
const joinable = ({ node }: Block) =>
  node.isTextblock &&
  hasKindAttrs(node) &&
  !node.attrs.suggestionSplitKind &&
  node.attrs.splitPartIndex == null &&
  Boolean(node.firstChild?.isText) &&
  !node.firstChild?.marks.some((mark) => mark.type.name === 'deletion');

// Whether the joined text holds no suggestion but the writer's own insertions: another writer's
// suggestion or a pending deletion cannot be copied into the joined block, whose text is all the
// writer's insertion.
function copiesCleanly(content: Fragment, author: string | null): boolean {
  let clean = true;
  content.descendants((node) => {
    clean &&= !node.marks.some(
      (mark) =>
        mark.type.name === 'deletion' ||
        (mark.type.name === 'insertion' && mark.attrs.dataAuthor !== author),
    );
    return clean;
  });
  return clean;
}

/**
 * Suggests replacing the range from `from` to `to`, which runs from one text block into a later
 * one, with `inline`: the blocks it touches are suggested for deletion, whole, and after them the
 * block they join into, the first block's type with the text before `from`, `inline` and the text
 * after `to`, as an insertion of the same suggestion. Accepting keeps the joined block, which takes
 * the first block's element (`keepSuggestedBlock`); rejecting keeps the blocks. The writer's own
 * suggested blocks join outright, and joining one with other blocks extends its suggestion: they
 * are struck under its id and the joined block replaces it. Returns the caret, after `inline` in the joined block; null when
 * the join cannot be suggested, as across a list item or a block already suggested, of a block
 * with no text, which a shared room could not tell as the writer's, or when the joined text holds
 * another suggestion;
 * undefined when the range stays in one block, or when it holds text or objects across blocks that
 * are not siblings, which a deletion records as it is.
 */
export function suggestJoin(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  inline: Fragment,
): number | null | undefined {
  const { tr, author } = suggesting;
  // An empty block's deletion names no writer, so it cannot be suggested.
  if (isEmptyBlock(tr.doc, [from, to])) return null;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  if ($from.sameParent($to)) return undefined;
  const blocks = siblingBlocks($from, $to);
  if (!blocks) return holdsContent(tr.doc, [from, to]) ? undefined : null;
  if (blocks.every((block) => ownInserted(block, author))) {
    tr.replaceWith(from, to, inline);
    return from + inline.size;
  }
  const outright = removeOwnEmpty(suggesting, blocks, { from, inline });
  if (outright !== null) return outright;
  const content = joinedContent(blocks, { $from, $to, inline });
  const id = joinId(suggesting, blocks);
  if (id === null || !content || !copiesCleanly(content, author)) return null;
  return strikeAndJoin(suggesting, blocks, { id, content }) + $from.parentOffset + inline.size;
}

// The text of the block the blocks join into: the first block's before the range, `inline`, and
// the last block's after it; null when the first block's type cannot hold it.
function joinedContent(
  blocks: readonly Block[],
  { $from, $to, inline }: { $from: ResolvedPos; $to: ResolvedPos; inline: Fragment },
): Fragment | null {
  const first = blocks[0]?.node;
  const last = blocks.at(-1)?.node;
  if (!first || !last) return null;
  const content = first.content
    .cut(0, $from.parentOffset)
    .append(inline)
    .append(last.content.cut($to.parentOffset));
  return first.type.validContent(content) ? content : null;
}

// Strikes the blocks under the suggestion and adds the block they join into after them; the
// writer's own suggested blocks among them go, the first one's attributes kept on the joined
// block. Returns where the joined block's content starts.
function strikeAndJoin(
  suggesting: Suggesting,
  blocks: readonly Block[],
  { id, content }: { id: string; content: Fragment },
): number {
  const { tr, author } = suggesting;
  const first = blocks[0] as Block;
  const last = blocks.at(-1) as Block;
  const end = last.pos + last.node.nodeSize;
  const joined = ownInserted(first, author)
    ? first.node.type.create(first.node.attrs, content, first.node.marks)
    : insertedBlock(suggesting, first.node, { id, content });
  noteCopiedStep(tr);
  tr.insert(end, joined);
  markBlocksInserted(suggesting, [end, end + joined.nodeSize], id);
  const start = tr.steps.length;
  for (const { node, pos } of [...blocks].reverse()) {
    if (ownInserted({ node, pos }, author)) {
      tr.delete(pos, pos + node.nodeSize);
      continue;
    }
    tr.setNodeMarkup(pos, null, {
      ...node.attrs,
      suggestionSplitKind: 'deletion',
      suggestionSplitId: id,
    });
    const range = { from: pos + 1, to: pos + node.nodeSize - 1 };
    if (range.from < range.to)
      addMarkInOrder(tr, range, markOf(suggesting, suggesting.deletion, id));
  }
  return tr.mapping.slice(start).map(end) + 1;
}

// The suggestion a join records: the one the writer's own suggested blocks among the blocks belong
// to, which the join extends, or a new one. Null when the blocks cannot be joined: when the
// writer's own blocks belong to different suggestions, or another block is not joinable.
function joinId(suggesting: Suggesting, blocks: readonly Block[]): string | null {
  const own = blocks.filter((block) => ownInserted(block, suggesting.author));
  const ids = new Set(own.map(({ node }) => String(node.attrs.suggestionSplitId)));
  const others = blocks.filter((block) => !own.includes(block));
  if (ids.size > 1 || !others.every(joinable)) return null;
  return [...ids][0] ?? suggesting.newId();
}
