// The comment anchors of a document, kept as an index that follows each change instead of walking
// the document: a change rescans only the text blocks it touches, so typing walks one block, and
// the margin, the panel and the handle read the anchors from the index. The anchor holding the
// caret is drawn active (`data-comment-active`).

import type { Mark, Node as ProseMirrorNode, ResolvedPos } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AttrStep,
  DocAttrStep,
  RemoveMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { changedRanges, stepSpan } from '../utils/changed-ranges.js';
import { isString } from '../utils/value-guards.js';
import { keepCommentsTyped } from './comment-typing.js';
import {
  type CommentAnchor,
  type CommentRange,
  type CommentState,
  commentStateOf,
  compareAnchors,
  listCommentAnchors,
} from './comments.js';
import {
  type AnchorStretch,
  type AnchorStretches,
  type LostAnchor,
  updateLostAnchors,
  withoutPlaced,
} from './lost-comment-anchors.js';

// One stretch of an anchor, with its text and the state its mark gives.
type IndexedRange = AnchorStretch;

/** The anchors by thread, each with its stretches in reading order. */
type AnchorIndex = AnchorStretches;

// The anchors `placeAnchors` sets on a transaction.
const placedIn = <V>(meta: V): AnchorIndex | undefined => (meta instanceof Map ? meta : undefined);

// How many text blocks a change may touch before the index is built again from the document.
const rescanLimit = 64;

// A deleted thread's mark is a record of it, not an anchor.
const isAnchorMark = (mark: Mark) =>
  mark.type.name === 'comment_highlight' &&
  isString(mark.attrs.commentId) &&
  commentStateOf(mark) !== 'deleted';

// Adds the stretches a text block's anchor marks cover to the index, joining runs that continue;
// returns the threads it added to.
function scanBlock(
  index: Map<string, IndexedRange[]>,
  block: ProseMirrorNode,
  start: number,
): Set<string> {
  const found = new Set<string>();
  block.forEach((child, offset) => {
    const from = start + offset;
    const to = from + child.nodeSize;
    for (const mark of child.marks) {
      if (!isAnchorMark(mark)) continue;
      const thread = String(mark.attrs.commentId);
      const ranges = index.get(thread) ?? [];
      const last = ranges.at(-1);
      const text = child.text ?? '';
      if (last?.to === from) ranges[ranges.length - 1] = { ...last, to, text: last.text + text };
      else ranges.push({ from, to, text, state: commentStateOf(mark) });
      index.set(thread, ranges);
      found.add(thread);
    }
  });
  return found;
}

// The text blocks a range of a document touches, by the position their content starts at.
function blocksIn(doc: ProseMirrorNode, { from, to }: CommentRange): Map<number, ProseMirrorNode> {
  const blocks = new Map<number, ProseMirrorNode>();
  const [$from, $to] = [doc.resolve(from), doc.resolve(to)];
  for (const $pos of [$from, $to]) {
    if ($pos.parent.isTextblock) blocks.set($pos.start(), $pos.parent);
  }
  if (from < to && !($from.parent.isTextblock && $from.sameParent($to))) {
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.isTextblock) blocks.set(pos + 1, node);
      return !node.isTextblock && !node.isLeaf;
    });
  }
  return blocks;
}

function buildIndex(doc: ProseMirrorNode): AnchorIndex {
  const index = new Map<string, IndexedRange[]>();
  doc.descendants((node, pos) => {
    if (node.isTextblock) scanBlock(index, node, pos + 1);
    return !node.isTextblock;
  });
  return index;
}

// The steps whose changes the index follows; any other rebuilds it.
const KNOWN_STEPS = [
  AttrStep,
  DocAttrStep,
  AddMarkStep,
  RemoveMarkStep,
  ReplaceStep,
  ReplaceAroundStep,
];
const isKnown = (step: Step) => KNOWN_STEPS.some((type) => step instanceof type);

// The index after a change: every stretch mapped, and the blocks the change touched scanned again.
function updateIndex(index: AnchorIndex, tr: Transaction): AnchorIndex {
  if (!tr.steps.every(isKnown)) return buildIndex(tr.doc);
  const touched = changedRanges([tr], stepSpan);
  const blocks = new Map<number, ProseMirrorNode>();
  // A change over much of the document, such as replacing it or marking it all, is as quick to
  // scan whole; known once that many blocks are found, before each of its ranges is resolved.
  for (const range of touched) {
    for (const [at, block] of blocksIn(tr.doc, range)) blocks.set(at, block);
    if (blocks.size > rescanLimit) return buildIndex(tr.doc);
  }
  // A stretch in a scanned block, or one a change spread over several blocks, is scanned again.
  const scanned = [...blocks].map(([at, block]) => ({ from: at, to: at + block.content.size }));
  const next = new Map<string, IndexedRange[]>();
  for (const [thread, ranges] of index) {
    const kept = keptRanges(ranges, tr, scanned);
    if (kept.length > 0) next.set(thread, kept);
  }
  const rescanned = [...blocks].flatMap(([at, block]) => [...scanBlock(next, block, at)]);
  for (const thread of new Set(rescanned)) next.get(thread)?.sort((a, b) => a.from - b.from);
  return next;
}

// A thread's stretches after a change, mapped, without those it emptied or that are scanned again;
// each stretch the change left in place kept as it was.
function keptRanges(
  ranges: readonly IndexedRange[],
  tr: Transaction,
  scanned: readonly CommentRange[],
): IndexedRange[] {
  return ranges.flatMap((range) => {
    const from = tr.mapping.map(range.from, 1);
    const to = tr.mapping.map(range.to, -1);
    const mapped = from === range.from && to === range.to ? range : { ...range, from, to };
    const rescanned = scanned.some((block) => from <= block.to && to >= block.from);
    return from < to && !rescanned ? [mapped] : [];
  });
}

// The marked anchors, the anchors placed by threads' targets where no mark anchors them, and the
// anchors an edit took away (`lostCommentThreads`).
interface AnchorsState {
  readonly marks: AnchorIndex;
  readonly placed: AnchorIndex;
  readonly lost: ReadonlyMap<string, LostAnchor>;
}

const anchorsKey = new PluginKey<AnchorsState>('comment-anchors');

/** A thread's anchor placed by its target: its state and its ranges. */
export interface PlacedAnchor {
  readonly state: CommentState;
  readonly ranges: readonly CommentRange[];
}

// The placed anchors after a change: mapped, their text read again, and those a mark now anchors
// or the change emptied dropped.
function updatePlaced(placed: AnchorIndex, marks: AnchorIndex, tr: Transaction): AnchorIndex {
  const next = new Map<string, IndexedRange[]>();
  for (const [thread, ranges] of placed) {
    if (marks.has(thread)) continue;
    const kept = ranges
      .map((range) => ({
        ...range,
        from: tr.mapping.map(range.from, 1),
        to: tr.mapping.map(range.to, -1),
      }))
      .filter((range) => range.from < range.to)
      .map((range) => ({ ...range, text: tr.doc.textBetween(range.from, range.to, ' ', ' ') }));
    if (kept.length > 0) next.set(thread, kept);
  }
  return next;
}

/**
 * Places the anchors of threads that no mark anchors, as a shared room's commenters keep them, by
 * thread; they are drawn and listed like marked anchors and follow the text, but are not stored.
 */
export function placeCommentAnchors(
  tr: Transaction,
  anchors: ReadonlyMap<string, PlacedAnchor>,
): Transaction {
  const placed = new Map<string, IndexedRange[]>();
  for (const [thread, { state, ranges }] of anchors) {
    const sorted = ranges
      .filter(({ from, to }) => from < to)
      .map(({ from, to }) => ({ from, to, state, text: tr.doc.textBetween(from, to, ' ', ' ') }))
      .sort((a, b) => a.from - b.from);
    if (sorted.length > 0) placed.set(thread, sorted);
  }
  return tr.setMeta(anchorsKey, placed);
}

function applyAnchors(tr: Transaction, value: AnchorsState): AnchorsState {
  const given = placedIn(tr.getMeta(anchorsKey));
  if (!tr.docChanged) {
    return given ? { ...value, placed: given, lost: withoutPlaced(value.lost, given) } : value;
  }
  const marks = updateIndex(value.marks, tr);
  const placed = updatePlaced(given ?? value.placed, marks, tr);
  const kept = given ? updatePlaced(value.placed, marks, tr) : placed;
  const { lost, restored } = updateLostAnchors(
    value.lost,
    { before: value, after: { marks, placed: kept } },
    tr,
  );
  if (restored.size === 0) return { marks, placed, lost: withoutPlaced(lost, placed) };
  return { marks, placed: new Map([...placed, ...restored]), lost };
}

const listed = new WeakMap<AnchorsState, CommentAnchor[]>();

function indexedAnchor(thread: string, ranges: readonly IndexedRange[]): CommentAnchor {
  return {
    thread,
    state: ranges[0]?.state ?? 'open',
    from: ranges[0]?.from ?? 0,
    to: ranges.at(-1)?.to ?? 0,
    ranges: ranges.map(({ from, to }) => ({ from, to })),
    text: ranges.map((range) => range.text).join(' '),
  };
}

function listOf(value: AnchorsState): CommentAnchor[] {
  const known = listed.get(value);
  if (known) return known;
  const placed = [...value.placed].filter(([thread]) => !value.marks.has(thread));
  const anchors = [...value.marks, ...placed].map(([thread, ranges]) =>
    indexedAnchor(thread, ranges),
  );
  anchors.sort(compareAnchors);
  listed.set(value, anchors);
  return anchors;
}

/**
 * The comment anchors of an editor's document in reading order, one per thread, as
 * `listCommentAnchors` gives them, with the placed anchors: from the index when the editor keeps
 * one, else by walking the document.
 */
export function getCommentAnchors(state: EditorState): CommentAnchor[] {
  const value = anchorsKey.getState(state);
  return value ? listOf(value) : listCommentAnchors(state.doc);
}

// Without the plugin every anchor comes from marks in the immutable document.
const unindexed = new WeakMap<ProseMirrorNode, ReadonlyMap<string, CommentAnchor>>();

/** Looks up one thread without building or searching the list of anchors in reading order. */
export function commentAnchorByThread(state: EditorState, thread: string): CommentAnchor | null {
  const value = anchorsKey.getState(state);
  if (value) {
    const ranges = value.marks.get(thread) ?? value.placed.get(thread);
    return ranges ? indexedAnchor(thread, ranges) : null;
  }
  let byThread = unindexed.get(state.doc);
  if (!byThread) {
    byThread = new Map(listCommentAnchors(state.doc).map((anchor) => [anchor.thread, anchor]));
    unindexed.set(state.doc, byThread);
  }
  return byThread.get(thread) ?? null;
}

/**
 * The threads whose last anchor an edit, by the reader or another writer, took away and nothing has
 * anchored again (DOCE-COMMENTS-2.44): their targets no longer place them.
 */
export function lostCommentThreads(state: EditorState): ReadonlySet<string> {
  return new Set(anchorsKey.getState(state)?.lost.keys());
}

/** The ranges of the anchors placed by threads' targets (`placeCommentAnchors`), by thread. */
export function placedCommentRanges(
  state: EditorState,
): ReadonlyMap<string, readonly CommentRange[]> {
  const placed = anchorsKey.getState(state)?.placed ?? new Map<string, IndexedRange[]>();
  return new Map(
    [...placed].map(([thread, ranges]) => [thread, ranges.map(({ from, to }) => ({ from, to }))]),
  );
}

// The placed anchors drawn as stored anchors are, marked as placed.
function placedDecorations(placed: AnchorIndex): Decoration[] {
  return [...placed].flatMap(([thread, ranges]) =>
    ranges.map(({ from, to, state }) =>
      Decoration.inline(from, to, {
        nodeName: 'mark',
        'data-comment-id': thread,
        'data-comment-state': state,
        'data-comment-placed': 'true',
      }),
    ),
  );
}

// The stretches of the anchors that can hold a position, by thread: those of the threads marked on
// the nodes either side of it, read from the index, and the placed anchors; so finding the anchor at
// the caret reads the few threads there rather than every thread of the document.
function anchorsAround(
  value: AnchorsState,
  $pos: ResolvedPos,
): Map<string, readonly IndexedRange[]> {
  const around = new Map<string, readonly IndexedRange[]>();
  for (const node of [$pos.nodeBefore, $pos.nodeAfter]) {
    for (const mark of node?.marks ?? []) {
      const thread = String(mark.attrs.commentId);
      const ranges = isAnchorMark(mark) ? value.marks.get(thread) : undefined;
      if (ranges) around.set(thread, ranges);
    }
  }
  for (const [thread, ranges] of value.placed) {
    if (!value.marks.has(thread)) around.set(thread, ranges);
  }
  return around;
}

/**
 * The thread whose anchor holds the caret, the innermost when anchors nest, or null; at an edge,
 * an anchor holds the caret only from inside.
 */
export function getActiveCommentThread(state: EditorState): string | null {
  const { head } = state.selection;
  const value = anchorsKey.getState(state);
  const anchors = value
    ? anchorsAround(value, state.doc.resolve(head))
    : new Map(getCommentAnchors(state).map((anchor) => [anchor.thread, anchor.ranges]));
  let active: { thread: string; size: number } | null = null;
  for (const [thread, ranges] of anchors) {
    const range = ranges.find(({ from, to }) => from <= head && head <= to);
    if (!range || (active && active.size <= range.to - range.from)) continue;
    active = { thread, size: range.to - range.from };
  }
  return active?.thread ?? null;
}

/**
 * Keeps the index of a document's comment anchors and the placed anchors, draws the placed ones,
 * and draws the anchor holding the caret with `data-comment-active`.
 */
export function createCommentAnchors(): Plugin<AnchorsState> {
  return new Plugin<AnchorsState>({
    key: anchorsKey,
    state: {
      init: (_config, state) => ({
        marks: buildIndex(state.doc),
        placed: new Map(),
        lost: new Map(),
      }),
      apply: applyAnchors,
    },
    props: {
      handleTextInput: (...input) => keepCommentsTyped(input),
      decorations(state) {
        const value = anchorsKey.getState(state);
        const thread = getActiveCommentThread(state);
        const anchor = thread === null ? null : commentAnchorByThread(state, thread);
        const active = (anchor?.ranges ?? []).map(({ from, to }) =>
          Decoration.inline(from, to, { 'data-comment-active': 'true' }),
        );
        const placed = value ? placedDecorations(value.placed) : [];
        if (active.length === 0 && placed.length === 0) return null;
        return DecorationSet.create(state.doc, [...placed, ...active]);
      },
    },
  });
}
