// Portable comment targets: where a thread's text is, by the element id of each text block it
// marks and offsets inside it, with the text, so a thread can be found again without its marks,
// as a shared room's commenters keep it, and a thread whose marks were lost can be anchored again.
// A text block's offsets count positions: each character as one, and each inline object as the
// positions it takes.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import type { CommentTarget, CommentTargetRange } from '../host/index.js';
import {
  commentAnchorByThread,
  commentAnchors,
  lostCommentThreads,
  placeCommentAnchors,
  type PlacedAnchor,
  placedCommentRanges,
} from './comment-anchors.js';
import { commentDraft, draftQuote } from './comment-draft.js';
import {
  anchorCommentRanges,
  type AnchorOptions,
  type CommentRange,
  type CommentState,
  listCommentAnchors,
  outOfHistory,
  removeCommentAnchor,
} from './comments.js';
import { withoutSplitCopies } from './split-copies.js';

/** Where a target was found: its ranges, and whether each was where the target said. */
export interface ResolvedTarget {
  readonly ranges: readonly CommentRange[];
  readonly exact: boolean;
}

/** A thread as the anchors need it: its id, state, scope and target. */
export interface AnchoredThread {
  readonly id: string;
  readonly state: CommentState;
  /** About part of the text (the default), or the whole document, which has no anchor. */
  readonly scope?: 'text' | 'document' | undefined;
  readonly target?: CommentTarget | null | undefined;
}

/** How a document's anchors and a list of threads agree, by thread id. */
export interface ThreadReconcileReport {
  /** Threads the document's marks anchor. */
  readonly anchored: string[];
  /** Threads without marks whose target is where it said. */
  readonly placed: string[];
  /** Threads without marks whose target was found elsewhere, by its text. */
  readonly reanchored: string[];
  /** Text threads with neither marks nor a target that can be found. */
  readonly orphaned: string[];
  /** Threads about the whole document, which are never orphaned. */
  readonly document: string[];
  /** Anchors in the document whose thread is not in the list. */
  readonly unknown: string[];
}

// The text of a text block with each position an inline object takes as one character, so
// offsets are positions: one for a picture or a mention, as many as an equation with its LaTeX
// inside takes.
function blockText(block: ProseMirrorNode): string {
  let text = '';
  block.forEach((child) => {
    text += child.isText ? (child.text ?? '') : '￼'.repeat(child.nodeSize);
  });
  return text;
}

/**
 * The portable target of a thread's anchor in an editor's document, with the anchor a pending
 * split copied into its halves read once, in the struck block; null when the document does not
 * anchor it, or a text block it marks has no element id.
 */
export function describeCommentTarget(state: EditorState, thread: string): CommentTarget | null {
  const anchor = commentAnchorByThread(state, thread);
  if (!anchor) return null;
  // A pending split's copies of the anchor, and a pending move's pasted copy, are read as
  // rejecting them leaves them.
  const ranges = rangesAsRejected(state.doc, withoutSplitCopies(state.doc, anchor.ranges));
  if (ranges === anchor.ranges) return targetOf(state.doc, ranges, anchor.text);
  const quote = ranges.map(({ from, to }) => state.doc.textBetween(from, to, ' ', '￼')).join(' ');
  return targetOf(state.doc, ranges, quote);
}

// Whether a suggestion inserts all of a range's text.
function isInserted(doc: ProseMirrorNode, { from, to }: CommentRange): boolean {
  let inserted = true;
  doc.nodesBetween(from, to, (node) => {
    if (node.isInline && !node.marks.some((mark) => mark.type.name === 'insertion')) {
      inserted = false;
    }
    return inserted;
  });
  return inserted;
}

// The ranges a thread's target describes: an anchor on text moved while suggesting stands both in
// the suggested deletion and in the suggested insertion (DOCE-COMMENTS-2.45), and until they are
// decided the target reads them as rejected, from the ranges no suggestion inserts.
function rangesAsRejected(
  doc: ProseMirrorNode,
  ranges: readonly CommentRange[],
): readonly CommentRange[] {
  const kept = ranges.filter((range) => !isInserted(doc, range));
  return kept.length > 0 && kept.length < ranges.length ? kept : ranges;
}

/**
 * The portable target of the thread being started (`startCommentDraft`), so the thread can be
 * stored with it; null without a draft, or when a text block it covers has no element id.
 */
export function describeDraftTarget(state: EditorState): CommentTarget | null {
  const draft = commentDraft(state);
  if (!draft) return null;
  return targetOf(state.doc, draft.ranges, draftQuote(state.doc, draft));
}

// A range cut at the edges of the text blocks it crosses, as a selection across blocks is.
function byTextBlock(doc: ProseMirrorNode, { from, to }: CommentRange): CommentRange[] {
  const parts: CommentRange[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    const start = Math.max(from, pos + 1);
    const end = Math.min(to, pos + 1 + node.content.size);
    if (start < end) parts.push({ from: start, to: end });
    return false;
  });
  return parts;
}

// A text block's element id: its own, or a footnote's text, which has none, by its footnote's id.
function elementOf(block: ProseMirrorNode): string | null {
  const id: unknown = block.attrs.dataId;
  if (typeof id === 'string' && id) return id;
  const footnote: unknown = block.type.name === 'footnote_entry' ? block.attrs.footnoteId : null;
  return typeof footnote === 'string' && footnote ? footnote : null;
}

// The target of ranges, each cut to the text blocks it covers, every one with an element id.
function targetOf(
  doc: ProseMirrorNode,
  found: readonly CommentRange[],
  quote: string,
): CommentTarget | null {
  const ranges: CommentTargetRange[] = [];
  for (const { from, to } of found.flatMap((range) => byTextBlock(doc, range))) {
    const $from = doc.resolve(from);
    const element = elementOf($from.parent);
    if (!element) return null;
    const start = $from.parentOffset;
    ranges.push({
      element,
      start,
      end: start + to - from,
      text: blockText($from.parent).slice(start, start + to - from),
    });
  }
  return ranges.length ? { ranges, quote } : null;
}

// The text blocks of a document by element id, found in one walk; a footnote's text by its
// footnote's id only where no block has that id of its own.
function blocksById(doc: ProseMirrorNode) {
  const blocks = new Map<string, { node: ProseMirrorNode; start: number }>();
  const footnotes = new Map<string, { node: ProseMirrorNode; start: number }>();
  doc.descendants((node, pos) => {
    const id = node.isTextblock ? elementOf(node) : null;
    const into = node.attrs.dataId === id ? blocks : footnotes;
    if (id && !into.has(id)) into.set(id, { node, start: pos + 1 });
    return !node.isTextblock;
  });
  for (const [id, block] of footnotes) if (!blocks.has(id)) blocks.set(id, block);
  return blocks;
}

// A letter or a digit of any script, which a word is made of.
const wordCharacter = /[\p{L}\p{N}\p{M}]/u;

// Whether a text found in a block's text at an offset stands as whole words there: where the text
// begins or ends with a letter, the block's text does not go on with another.
function isWholeWords(text: string, value: string, at: number): boolean {
  const joins = (inside: string | undefined, outside: string | undefined) =>
    inside !== undefined &&
    outside !== undefined &&
    wordCharacter.test(inside) &&
    wordCharacter.test(outside);
  return !joins(value.at(0), text[at - 1]) && !joins(value.at(-1), text[at + value.length]);
}

// The offsets of a text in a block's text where it stands as whole words.
function* wholeWordsIn(text: string, value: string): Generator<number> {
  for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
    if (isWholeWords(text, value, at)) yield at;
  }
}

// The occurrence of a text as whole words in a block's text nearest an offset, or -1.
function nearest(text: string, value: string, near: number): number {
  let best = -1;
  for (const at of wholeWordsIn(text, value)) {
    if (best < 0 || Math.abs(at - near) < Math.abs(best - near)) best = at;
  }
  return best;
}

type Blocks = ReturnType<typeof blocksById>;

// A target range in its element: at its offsets when its text is there, else its text nearest as
// whole words.
function resolveRange(blocks: Blocks, range: CommentTargetRange) {
  const block = blocks.get(range.element);
  if (!block || !range.text) return null;
  const text = blockText(block.node);
  if (text.slice(range.start, range.end) === range.text) {
    return { from: block.start + range.start, to: block.start + range.end, exact: true };
  }
  const at = nearest(text, range.text, range.start);
  if (at < 0) return null;
  return { from: block.start + at, to: block.start + at + range.text.length, exact: false };
}

// The quote's first occurrence as whole words inside one text block of a document: in the
// target's own elements first, in their order, then in any other.
function findQuote(blocks: Blocks, target: CommentTarget): CommentRange | null {
  const { quote } = target;
  if (!quote.trim()) return null;
  const own = target.ranges.flatMap(({ element }) => blocks.get(element) ?? []);
  for (const { node, start } of new Set([...own, ...blocks.values()])) {
    const at = wholeWordsIn(blockText(node), quote).next();
    if (!at.done) return { from: start + at.value, to: start + at.value + quote.length };
  }
  return null;
}

// A target without ranges is a thread whose text was deleted: it keeps its quote and places
// nowhere (DOCE-COMMENTS-2.44).
function resolveIn(blocks: Blocks, target: CommentTarget): ResolvedTarget | null {
  if (target.ranges.length === 0) return null;
  const found = target.ranges.map((range) => resolveRange(blocks, range));
  if (found.every((range) => range !== null)) {
    return {
      ranges: found.map(({ from, to }) => ({ from, to })).sort((a, b) => a.from - b.from),
      exact: found.every((range) => range.exact),
    };
  }
  const quoted = findQuote(blocks, target);
  return quoted ? { ranges: [quoted], exact: false } : null;
}

/**
 * Finds a target in a document: each range at its offsets in its element when its text is still
 * there, else its text nearest them as whole words in that element, else the quote as whole words
 * in one text block, its own elements first; null when none is found or the target has no ranges.
 */
export function resolveCommentTarget(
  doc: ProseMirrorNode,
  target: CommentTarget,
): ResolvedTarget | null {
  return resolveIn(blocksById(doc), target);
}

/**
 * Anchors a thread again where its target is found, replacing any marks it has; refused when the
 * target is not found.
 */
export function reanchorThread(
  thread: string,
  target: CommentTarget,
  options: AnchorOptions = {},
): Command {
  return (state, dispatch) => {
    const found = resolveCommentTarget(state.doc, target);
    if (!found) return false;
    let tr = state.tr;
    removeCommentAnchor(thread)(state, (removed) => (tr = removed));
    if (!anchorCommentRanges(tr, { thread, ranges: found.ranges }, options)) return false;
    dispatch?.(outOfHistory(tr));
    return true;
  };
}

/**
 * How a document's anchors and a list of threads agree: which threads its marks anchor, which
 * their targets place, exactly or found again by their text, which are orphaned, which are about
 * the whole document, and which anchors name no listed thread.
 */
export function reconcileThreads(
  doc: ProseMirrorNode,
  threads: readonly AnchoredThread[],
): ThreadReconcileReport {
  const marked = new Set(listCommentAnchors(doc).map((anchor) => anchor.thread));
  const report: ThreadReconcileReport = {
    anchored: [],
    placed: [],
    reanchored: [],
    orphaned: [],
    document: [],
    unknown: [],
  };
  const blocks = blocksById(doc);
  for (const thread of threads) {
    if (thread.scope === 'document') report.document.push(thread.id);
    else if (marked.has(thread.id)) report.anchored.push(thread.id);
    else {
      const found = thread.target ? resolveIn(blocks, thread.target) : null;
      const kind = !found ? 'orphaned' : found.exact ? 'placed' : 'reanchored';
      report[kind].push(thread.id);
    }
  }
  const listed = new Set(threads.map((thread) => thread.id));
  report.unknown.push(...[...marked].filter((thread) => !listed.has(thread)));
  return report;
}

// Whether a thread is one placed by its target: about part of the text, with a target.
const isPlaceable = (thread: AnchoredThread) => thread.scope !== 'document' && !!thread.target;

/**
 * Places the anchors of the listed text threads that no mark anchors, drawn and listed like marked
 * anchors without changing the document, as when the reader may write only a shared room's
 * comments: a thread placed before keeps its place, which edits have moved with the text since,
 * and any other is placed where its target is found. Threads no longer listed are dropped.
 */
export function anchorThreads(threads: readonly AnchoredThread[]): Command {
  return (state, dispatch) => {
    const marked = new Set(listCommentAnchors(state.doc).map((anchor) => anchor.thread));
    const lost = lostCommentThreads(state);
    const before = placedCommentRanges(state);
    let blocks: Blocks | null = null;
    const placed = new Map<string, PlacedAnchor>();
    for (const thread of threads) {
      if (!isPlaceable(thread) || marked.has(thread.id) || lost.has(thread.id)) continue;
      if (!thread.target) continue;
      const kept = before.get(thread.id);
      blocks ??= kept ? null : blocksById(state.doc);
      const ranges = kept ?? (blocks && resolveIn(blocks, thread.target)?.ranges);
      if (ranges) placed.set(thread.id, { state: thread.state, ranges });
    }
    dispatch?.(placeCommentAnchors(state.tr, placed));
    return true;
  };
}

/**
 * The listed text threads with a target that the document anchors neither by a mark nor by a
 * placed anchor, such as those a replaced document lost: `anchorThreads` places them again.
 */
export function unplacedThreads(state: EditorState, threads: readonly AnchoredThread[]): string[] {
  const anchored = new Set(commentAnchors(state).map((anchor) => anchor.thread));
  const lost = lostCommentThreads(state);
  return threads
    .filter((thread) => isPlaceable(thread) && !anchored.has(thread.id) && !lost.has(thread.id))
    .map(({ id }) => id);
}
