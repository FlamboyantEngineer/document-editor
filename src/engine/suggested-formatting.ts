// Tracked formatting: while suggesting, a change to a run's marks or a block's type or attributes
// is made at once and recorded as a suggestion of the formatting it replaced, so rejecting it
// restores that formatting and accepting it drops the record. Text marks record it in a format
// change mark; blocks in their `suggestionFormat` attribute.

import {
  type Attrs,
  Mark,
  type MarkType,
  type Node as ProseMirrorNode,
  type NodeType,
  type Schema,
} from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  AddMarkStep,
  AddNodeMarkStep,
  AttrStep,
  RemoveMarkStep,
  RemoveNodeMarkStep,
  type Step,
} from 'prosemirror-transform';
import { identityAttributesOf } from '../model/schema/element-attributes.js';
import { addMarkInOrder } from '../model/schema/mark-order.js';
import { isFields, isNumber, isString } from '../utils/value-guards.js';
import { stringOrNull } from './attr-values.js';
import { decideFormatChange } from './format-change-decisions.js';
import {
  cannotRecordFormatting,
  chainOf,
  changedTypesOf,
  formatChangesOf,
  formatsOf,
  formattingMarkOf,
  formattingOf,
  overOf,
  type RecordedMark,
  recordedMarkOf,
  same,
  sameRecorded,
  type SuggestedFormat,
  typesBetween,
  UNTRACKED_MARKS,
} from './format-change-marks.js';
import { suggestReferenceRemoval } from './suggested-references.js';
import { inlineRuns, type Suggesting } from './suggestions.js';

/** What a block's `suggestionFormat` holds: the suggestion, and the type and attributes before. */
export interface BlockFormatRecord {
  readonly id: string;
  readonly author: string | null;
  readonly type: string;
  readonly attrs: Attrs;
}

const isBlockFormatRecord = (value: unknown): value is BlockFormatRecord =>
  isFields(value) && isString(value.id) && isString(value.type);

// Block attributes the pagination sets: layout, not formatting.
const layoutAttrs = new Set(['orphanedListContinuation', 'continuationPlaceholder']);

// Whether an attribute of a node type is no formatting a record keeps: layout, or identity as the
// schema declares it, which covers the review attributes and a host's own (DOCE-SCHEMA-2.3).
const isUntrackedAttr = (type: NodeType, name: string) =>
  layoutAttrs.has(name) || identityAttributesOf(type).some((attribute) => attribute.name === name);

// A block's formatting attributes that differ from their defaults, as a record keeps them.
function formatAttrsOf(node: ProseMirrorNode): Attrs {
  const specs = node.type.spec.attrs ?? {};
  return Object.fromEntries(
    Object.entries(node.attrs).filter(
      ([name, value]) =>
        !isUntrackedAttr(node.type, name) &&
        JSON.stringify(value) !== JSON.stringify(specs[name]?.default),
    ),
  );
}

const canRecord = (node: ProseMirrorNode) =>
  Object.hasOwn(node.type.spec.attrs ?? {}, 'suggestionFormat');

/**
 * A block's type and attributes as rejecting its suggested block formatting would leave them, its
 * identity and layout attributes kept; null for a block without one.
 */
export function blockBeforeFormatChange(
  node: ProseMirrorNode,
): { readonly type: NodeType; readonly attrs: Attrs } | null {
  const block = blockFormatOf(node);
  const type = block ? node.type.schema.nodes[block.type] : undefined;
  if (!block || !type) return null;
  const kept = Object.entries(node.attrs).filter(([name]) => isUntrackedAttr(node.type, name));
  try {
    return { type, attrs: type.create({ ...block.attrs, ...Object.fromEntries(kept) }).attrs };
  } catch {
    return null;
  }
}

/** A block's format record, when it has one. */
export function blockFormatOf(node: ProseMirrorNode): BlockFormatRecord | null {
  const record: unknown = node.attrs.suggestionFormat;
  return isBlockFormatRecord(record) ? record : null;
}

// Whether a run or block is the writer's own suggested insertion, whose formatting is its own.
function isOwnInsertion(suggesting: Suggesting, marks: readonly Mark[]) {
  const inserted = suggesting.insertion.isInSet(marks);
  return Boolean(inserted && inserted.attrs.dataAuthor === suggesting.author);
}

// A run's formatting with the recorded types as recorded, in the schema's mark order.
function recordedList(
  marks: readonly Mark[],
  recorded: ReadonlyMap<string, RecordedMark | null>,
  schema: Schema,
): RecordedMark[] {
  const list = formattingOf(marks).filter((mark) => !recorded.has(mark.type));
  for (const mark of recorded.values()) if (mark) list.push(mark);
  return formattingOf(
    Mark.setFrom(list.flatMap(({ type, attrs }) => schema.marks[type]?.create(attrs) ?? [])),
  );
}

// The ids a writer's format change is over: those it was over, and every other format change on
// the run that changes one of its types.
function overFor(own: Mark | undefined, marks: readonly Mark[], types: Iterable<string>) {
  const over = new Set(own ? overOf(own) : []);
  for (const type of types)
    for (const other of chainOf(marks, type))
      if (other !== own) over.add(String(other.attrs.dataId));
  return over;
}

// The format change a writer's change leaves on a run: the writer's own change, if any, with the
// types this change changed added, each recorded as it was before the writer first changed it,
// and the types back as recorded dropped; null when none is left.
function ownRecord(
  suggesting: Suggesting,
  run: { readonly marks: readonly Mark[]; readonly now: readonly Mark[] },
  { own, id, type: formatChange }: { own: Mark | undefined; id: string; type: MarkType },
): Mark | null {
  const { schema } = suggesting.tr.doc.type;
  const ownTypes = own ? changedTypesOf(own, run.marks) : new Set<string>();
  const types = new Set([
    ...ownTypes,
    ...typesBetween(formattingOf(run.marks), formattingOf(run.now)),
  ]);
  const recorded = new Map<string, RecordedMark | null>();
  for (const type of types) {
    const was =
      own && ownTypes.has(type) ? recordedMarkOf(own, type) : formattingMarkOf(run.marks, type);
    if (!sameRecorded(was, formattingMarkOf(run.now, type))) recorded.set(type, was);
  }
  if (!recorded.size) return null;
  const before = recordedList(run.now, recorded, schema);
  const over = overFor(own, run.marks, recorded.keys());
  const ownId: unknown = own?.attrs.dataId;
  const ownThread: unknown = own?.attrs.commentId;
  return formatChange.create({
    dataId: own ? ownId : id,
    dataAuthor: suggesting.author,
    commentId: ownThread ?? null,
    before,
    changed: [...recorded.keys()].sort(),
    over: over.size ? [...over].sort() : null,
  });
}

// Records a mark step's change on each run it touched, beside or over any other writer's format
// change.
// False when the step failed, or cannot be recorded over the others (`cannotRecordFormatting`).
function recordMarks(suggesting: Suggesting, step: AddMarkStep | RemoveMarkStep): boolean {
  const { tr } = suggesting;
  const formatChange = tr.doc.type.schema.marks.format_change;
  const before = inlineRuns(tr.doc, step.from, step.to);
  if (tr.maybeStep(step).failed) return false;
  if (!formatChange) return true;
  const mine = (record: Mark) => record.attrs.dataAuthor === suggesting.author;
  const runs = before
    .filter((run) => !isOwnInsertion(suggesting, run.marks))
    .map((run) => ({ ...run, now: tr.doc.nodeAt(run.from)?.marks ?? [] }));
  if (runs.some((run) => cannotRecordFormatting(run.marks, run.now, suggesting.author)))
    return false;
  const existing = runs.flatMap((run) => formatChangesOf(run.marks)).find(mine);
  const id = existing ? String(existing.attrs.dataId) : suggesting.newId();
  for (const run of runs) {
    if (!typesBetween(formattingOf(run.marks), formattingOf(run.now)).size) continue;
    const own = formatChangesOf(run.marks).find(mine);
    const next = ownRecord(suggesting, run, { own, id, type: formatChange });
    if (own) tr.removeMark(run.from, run.to, own);
    if (next) addMarkInOrder(tr, run, next);
  }
  return true;
}

// Whether a block step changes nothing a suggestion records: an identity or layout attribute, or
// the writer's own suggested block.
function isLeftAlone(suggesting: Suggesting, step: Step, node: ProseMirrorNode | null) {
  if (!node) return true;
  if (step instanceof AttrStep && isUntrackedAttr(node.type, step.attr)) return true;
  const { suggestionSplitKind, dataAuthor } = node.attrs;
  return suggestionSplitKind === 'insertion' && dataAuthor === suggesting.author;
}

/** Whether a block's type or formatting attributes differ between two versions of it. */
export function changesBlockFormat(
  was: ProseMirrorNode | null | undefined,
  now: ProseMirrorNode | null | undefined,
): boolean {
  if (!was || !now) return false;
  return was.type !== now.type || !same(formatAttrsOf(was), formatAttrsOf(now));
}

// Records a block step's change of type or attributes on the block. False for a step that failed,
// or changed the formatting of a block that cannot hold a record: a suggestion cannot record it.
function recordBlock(suggesting: Suggesting, step: Step, pos: number): boolean {
  const { tr } = suggesting;
  const node = tr.doc.nodeAt(pos);
  const leftAlone = isLeftAlone(suggesting, step, node);
  const record = node ? blockFormatOf(node) : null;
  const original = record ?? {
    type: String(node?.type.name),
    attrs: node ? formatAttrsOf(node) : {},
  };
  if (tr.maybeStep(step).failed) return false;
  const after = tr.doc.nodeAt(pos);
  if (leftAlone || !after) return true;
  const now = { type: after.type.name, attrs: formatAttrsOf(after) };
  const before = { type: original.type, attrs: original.attrs };
  if (!canRecord(after)) return same(before, now);
  // Another writer's suggested block formatting is theirs to keep: a change over it is not made.
  if (record && record.author !== suggesting.author) return !changesBlockFormat(node, after);
  const next: BlockFormatRecord | null = same(before, now)
    ? null
    : { id: record?.id ?? suggesting.newId(), author: suggesting.author, ...before };
  tr.setNodeAttribute(pos, 'suggestionFormat', next);
  return true;
}

const isNodeMarkStep = (step: Step): step is AddNodeMarkStep | RemoveNodeMarkStep =>
  step instanceof AddNodeMarkStep || step instanceof RemoveNodeMarkStep;

/**
 * Applies a step that is not a replacement, already mapped onto the suggestion: a step that changes
 * formatting records the formatting it replaced, and a step that changes none of it, such as a
 * comment's highlight, is made as it is. Returns whether the step applied; false for one a
 * suggestion cannot record, such as a change of structure, which the caller drops.
 */
export function suggestFormatting(
  suggesting: Suggesting,
  step: Step,
  { markup }: { markup: boolean },
): boolean {
  if (step instanceof AddMarkStep || step instanceof RemoveMarkStep || isNodeMarkStep(step)) {
    // Taking a reference off is suggested as its text replaced (DOCE-SUGGESTIONS-1.16).
    if (step instanceof RemoveMarkStep && step.mark.type.name === 'reference')
      return suggestReferenceRemoval(suggesting, step);
    if (UNTRACKED_MARKS.has(step.mark.type.name)) return !suggesting.tr.maybeStep(step).failed;
    // A formatting mark set on a node itself has no run of text to record it on.
    return isNodeMarkStep(step) ? false : recordMarks(suggesting, step);
  }
  if (step instanceof AttrStep) return recordBlock(suggesting, step, step.pos);
  if (markup && 'from' in step && isNumber(step.from)) {
    return recordBlock(suggesting, step, step.from);
  }
  return false;
}
const text = <V>(value: V): string | null => (isString(value) && value ? value : null);

/** A node's format change parts: its run's format change marks, and its block record. */
export function formatPartsOf(node: ProseMirrorNode) {
  const parts: {
    dataId: string | null;
    thread: string | null;
    author: string | null;
    formats: readonly SuggestedFormat[];
  }[] = [];
  const block = blockFormatOf(node);
  if (block) {
    const formats = [{ change: 'set' as const, type: node.type.name }];
    parts.push({ dataId: block.id, thread: null, author: block.author, formats });
  }
  for (const mark of formatChangesOf(node.marks)) {
    parts.push({
      dataId: text(mark.attrs.dataId),
      thread: text(mark.attrs.commentId),
      author: text(mark.attrs.dataAuthor),
      formats: formatsOf(mark, node.marks),
    });
  }
  return parts;
}

/**
 * Accepts or rejects the format changes on a node at a position whose suggestions `chosen` names:
 * accepting drops the record, rejecting restores the formatting it replaced.
 */
export function decideFormatting(
  tr: Transaction,
  { node: original, pos }: { node: ProseMirrorNode; pos: number },
  {
    reject,
    chosen,
  }: { reject: boolean; chosen: (dataId: string | null, thread: string | null) => boolean },
): void {
  // Looking up every node by position would scan all earlier siblings for each one. Check the
  // node we already visited, then read the current attributes or marks only for pending changes.
  const block = blockFormatOf(original);
  if (block && chosen(block.id, null)) {
    // This decision may already have cleared the block's break or split.
    const node = tr.doc.nodeAt(pos);
    if (!node) return;
    const { type, attrs } = (reject && blockBeforeFormatChange(node)) || node;
    try {
      tr.setNodeMarkup(pos, type, { ...attrs, suggestionFormat: null });
    } catch {
      tr.setNodeAttribute(pos, 'suggestionFormat', null);
    }
  }
  if (!original.type.schema.marks.format_change?.isInSet(original.marks)) return;
  const range = [pos, pos + original.nodeSize] as const;
  const decided = new Set<Mark>();
  for (;;) {
    const record = formatChangesOf(tr.doc.nodeAt(pos)?.marks ?? []).find(
      (mark) =>
        ![...decided].some((each) => each.attrs.dataId === mark.attrs.dataId) &&
        chosen(stringOrNull(mark.attrs.dataId), stringOrNull(mark.attrs.commentId)),
    );
    if (!record) return;
    decided.add(record);
    decideFormatChange(tr, range, { record, reject });
  }
}
