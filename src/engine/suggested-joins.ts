// Joining text blocks while suggesting, as Backspace at a block's start, Delete at its end or a
// deletion across blocks do: each text block after the first records the paragraph break before
// it as suggested taken away (`suggestionBreak`), and the text between is suggested deleted as any
// deletion is. Accepting joins the blocks; rejecting clears the records (DOCE-SUGGESTIONS-1.9).
// Nothing is copied. Objects, lists and quotes between the two text blocks go with them, as
// Select All deletes them (DOCE-SUGGESTIONS-1.14).

import type { Fragment, Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import type { Mapping } from 'prosemirror-transform';
import { isMissing } from '../utils/value-guards.js';
import { isOwnInserted } from './suggested-blocks.js';
import { breakOf, breakRecord, joinBreak, setBreak } from './suggested-breaks.js';
import { isContainer } from './suggested-containers.js';
import { hasKindAttrs, isWholeBlock } from './suggested-objects.js';
import type { Suggesting } from './suggestions.js';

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

// Whether a text block records the breaks before it and its text takes suggestion marks, as a
// paragraph's or a heading's, and it is no part of a block laid out across pages.
const takesBreak = (node: ProseMirrorNode | null | undefined): node is ProseMirrorNode =>
  Boolean(
    node?.isTextblock &&
    'suggestionBreak' in node.attrs &&
    !isWholeBlock(node) &&
    isMissing(node.attrs.splitPartIndex),
  );

// Whether a block holds a record another writer suggested on it: a block suggested whole, a
// suggested formatting or a suggested break, which joining it would decide unread.
function holdsOthersRecord(node: ProseMirrorNode, author: string | null): boolean {
  const record: unknown = node.attrs.suggestionFormat;
  const recordAuthor =
    record && typeof record === 'object' ? (record as { author?: unknown }).author : undefined;
  const pending = breakOf(node);
  return (
    (Boolean(node.attrs.suggestionSplitKind) && !isOwnInserted(node, author)) ||
    (recordAuthor !== undefined && recordAuthor !== author) ||
    (pending !== null && pending.author !== author)
  );
}

/** What a join does to the break before a text block: records it, joins outright, or keeps it. */
type BreakTaken = 'record' | 'join' | 'kept';

// What a join does to the break before a text block after its first, or null when it cannot be
// suggested: the writer's own suggested break or own suggested block joins outright, as Backspace
// after their Enter does; a break they already suggested taking away stays so.
function takenBreak(node: ProseMirrorNode, author: string | null): BreakTaken | null {
  if (!takesBreak(node) || holdsOthersRecord(node, author)) return null;
  if (isOwnInserted(node, author)) return 'join';
  const pending = breakOf(node);
  if (pending?.change === 'insert') return 'join';
  return pending?.change === 'delete' ? 'kept' : 'record';
}

// Whether a block between a join's two text blocks can go with them: a text block whose break can
// be taken away; an object no one suggested yet, which goes whole; or a list or a quote whose
// blocks hold no other writer's record, struck whole (DOCE-SUGGESTIONS-1.13).
function goesBetween(node: ProseMirrorNode, author: string | null): boolean {
  if (isWholeBlock(node)) return !node.attrs.suggestionSplitKind;
  if (node.isTextblock) return takenBreak(node, author) !== null;
  if (!isContainer(node)) return false;
  let goes = true;
  node.forEach((child) => {
    goes &&= isContainer(child)
      ? goesBetween(child, author)
      : !child.attrs.suggestionSplitKind && !holdsOthersRecord(child, author);
  });
  return goes;
}

/** The breaks a join takes away, which `applyJoin` applies once its text is suggested deleted. */
export interface JoinPlan {
  /** Text blocks after the first, by position before the change, and what happens to each. */
  readonly breaks: readonly { readonly pos: number; readonly taken: BreakTaken }[];
  /** Lists and quotes between, by position before the change, struck whole. */
  readonly containers: readonly number[];
  /** Where the caret goes when nothing is typed, before the change, or null as for a deletion. */
  readonly caret: number | null;
  /** The writer's own suggestion a break in or before the join belongs to, which it extends. */
  readonly extends: string | null;
}

// The plan for one whole empty text block a deletion takes away, as Backspace on an empty line
// does: it joins the text block before it, or, as the first of its parent, the one after joins it.
function emptyBlockPlan(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  { author, backward }: { author: string | null; backward: boolean },
): JoinPlan | null | undefined {
  const node = doc.nodeAt(from);
  if (!node?.isTextblock || node.content.size || to !== from + node.nodeSize) return undefined;
  const before = doc.resolve(from).nodeBefore;
  const after = doc.resolve(to).nodeAfter;
  const caret = backward && before ? from - 1 : to + 1;
  if (takesBreak(before)) {
    const taken = takenBreak(node, author);
    return taken ? { breaks: [{ pos: from, taken }], containers: [], caret, extends: null } : null;
  }
  if (!takesBreak(after) || !takesBreak(node) || holdsOthersRecord(node, author)) return null;
  if (node.attrs.suggestionSplitKind) return null;
  const taken = takenBreak(after, author);
  return taken ? { breaks: [{ pos: to, taken }], containers: [], caret, extends: null } : null;
}

/**
 * The breaks a deletion from `from` to `to`, which runs from one text block into a later sibling,
 * takes away: each text block after the first records the break before it suggested taken away,
 * and lists and quotes between are struck whole. Undefined when the range stays in one block, or
 * when it holds text across blocks that are not siblings, which a deletion records as it is; null
 * when the join cannot be suggested, as over a block another writer suggested, which joining it
 * would decide unread; a caret when the writer's own suggested blocks join outright.
 */
export function planJoin(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { inline, backward }: { inline: Fragment; backward: boolean },
): JoinPlan | number | null | undefined {
  const { tr, author } = suggesting;
  const empty = emptyBlockPlan(tr.doc, [from, to], { author, backward });
  if (empty !== undefined) return empty;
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
  return outright ?? siblingsPlan(blocks, author);
}

// The plan for a join of sibling blocks, or null when one of them cannot go: the first and last
// must be text blocks that take breaks, and each block between must go with them.
function siblingsPlan(blocks: readonly Block[], author: string | null): JoinPlan | null {
  const [first, ...rest] = blocks;
  const last = rest.at(-1);
  if (!takesBreak(first?.node) || first.node.attrs.suggestionSplitKind) return null;
  if (!takesBreak(last?.node) || !rest.slice(0, -1).every(({ node }) => goesBetween(node, author)))
    return null;
  const breaks: { pos: number; taken: BreakTaken }[] = [];
  for (const { node, pos } of rest) {
    if (!node.isTextblock || isWholeBlock(node)) continue;
    const taken = takenBreak(node, author);
    if (!taken) return null;
    breaks.push({ pos, taken });
  }
  const containers = rest.filter(({ node }) => isContainer(node)).map(({ pos }) => pos);
  const own = blocks.map(({ node }) => breakOf(node)).find((each) => each?.author === author);
  return { breaks, containers, caret: null, extends: own?.id ?? null };
}

/**
 * Applies a join's plan once its text is suggested deleted, `mapping` mapping positions from before
 * that: records each break taken away under the suggestion `id`, joins the writer's own suggested
 * breaks outright, and strikes the lists and quotes between whole.
 */
export function applyJoin(
  suggesting: Suggesting,
  plan: JoinPlan,
  { mapping, id }: { mapping: Mapping; id: string },
): void {
  const { tr } = suggesting;
  const record = breakRecord('delete', id, suggesting.author);
  const start = tr.steps.length;
  const now = (pos: number) => tr.mapping.slice(start).map(mapping.map(pos, 1), 1);
  for (const pos of plan.containers) strikeWhole(tr, now(pos), id);
  for (const { pos, taken } of [...plan.breaks].reverse()) {
    if (taken === 'record') setBreak(tr, now(pos), record);
    else if (taken === 'join') joinBreak(tr, now(pos));
  }
}

// Strikes the blocks of a list or a quote at `pos` under the suggestion, whole, as a block each;
// the deletion already struck their text. An empty text block goes with the others. None of it
// changes a position.
function strikeWhole(tr: Transaction, pos: number, id: string) {
  tr.doc.nodeAt(pos)?.forEach((child, offset) => {
    const at = pos + 1 + offset;
    if (isContainer(child)) strikeWhole(tr, at, id);
    else if (hasKindAttrs(child) && !child.attrs.suggestionSplitKind && child.content.size)
      tr.setNodeMarkup(at, null, {
        ...child.attrs,
        suggestionSplitKind: 'deletion',
        suggestionSplitId: id,
      });
  });
}

/**
 * Whether a range runs from one text block into a later sibling that holds a record another
 * writer suggested, so a join cannot be suggested over it (the reason `pending`).
 */
export function joinsOverOthersSuggestion(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  author: string | null,
): boolean {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if ($from.sameParent($to)) return false;
  const blocks = siblingBlocks($from, $to);
  return Boolean(blocks?.slice(1).some(({ node }) => holdsOthersRecord(node, author)));
}
