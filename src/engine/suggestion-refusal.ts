// Why suggest mode refused a change. A change a suggestion cannot record is not made
// (DOCE-SUGGESTIONS-1.5); the editor records why in the state, so it can tell the writer instead of
// doing nothing, until the writer's next change.

import type { Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  ReplaceAroundStep,
  ReplaceStep,
  type Step,
} from 'prosemirror-transform';
import { isMissing } from '../utils/value-guards.js';
import { cannotRecordFormatting } from './format-change-marks.js';
import { isSplit } from './suggested-blocks.js';
import { blockFormatOf, changesBlockFormat } from './suggested-formatting.js';
import { joinsOverOthersSuggestion } from './suggested-joins.js';
import { hasKindAttrs, inUnmarkedText, isWholeBlock } from './suggested-objects.js';
import { inlineRuns, suggestionsKey } from './suggestions.js';
import { isRemoteTransaction, isSystemChange, isUndoOrRedo } from './transaction-kind.js';

/**
 * Why a change could not be made as a suggestion: a change of structure around blocks (wrapping
 * them in a list, nesting or lifting them), a split of a block a suggestion cannot split (a list
 * item, or a block laid out across pages), a join of blocks a suggestion cannot join (in different
 * parents, or a block already suggested or laid out across pages), the insertion of a block that
 * cannot be suggested, a change of formatting a suggestion cannot record, the deletion of a whole
 * object nothing in it names as the writer's, a split of a block suggested for deletion or by
 * another writer, or text typed in a block suggested for deletion, which the block's suggestion
 * would decide, a change of formatting another writer suggested (DOCE-SUGGESTIONS-4.6), or another
 * change. Without suggesting, an edit inside a block
 * suggested for deletion, which accepting the suggestion would remove with the block, is refused
 * too (`struck`, DOCE-SUGGESTIONS-1.8), as is, from a writer who may not decide suggestions, an
 * edit that changes another writer's pending suggestion (`othersSuggestion`, DOCE-SUGGESTIONS-1.15).
 * A local change that another writer's change, arriving while it waited, left nowhere to go is
 * not made either (`merge`, DOCE-COLLAB-4.13), nor one the room cannot write around the sections,
 * rows or layouts its placement records moved, with no other writer involved (`unplaced`,
 * DOCE-COLLAB-4.9). Typing or deleting in an equation's source or a
 * variable's text, which take no suggestion marks, cannot be suggested (`unmarked`). A writer's
 * change, suggested or not, that touches a position the edit lock locks is not made either
 * (`locked`, DOCE-EDITING-4.1).
 */
export type SuggestionRefusalReason = (typeof REFUSAL_REASONS)[number];

const REFUSAL_REASONS = [
  'structure',
  'split',
  'join',
  'block',
  'formatting',
  'object',
  'pending',
  'other',
  'othersFormatting',
  'struck',
  'othersSuggestion',
  'othersMove',
  'merge',
  'unplaced',
  'unmarked',
  'locked',
] as const;

const isRefusalReason = (value: unknown): value is SuggestionRefusalReason =>
  REFUSAL_REASONS.some((reason) => reason === value);

/** The change suggest mode refused last, until the writer's next change. */
export interface SuggestionRefusal {
  readonly reason: SuggestionRefusalReason;
  /** Counts the refusals, so a new one is told apart from the last. */
  readonly count: number;
}

// The last refusal, while the document has not changed since, and how many there were.
type RefusalState = SuggestionRefusal | { readonly reason: null; readonly count: number };

const refusalKey = new PluginKey<RefusalState>('suggestion-refusal');

const FORMATTING_STEPS = [
  AddMarkStep,
  RemoveMarkStep,
  AddNodeMarkStep,
  RemoveNodeMarkStep,
  AttrStep,
];

// Whether a range of a document covers a whole object: a block that holds other blocks, such as a
// table, or an equation block, whose text takes no suggestion marks.
function coversObject(doc: ProseMirrorNode, from: number, to: number): boolean {
  let found = false;
  doc.nodesBetween(from, to, (node, pos) => {
    if (found || node.isInline || (node.isTextblock && !isWholeBlock(node))) return false;
    if (pos >= from && pos + node.nodeSize <= to) found = true;
    return !found && !node.isTextblock;
  });
  return found;
}

// Whether a range joins blocks: it runs from one into another, or deletes a whole empty one.
function joins(doc: ProseMirrorNode, from: number, to: number): boolean {
  if (!doc.resolve(from).sameParent(doc.resolve(to))) return true;
  const node = doc.nodeAt(from);
  return Boolean(node?.isTextblock && !node.content.size && to === from + node.nodeSize);
}

// Why a split was refused: the block is a suggested block, when it is a block a suggestion can
// split otherwise, not a list item or a part of a block laid out across pages.
function reasonOfSplit(doc: ProseMirrorNode, at: number): SuggestionRefusalReason {
  const block = doc.resolve(at).parent;
  const splittable = hasKindAttrs(block) && isMissing(block.attrs.splitPartIndex);
  return splittable && block.attrs.suggestionSplitKind ? 'pending' : 'split';
}

// Why pasted blocks were refused, when that is not why a split is: a pasted block no suggestion
// can insert, as a list or a table, or, over a selection, why its deletion or the split where it
// ends could not be suggested.
function reasonOfPaste(
  doc: ProseMirrorNode,
  { from, to, slice }: ReplaceStep,
  author: string | null,
): SuggestionRefusalReason | null {
  if (isSplit(slice)) return null;
  let insertable = true;
  slice.content.forEach((node) => {
    insertable &&= hasKindAttrs(node);
  });
  if (!insertable) return 'block';
  return from < to ? (reasonOfRange(doc, [from, to], author) ?? reasonOfSplit(doc, to)) : null;
}

// Whether a slice holds text, as pasted content does and a wrapper a change of structure adds does
// not.
function holdsText(slice: Slice): boolean {
  let text = false;
  slice.content.descendants((node) => {
    text ||= node.isText;
    return !text;
  });
  return text;
}

// Whether a step puts content in a block suggested for deletion, which takes none.
const typesInStruckBlock = (doc: ProseMirrorNode, { from, slice }: ReplaceStep) =>
  slice.size > 0 && doc.resolve(from).parent.attrs.suggestionSplitKind === 'deletion';

// Whether a step changes formatting a suggestion cannot record over the other writers' suggestions
// there (`cannotRecordFormatting`), or a block holding another writer's block formatting record.
function changesOthersFormatting(step: Step, doc: ProseMirrorNode, author: string | null): boolean {
  const after = step.apply(doc).doc;
  if (!after) return false;
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep) {
    return inlineRuns(doc, step.from, step.to).some((run) =>
      cannotRecordFormatting(run.marks, after.nodeAt(run.from)?.marks ?? [], author),
    );
  }
  const pos = step instanceof AttrStep ? step.pos : 'from' in step ? Number(step.from) : -1;
  const node = pos >= 0 ? doc.nodeAt(pos) : null;
  const record = node ? blockFormatOf(node) : null;
  return Boolean(record && record.author !== author && changesBlockFormat(node, after.nodeAt(pos)));
}

function reasonOfStep(
  step: Step,
  doc: ProseMirrorNode,
  author: string | null,
): SuggestionRefusalReason | null {
  const formatting = FORMATTING_STEPS.some((type) => step instanceof type);
  if (
    (formatting || step instanceof ReplaceAroundStep) &&
    changesOthersFormatting(step, doc, author)
  )
    return 'othersFormatting';
  // A paste the document can only fit around its blocks, as paragraphs pasted into a caption.
  if (step instanceof ReplaceAroundStep) return holdsText(step.slice) ? 'block' : 'structure';
  if (formatting) return 'formatting';
  return step instanceof ReplaceStep ? reasonOfReplace(step, doc, author) : null;
}

// Why a replacement could not be suggested: an edit in an equation's source or a variable's text,
// which take no suggestion marks, a split, a block, typing in a struck block, a join over
// another writer's suggestion, an object deleted whole or a join.
function reasonOfReplace(
  step: ReplaceStep,
  doc: ProseMirrorNode,
  author: string | null,
): SuggestionRefusalReason | null {
  const { slice, from, to } = step;
  if (inUnmarkedText(doc, from) || inUnmarkedText(doc, to)) return 'unmarked';
  if (slice.openStart > 0 && slice.openEnd > 0 && slice.content.childCount > 1)
    return reasonOfPaste(doc, step, author) ?? reasonOfSplit(doc, from);
  let block = false;
  slice.content.descendants((node) => {
    block ||= node.isBlock && !node.isTextblock;
    return !block;
  });
  if (block) return 'block';
  if (typesInStruckBlock(doc, step)) return 'pending';
  return from < to ? reasonOfRange(doc, [from, to], author) : null;
}

// Why deleting a range could not be suggested: a join over another writer's suggestion, which
// would decide it, an object deleted whole or a join.
function reasonOfRange(
  doc: ProseMirrorNode,
  [from, to]: readonly [number, number],
  author: string | null,
): SuggestionRefusalReason | null {
  if (joinsOverOthersSuggestion(doc, [from, to], author)) return 'pending';
  if (coversObject(doc, from, to)) return 'object';
  return joins(doc, from, to) ? 'join' : null;
}

/**
 * Why a local change could not be made as a suggestion by `author`, from what its steps do.
 */
export function suggestionRefusalReason(
  tr: Transaction,
  { author = null }: { author?: string | null } = {},
): SuggestionRefusalReason {
  for (const [index, step] of tr.steps.entries()) {
    const reason = reasonOfStep(step, tr.docs[index] ?? tr.doc, author);
    if (reason) return reason;
  }
  return 'other';
}

/** The change suggest mode refused last, or null once the writer has changed the document since. */
export function getSuggestionRefusal(state: EditorState): SuggestionRefusal | null {
  const kept = refusalKey.getState(state);
  return kept?.reason ? kept : null;
}

/**
 * A change that records why suggest mode refused a local change, to dispatch in its place: it
 * changes nothing but what the editor tells the writer.
 */
export function markSuggestionRefused(
  state: EditorState,
  refused: Transaction,
  options: { author?: string | null } = {},
): Transaction {
  return state.tr
    .setMeta(refusalKey, suggestionRefusalReason(refused, options))
    .setMeta('addToHistory', false);
}

/**
 * Records on a change from the shared document that a local change waiting for it could not be
 * made after it (`merge`, DOCE-COLLAB-4.13), or, with `unplaced`, that the room could not write it
 * around the blocks its placement records moved (DOCE-COLLAB-4.9), so the editor tells the writer.
 */
export function markChangeNotMerged<T extends Transaction>(
  tr: T,
  reason: Extract<SuggestionRefusalReason, 'merge' | 'unplaced'> = 'merge',
): T {
  tr.setMeta(refusalKey, reason);
  return tr;
}

// Whether a position lies inside a block suggested for deletion.
const inStruckBlock = (doc: ProseMirrorNode, pos: number) =>
  doc.resolve(pos).parent.attrs.suggestionSplitKind === 'deletion';

/** Whether a change only records a refusal, made in place of a refused one. */
export const isRefusalRecord = (tr: Transaction): boolean => tr.getMeta(refusalKey) !== undefined;

/** A change that records a refusal, to dispatch in place of the refused one. */
export const refusedChange = (state: EditorState, reason: SuggestionRefusalReason): Transaction =>
  state.tr.setMeta(refusalKey, reason).setMeta('addToHistory', false);

// Whether a change is the writer's own edit, made directly: not a suggestion or its decision, a
// change outside the history, a remote or system change, nor an undo or redo.
export const isDirectEdit = (tr: Transaction): boolean =>
  tr.docChanged &&
  !tr.getMeta(suggestionsKey) &&
  tr.getMeta('addToHistory') !== false &&
  !isSystemChange(tr) &&
  !isRemoteTransaction(tr) &&
  !isUndoOrRedo(tr);

/**
 * A change the writer makes without suggesting, as it is, or in its place a change that only
 * records why it was refused (`struck`) when it types, deletes or joins inside a block suggested
 * for deletion, as the struck original of a pending split: accepting the suggestion removes that
 * block, so the edit would go with it unseen (DOCE-SUGGESTIONS-1.8). Deleting the whole block
 * stays possible.
 */
export function keepStruckBlocks(tr: Transaction, state: EditorState): Transaction {
  if (!isDirectEdit(tr)) return tr;
  const struck = tr.steps.some((step, index) => {
    const doc = tr.docs[index] ?? tr.doc;
    return (
      step instanceof ReplaceStep && [step.from, step.to].some((pos) => inStruckBlock(doc, pos))
    );
  });
  return struck ? refusedChange(state, 'struck') : tr;
}

/** Keeps the change suggest mode refused last, until the document changes. */
export function createSuggestionRefusal(): Plugin<RefusalState> {
  return new Plugin<RefusalState>({
    key: refusalKey,
    state: {
      init: () => ({ reason: null, count: 0 }),
      apply(tr, current) {
        const reason: unknown = tr.getMeta(refusalKey);
        if (isRefusalReason(reason)) return { reason, count: current.count + 1 };
        return tr.docChanged && current.reason ? { reason: null, count: current.count } : current;
      },
    },
  });
}
