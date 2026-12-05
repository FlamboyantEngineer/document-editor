// Format change marks, one for each writer who suggested formatting a run (DOCE-SUGGESTIONS-4.6):
// the mark types each changes, what each recorded before, and the run's marks as rejecting them
// would leave them.

import type { Attrs, Mark, Node as ProseMirrorNode } from 'prosemirror-model';
import { isFields, isString, type JsonValue } from '../utils/value-guards.js';

/** A mark as a format change records it. */
export interface RecordedMark {
  readonly type: string;
  readonly attrs: Attrs;
}

// Marks that are not formatting: review, authorship and references.
export const UNTRACKED_MARKS = new Set([
  'insertion',
  'deletion',
  'format_change',
  'comment_highlight',
  'contributor',
  'reference',
]);

/** A run's formatting marks, as a format change records them. */
export const formattingOf = (marks: readonly Mark[]): RecordedMark[] =>
  marks.flatMap((mark) =>
    UNTRACKED_MARKS.has(mark.type.name) ? [] : [{ type: mark.type.name, attrs: mark.attrs }],
  );

// JSON with object keys sorted, so equal values read back in another order compare equal.
const stable = (value: JsonValue): string =>
  JSON.stringify(value, (_key, each: JsonValue) =>
    isFields(each)
      ? Object.fromEntries(Object.entries(each).sort(([x], [y]) => x.localeCompare(y)))
      : each,
  );
export const same = (a: JsonValue, b: JsonValue) => stable(a) === stable(b);

/** A run's format changes: one for each writer who suggested formatting it (DOCE-SUGGESTIONS-4.6). */
export function formatChangesOf(marks: readonly Mark[]): readonly Mark[] {
  return marks.filter((mark) => mark.type.name === 'format_change');
}

// A run's formatting by mark type: each mark's attributes as stable JSON.
function formattingByType(marks: readonly RecordedMark[]): Map<string, string> {
  return new Map(marks.map((mark) => [mark.type, stable(mark.attrs)]));
}

const isRecordedMark = (value: unknown): value is RecordedMark =>
  isFields(value) && isString(value.type) && isFields(value.attrs);

/** What a format change recorded before it: the marks it replaced. */
export function recordedBefore(record: Mark): RecordedMark[] {
  const before: unknown = record.attrs.before;
  return Array.isArray(before) ? before.filter(isRecordedMark) : [];
}

const namedTypes = (record: Mark): readonly string[] | null =>
  Array.isArray(record.attrs.changed)
    ? (record.attrs.changed as unknown[]).filter((name): name is string => typeof name === 'string')
    : null;

/** The mark types whose formatting two lists hold otherwise. */
export function typesBetween(a: readonly RecordedMark[], b: readonly RecordedMark[]): Set<string> {
  const [left, right] = [formattingByType(a), formattingByType(b)];
  return new Set(
    [...left.keys(), ...right.keys()].filter((type) => left.get(type) !== right.get(type)),
  );
}

/**
 * The mark types a format change on a run changes: those it names (`changed`), or, for one that
 * names none, as stored before writers' changes could stand beside each other, those its `before`
 * holds otherwise than the run, less those the run's other format changes name.
 */
export function changedTypesOf(record: Mark, marks: readonly Mark[]): ReadonlySet<string> {
  const named = namedTypes(record);
  if (named) return new Set(named);
  const types = typesBetween(recordedBefore(record), formattingOf(marks));
  for (const other of formatChangesOf(marks)) {
    if (other !== record) for (const type of namedTypes(other) ?? []) types.delete(type);
  }
  return types;
}

/** The mark of a type a format change records as there before it, or null for none. */
export function recordedMarkOf(record: Mark, type: string): RecordedMark | null {
  return recordedBefore(record).find((mark) => mark.type === type) ?? null;
}

/** Whether two recorded marks, or their absence, are the same formatting. */
export const sameRecorded = (
  a: RecordedMark | null | undefined,
  b: RecordedMark | null | undefined,
) => (a ? stable(a.attrs) : null) === (b ? stable(b.attrs) : null);

/** A run's formatting mark of a type, as a format change records it, or null for none. */
export function formattingMarkOf(marks: readonly Mark[], type: string): RecordedMark | null {
  return formattingOf(marks).find((mark) => mark.type === type) ?? null;
}

/** The ids of the format changes a format change was recorded over (`over`). */
export function overOf(record: Mark): readonly string[] {
  const over: unknown = record.attrs.over;
  return Array.isArray(over) ? over.filter((id): id is string => typeof id === 'string') : [];
}

const idOf = (record: Mark) => String(record.attrs.dataId);

/**
 * The format changes on a run that change a type, oldest first: one recorded over another names
 * it in `over`, so the newest is over all the others.
 */
export function chainOf(marks: readonly Mark[], type: string): readonly Mark[] {
  const claimants = formatChangesOf(marks).filter((record) =>
    changedTypesOf(record, marks).has(type),
  );
  const below = (record: Mark) =>
    claimants.filter((other) => other !== record && overOf(record).includes(idOf(other))).length;
  return [...claimants].sort((a, b) => below(a) - below(b));
}

/**
 * What a format change's change of a type led to: what the format change recorded over it
 * recorded for the type, or the run's formatting when none was.
 */
export function changedToOf(marks: readonly Mark[], record: Mark, type: string) {
  const chain = chainOf(marks, type);
  const next = chain[chain.indexOf(record) + 1];
  return next ? recordedMarkOf(next, type) : formattingMarkOf(marks, type);
}

/** What a format change does to one type of formatting, as its card names it (DOCE-COMMENTS-2.49). */
export interface SuggestedFormat {
  /** A mark added, removed or changed, or a block's type or attributes set (`set`). */
  readonly change: 'add' | 'remove' | 'change' | 'set';
  /** The mark type's name, such as `strong` or `link`, or a block type's, such as `heading`. */
  readonly type: string;
}

/**
 * What a format change on a run does to each type it changes: adds it where it recorded none,
 * removes it where it led to none, changes it otherwise, as a link's address.
 */
export function formatsOf(record: Mark, marks: readonly Mark[]): SuggestedFormat[] {
  return [...changedTypesOf(record, marks)].map((type) => {
    const before = recordedMarkOf(record, type);
    const after = changedToOf(marks, record, type);
    return { type, change: !before ? 'add' : after ? 'change' : 'remove' };
  });
}

/**
 * A run's marks as rejecting its format changes would leave them: each type the formatting its
 * oldest format change recorded, the changes dropped; its own marks without one.
 */
export function marksBeforeFormatChange(node: ProseMirrorNode): readonly Mark[] {
  const records = formatChangesOf(node.marks);
  if (!records.length) return node.marks;
  const { schema } = node.type;
  const types = new Set(records.flatMap((record) => [...changedTypesOf(record, node.marks)]));
  let marks: readonly Mark[] = node.marks.filter((mark) => !records.includes(mark));
  for (const type of types) {
    const markType = schema.marks[type];
    const oldest = chainOf(node.marks, type)[0];
    if (!markType || !oldest) continue;
    marks = markType.removeFromSet(marks);
    const was = recordedMarkOf(oldest, type);
    if (was) marks = markType.create(was.attrs).addToSet(marks);
  }
  return marks;
}

/**
 * Whether a writer's change of a run's formatting, from `was` to `now`, cannot be recorded over
 * the run's other format changes (DOCE-SUGGESTIONS-4.6): another writer's format change there
 * names no types, as stored before changes could stand on each other; or a type it changes holds
 * the writer's own format change under another writer's, or another writer's that stands over the
 * writer's own on another type, so the writer's could not be over it.
 */
export function cannotRecordFormatting(
  was: readonly Mark[],
  now: readonly Mark[],
  author: string | null,
): boolean {
  const changed = typesBetween(formattingOf(was), formattingOf(now));
  if (!changed.size) return false;
  const records = formatChangesOf(was);
  const own = records.find((record) => record.attrs.dataAuthor === author);
  if (records.some((record) => record !== own && !namedTypes(record))) return true;
  return [...changed].some((type) => {
    const chain = chainOf(was, type);
    if (own && chain.includes(own) && chain.at(-1) !== own) return true;
    return Boolean(own && chain.some((record) => overOf(record).includes(idOf(own))));
  });
}
