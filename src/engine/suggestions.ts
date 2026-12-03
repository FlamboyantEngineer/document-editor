// Suggestions: changes a writer proposes rather than makes. In suggest mode a local change is
// rewritten so it removes nothing: typed text is kept as a suggested insertion, deleted text stays
// in place as a suggested deletion, and a split block keeps the original as a suggested deletion
// beside its two halves as suggested insertions. Each change belongs to a suggestion, named by an
// id its marks and blocks share, which a reader accepts or rejects whole.

import { isHistoryTransaction } from 'prosemirror-history';
import type { Fragment, Mark, MarkType, Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { type EditorState, PluginKey, TextSelection, type Transaction } from 'prosemirror-state';
import { Mapping, ReplaceAroundStep, ReplaceStep, type Step } from 'prosemirror-transform';
import { addMarkInOrder } from '../model/index.js';
import { createElementId } from './element-ids.js';
import {
  isOwnInserted,
  isSplit,
  suggestBlocks,
  suggestSplit,
  withoutFiller,
} from './suggested-blocks.js';
import { ownBreakTyping, ownTakenBreakAt } from './suggested-breaks.js';
import { footnoteStep } from './suggested-footnotes.js';
import { suggestFormatting } from './suggested-formatting.js';
import { applyJoin, type JoinPlan, planJoin } from './suggested-joins.js';
import { cannotSuggestDeleting, wholeBlocks } from './suggested-objects.js';
import { isBlocksPaste, suggestPaste } from './suggested-paste.js';
import { replacesWholeBlocks, suggestWholeBlocks } from './suggested-replacement.js';
import { isSystemChange } from './transaction-kind.js';

/** Marks a transaction a suggestion built or decided, which suggest mode leaves as it is. */
export const suggestionsKey = new PluginKey('suggestions');

/** Who suggests, and how a suggestion's id is made. */
export interface SuggestOptions {
  /** The writer the suggestion is attributed to, or null for none. */
  author?: string | null | undefined;
  /** Makes a fresh suggestion id; random by default. */
  newId?: (() => string) | undefined;
}

/** A change being rewritten as a suggestion, and who suggests it. */
export interface Suggesting {
  readonly tr: Transaction;
  readonly insertion: MarkType;
  readonly deletion: MarkType;
  readonly author: string | null;
  readonly newId: () => string;
}

const suggestionOf = (marks: readonly Mark[], type: MarkType) =>
  marks.find((mark) => mark.type === type) ?? null;

// Whether inline content is text a pending split copied into the block it inserts: it carries the
// split's insertion beside the suggestion it copies (`markBlocksCopied`).
function isCopied(node: ProseMirrorNode, block: ProseMirrorNode, insertion: MarkType): boolean {
  const split: unknown = block.attrs.suggestionSplitId;
  if (block.attrs.suggestionSplitKind !== 'insertion' || !split) return false;
  const marks = node.marks.filter(
    (mark) => mark.type.name === 'insertion' || mark.type.name === 'deletion',
  );
  return (
    marks.some((mark) => mark.type === insertion && mark.attrs.dataId === split) &&
    marks.some((mark) => mark.attrs.dataId !== split)
  );
}

// The id of a suggestion of a type by the same writer that touches a position, to extend it; text
// a split copied is the suggestion it was copied from, which does not grow there.
function adjacentId(suggesting: Suggesting, pos: number, type: MarkType): string | null {
  const $pos = suggesting.tr.doc.resolve(pos);
  for (const node of [$pos.nodeBefore, $pos.nodeAfter]) {
    if (!node || isCopied(node, $pos.parent, suggesting.insertion)) continue;
    const mark = suggestionOf(node.marks, type);
    if (mark && mark.attrs.dataAuthor === suggesting.author) return String(mark.attrs.dataId);
  }
  return null;
}

/** The mark of a kind that records a part of a suggestion by the writer. */
export function markOf(suggesting: Suggesting, type: MarkType, id: string): Mark {
  return type.create({ dataId: id, dataAuthor: suggesting.author });
}

/** Inline content in a range: each run of text or inline leaves, with its marks. */
export function inlineRuns(doc: ProseMirrorNode, from: number, to: number) {
  const runs: { from: number; to: number; marks: readonly Mark[] }[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    runs.push({
      from: Math.max(from, pos),
      to: Math.min(to, pos + node.nodeSize),
      marks: node.marks,
    });
    return false;
  });
  return runs;
}

/**
 * Suggests deleting a range: text and whole blocks the same writer suggested inserting go, the
 * rest is marked as a suggested deletion, a figure or layout section it covers whole as a block.
 * Returns the suggestion's id, or null when the range holds no text or block.
 */
export function suggestDeletion(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
): string | null {
  const { tr, insertion, deletion, author } = suggesting;
  const blocks = wholeBlocks(tr.doc, [from, to]);
  const ownBlocks = blocks.filter(
    ({ node }) =>
      node.attrs.suggestionSplitKind === 'insertion' && node.attrs.dataAuthor === author,
  );
  const inOwnBlock = (pos: number) =>
    ownBlocks.some((block) => pos >= block.pos && pos < block.pos + block.node.nodeSize);
  const runs = inlineRuns(tr.doc, from, to).filter((run) => !inOwnBlock(run.from));
  if (!runs.length && !blocks.length) return null;
  const group =
    adjacentId(suggesting, from, deletion) ??
    adjacentId(suggesting, to, deletion) ??
    suggesting.newId();
  for (const { node, pos } of blocks) {
    if (ownBlocks.some((block) => block.pos === pos) || node.attrs.suggestionSplitKind) continue;
    tr.setNodeMarkup(pos, null, {
      ...node.attrs,
      suggestionSplitKind: 'deletion',
      suggestionSplitId: group,
    });
  }
  // The writer's own inserted text goes, unless it holds another suggestion, as a split's copy or
  // another writer's suggested formatting of it does.
  const own = runs.filter(
    (run) =>
      run.marks.every(
        (mark) =>
          (mark.type !== insertion && mark.type !== deletion && !isOthersFormat(mark, author)) ||
          (mark.type === insertion && mark.attrs.dataAuthor === author),
      ) && suggestionOf(run.marks, insertion) !== null,
  );
  for (const run of runs) {
    if (own.includes(run) || suggestionOf(run.marks, deletion)) continue;
    addMarkInOrder(tr, run, markOf(suggesting, deletion, group));
  }
  const removals = [
    ...own,
    ...ownBlocks.map(({ node, pos }) => ({ from: pos, to: pos + node.nodeSize })),
  ].sort((a, b) => b.from - a.from);
  for (const removal of removals) tr.delete(removal.from, removal.to);
  return group;
}

// Whether a mark is a formatting change another writer suggests.
const isOthersFormat = (mark: Mark, author: string | null) =>
  mark.type.name === 'format_change' && mark.attrs.dataAuthor !== author;

/** Marks a range's inline content as one suggested insertion. */
export function markInserted(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  id: string,
) {
  const { tr, insertion, deletion } = suggesting;
  tr.removeMark(from, to, deletion);
  tr.removeMark(from, to, insertion);
  addMarkInOrder(tr, { from, to }, markOf(suggesting, insertion, id));
}

// A slice's inline content, when it holds nothing else.
function inlineContent(slice: Slice): Fragment | null {
  if (slice.openStart !== slice.openEnd) return null;
  let content = slice.content;
  for (let depth = 0; depth < slice.openStart; depth += 1) {
    if (content.childCount !== 1 || !content.firstChild?.isTextblock) return null;
    content = content.firstChild.content;
  }
  let inline = true;
  content.forEach((node) => {
    if (!node.isInline) inline = false;
  });
  return inline ? content : null;
}

// Whether a range is one empty text block, whole.
function isEmptyBlock(doc: ProseMirrorNode, [from, to]: readonly [number, number]): boolean {
  const node = doc.nodeAt(from);
  return Boolean(node?.isTextblock && !node.content.size && from + node.nodeSize === to);
}

// Whether every inline node in a range carries a mark of a type.
function everyInlineMarked(doc: ProseMirrorNode, range: readonly [number, number], type: MarkType) {
  let marked = true;
  doc.nodesBetween(...range, (node, pos, parent) => {
    if (node.isInline && parent?.isTextblock && pos >= range[0] && !type.isInSet(node.marks))
      marked = false;
    return marked && !node.isInline;
  });
  return marked;
}

// The suggestion text typed at a position joins: the writer's own suggested block's, as a
// paragraph they added; the break they suggested before an empty block or one holding only text
// they typed after it, as Enter then typing does; the deletion it replaces; the writer's suggestion it touches, as typing
// beside their own deletion after Backspace replaces what it deletes; or a new one.
function insertionGroup(suggesting: Suggesting, at: number, deleted: string | null): string {
  const block = suggesting.tr.doc.resolve(at).parent;
  return (
    (isOwnInserted(block, suggesting.author) ? String(block.attrs.suggestionSplitId) : null) ??
    ownBreakTyping(block, suggesting) ??
    deleted ??
    adjacentId(suggesting, at, suggesting.insertion) ??
    ownTakenBreakAt(suggesting, at) ??
    adjacentId(suggesting, at, suggesting.deletion) ??
    suggesting.newId()
  );
}

// Suggests replacing a range with inline content, and gives where the caret goes, or null when it
// cannot be suggested. A range across text blocks also takes the breaks between them away
// (`planJoin`), under the deletion's suggestion.
// Where the caret goes after a change that types nothing: where a join puts it, else at the start
// of a backward deletion or a caret's place, after a forward one.
function caretAfterDeleting(
  map: Mapping,
  {
    from,
    to,
    backward,
    caret,
  }: { from: number; to: number; backward: boolean; caret?: number | null },
): number {
  if (caret != null) return map.map(caret, backward ? -1 : 1);
  return backward || from === to ? map.map(from, -1) : map.map(to, 1);
}

// The suggestion a join that deletes no text takes: the writer's own break it extends, their
// deletion beside it, or a new one.
const joinId = (
  suggesting: Suggesting,
  join: JoinPlan,
  [from, to]: readonly [number, number],
): string =>
  join.extends ??
  adjacentId(suggesting, from, suggesting.deletion) ??
  adjacentId(suggesting, to, suggesting.deletion) ??
  suggesting.newId();

function suggestInline(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { inline, backward }: { inline: Fragment; backward: boolean },
): number | null {
  const { tr } = suggesting;
  const join = from < to ? planJoin(suggesting, [from, to], { inline, backward }) : undefined;
  if (join === null || typeof join === 'number') return join;
  if (from < to && cannotSuggestDeleting(tr.doc, [from, to], suggesting.author)) return null;
  const before = tr.steps.length;
  const deleted = from < to ? suggestDeletion(suggesting, [from, to]) : null;
  if (join) {
    const id = deleted ?? joinId(suggesting, join, [from, to]);
    applyJoin(suggesting, join, { mapping: tr.mapping.slice(before), id });
  }
  const map = tr.mapping.slice(before);
  if (!inline.size) return caretAfterDeleting(map, { from, to, backward, caret: join?.caret });
  const at = map.map(to, 1);
  // A block suggested for deletion takes no text: a decision on it would drop or keep it unread.
  if (tr.doc.resolve(at).parent.attrs.suggestionSplitKind === 'deletion') return null;
  const group = insertionGroup(suggesting, at, deleted);
  tr.insert(at, inline);
  markInserted(suggesting, [at, at + inline.size], group);
  // Inline content the insertion mark cannot hold, such as a variable, cannot be suggested.
  return everyInlineMarked(tr.doc, [at, at + inline.size], suggesting.insertion)
    ? at + inline.size
    : null;
}

// Suggests one replacement, and gives where the caret goes, or null when it cannot be suggested.
function suggestReplace(
  suggesting: Suggesting,
  [from, to]: readonly [number, number],
  { slice, backward }: { slice: Slice; backward: boolean },
): number | null {
  const inline = inlineContent(slice);
  if (inline) return suggestInline(suggesting, [from, to], { inline, backward });
  // Paragraphs pasted into text are suggested as a split with the pasted blocks between its halves.
  if (isBlocksPaste(slice)) return suggestPaste(suggesting, [from, to], slice);
  // A block put in place of an empty text block, as a new block takes a blank line, goes after it.
  if (from !== to && isEmptyBlock(suggesting.tr.doc, [from, to]))
    return suggestBlocks(suggesting, to, withoutFiller(slice, suggesting.tr.doc.nodeAt(from)));
  // Text blocks put in place of whole blocks, as typing over Select All does.
  if (replacesWholeBlocks(suggesting.tr.doc, [from, to], slice))
    return suggestWholeBlocks(suggesting, [from, to], slice);
  if (from !== to) return null;
  return isSplit(slice)
    ? suggestSplit(suggesting, from, slice)
    : suggestBlocks(suggesting, from, slice);
}

// A step that only sets a block's type or attributes, as a command does after splitting it.
const isMarkupStep = (step: Step) =>
  step instanceof ReplaceAroundStep &&
  step.insert === 1 &&
  step.gapFrom === step.from + 1 &&
  step.gapTo === step.to - 1 &&
  step.slice.content.childCount === 1;

// Copies a step of a footnote's bookkeeping (`footnoteStep`): an entry inserted as it is, the
// caret going into it. Null when the entry cannot be copied, undefined for any other step.
function copyFootnoteStep(
  out: Transaction,
  mapped: Step | null,
  kind: ReturnType<typeof footnoteStep>,
): { caret: number | undefined } | null | undefined {
  if (kind === null) return undefined;
  if (!(mapped instanceof ReplaceStep) || out.maybeStep(mapped).failed) return null;
  return { caret: mapped.from + 1 };
}

// Rewrites each step of a change onto `suggesting`'s transaction. Returns where the caret goes,
// undefined when no step places it, or null when a step cannot be suggested.
function rewriteSteps(
  suggesting: Suggesting,
  tr: Transaction,
  selection: EditorState['selection'],
): number | null | undefined {
  const out = suggesting.tr;
  let mapping = new Mapping();
  let caret: number | undefined;
  let structural = false;
  for (const [index, step] of tr.steps.entries()) {
    const start = out.steps.length;
    const footnote = copyFootnoteStep(out, step.map(mapping), footnoteStep(step));
    if (footnote === null) return null;
    if (footnote !== undefined) {
      caret = footnote.caret;
    } else if (step instanceof ReplaceStep) {
      const range = [mapping.map(step.from, -1), mapping.map(step.to, 1)] as const;
      const backward = index === 0 && selection.empty && selection.head === step.to;
      const placed = suggestReplace(suggesting, range, { slice: step.slice, backward });
      if (placed === null) return null;
      structural ||= step.slice.openStart > 0 || !inlineContent(step.slice);
      caret = placed;
    } else if (structural && isMarkupStep(step)) {
      // The suggested blocks already carry the attributes the command sets on them.
    } else {
      const mapped = step.map(mapping);
      if (!mapped || !suggestFormatting(suggesting, mapped, { markup: isMarkupStep(step) }))
        return null;
    }
    const next = new Mapping();
    next.appendMap(step.getMap().invert());
    next.appendMapping(mapping);
    next.appendMapping(out.mapping.slice(start));
    mapping = next;
  }
  return caret;
}

/**
 * Rewrites a local change as a suggestion by `author`: the result removes nothing, and marks what
 * the change adds and deletes as suggested. A change that does not edit content, or that comes
 * from a suggestion, the pagination or elsewhere, is returned as it is; one a suggestion cannot
 * record, such as a structural change inside a list or table, gives null and should be dropped.
 */
export function suggestTransaction(
  tr: Transaction,
  state: EditorState,
  { author = null, newId = createElementId }: SuggestOptions = {},
): Transaction | null {
  const { insertion, deletion } = state.schema.marks;
  if (!insertion || !deletion || !tr.docChanged) return tr;
  if (tr.getMeta(suggestionsKey) || tr.getMeta('addToHistory') === false || isSystemChange(tr))
    return tr;
  // Undo and redo replay changes that were already suggestions, so they stay as they are.
  if (isHistoryTransaction(tr)) return tr;
  const out = state.tr.setMeta(suggestionsKey, 'suggest');
  const caret = rewriteSteps({ tr: out, insertion, deletion, author, newId }, tr, state.selection);
  if (caret === null) return null;
  if (caret !== undefined) {
    const pos = Math.min(Math.max(caret, 0), out.doc.content.size);
    out.setSelection(TextSelection.near(out.doc.resolve(pos)));
  }
  // Marks the change keeps for what is typed next, as a replacement that kept a comment anchor.
  if (tr.storedMarksSet) out.setStoredMarks(tr.storedMarks);
  if (tr.scrolledIntoView) out.scrollIntoView();
  return out;
}
