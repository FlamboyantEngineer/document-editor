// The records a shared room's `comments` type keeps (decision D29), and the threads read from
// them. A thread's record is written once, when the thread starts; each field of it that changes
// later, each comment and each reaction is an attribute of its own, so what two people change at
// once in one thread both stays. Anyone who may comment writes that type, and an older editor may
// have written it too, so every value is read as untrusted: a record that is not one of its kind
// is left out, and never stops the others from being read.

import type { Type } from '@y/y';
import type {
  CommentChange,
  CommentDecision,
  CommentEntry,
  CommentStateBefore,
  CommentTarget,
  CommentTargetRange,
  CommentThread,
} from '../host/index.js';
import { type Fields, isFields, isNumber, isString } from '../utils/value-guards.js';

/** A field of a thread that changes after it starts, kept apart from the thread's record. */
export type ThreadFieldKind = 'state' | 'decision' | 'quote' | 'target' | 'change';

/**
 * The attributes of the `comments` type, by kind: a thread, a field of it set since, who deleted a
 * thread and when, one of its comments, a reaction.
 */
export type RecordKey =
  | readonly ['thread' | ThreadFieldKind | 'removed', string]
  | readonly ['entry', string, string]
  | readonly ['reaction', string, string, string, string];

const keyLengths = new Map<string, number>([
  ['thread', 2],
  ['state', 2],
  ['decision', 2],
  ['quote', 2],
  ['target', 2],
  ['change', 2],
  ['removed', 2],
  ['entry', 3],
  ['reaction', 5],
]);

const changeKinds: ReadonlySet<unknown> = new Set(['insert', 'delete', 'replace', 'format']);

const isChangeKind = (value: unknown): value is CommentChange['kind'] => changeKinds.has(value);

/** A record's attribute name. */
export const keyOf = (key: RecordKey): string => JSON.stringify(key);

// Whether a value is a record's key: its kind's name, then as many names as that kind's keys hold.
const isRecordKey = (value: unknown): value is RecordKey =>
  Array.isArray(value) &&
  value.every((part) => isString(part)) &&
  keyLengths.get(String(value[0])) === value.length;

/** The record an attribute name is the key of; null for any other name. */
export function parseKey(name: string): RecordKey | null {
  try {
    const key: unknown = JSON.parse(name);
    return isRecordKey(key) ? key : null;
  } catch {
    return null;
  }
}

/** A record without the fields that hold nothing, as the shared document keeps plain values only. */
function plain<T extends object>(record: T): T {
  const copy = { ...record };
  for (const [key, value] of Object.entries(copy))
    if (value === undefined) Reflect.deleteProperty(copy, key);
  return copy;
}

// Yjs keeps attributes by reference. Detach values crossing the room boundary.
export const roomRecord = <T extends object>(record: T): T => plain(structuredClone(record));

// A record's `meta` field, detached from the record.
function metaIn({ meta }: Fields) {
  return isFields(meta) ? structuredClone(meta) : undefined;
}

// A record's field that holds text; undefined where it holds anything else.
function textIn(fields: Fields, name: string): string | undefined {
  const value = fields[name];
  return isString(value) ? value : undefined;
}

/** The record a map of records holds under `name`; undefined where it holds something else. */
export function recordAt(records: ReadonlyMap<string, unknown>, name: string): Fields | undefined {
  const value = records.get(name);
  return isFields(value) ? value : undefined;
}

function rangeOf({ element, start, end, text }: Fields): CommentTargetRange | null {
  if (!isString(element) || !isString(text)) return null;
  if (!isNumber(start) || !isNumber(end)) return null;
  return { element, start, end, text };
}

// A record's field that may be absent (undefined), cleared (null) or a record of its kind, read by
// `read`; one that is none of these counts as absent.
function optional<T>(
  fields: Fields,
  name: string,
  read: (record: Fields) => T | null,
): T | null | undefined {
  const value = fields[name];
  if (value === null) return null;
  return isFields(value) ? (read(value) ?? undefined) : undefined;
}

function targetOf({ ranges, quote }: Fields): CommentTarget | null {
  if (!Array.isArray(ranges) || !isString(quote)) return null;
  const records = ranges.filter(isFields);
  if (records.length !== ranges.length) return null;
  const read = records.map(rangeOf);
  return read.every((range) => range !== null) ? { ranges: read, quote } : null;
}

function changeOf(fields: Fields): CommentChange | null {
  if (!isChangeKind(fields.kind)) return null;
  return plain({
    kind: fields.kind,
    inserted: textIn(fields, 'inserted'),
    deleted: textIn(fields, 'deleted'),
  });
}

// The state record a decision found: null where the thread's record held it, absent if unreadable.
function stateBeforeIn({ before }: Fields): CommentStateBefore | null | undefined {
  if (before === null) return null;
  if (!isFields(before) || (before.state !== 'open' && before.state !== 'resolved'))
    return undefined;
  return plain<CommentStateBefore>({
    state: before.state,
    by: textIn(before, 'by'),
    at: textIn(before, 'at'),
  });
}

function decisionOf(fields: Fields): CommentDecision | null {
  const { decision, suggestion, by, at } = fields;
  if (decision !== 'accept' && decision !== 'reject') return null;
  if (!isString(suggestion) || !isString(by) || !isString(at)) return null;
  return plain<CommentDecision>({
    decision,
    suggestion,
    by,
    at,
    dependsOn: textIn(fields, 'dependsOn'),
    before: stateBeforeIn(fields),
  });
}

// The thread a record under a thread's key holds: the thread its key names, whatever id the record
// gives, with what it quotes; null for a record without a quote.
function threadOf(id: string, fields: Fields): CommentThread | null {
  if (!isString(fields.quote)) return null;
  return plain<CommentThread>({
    id,
    state: fields.state === 'resolved' ? 'resolved' : 'open',
    quote: fields.quote,
    suggestion: textIn(fields, 'suggestion') ?? null,
    entries: [],
    scope: fields.scope === 'text' || fields.scope === 'document' ? fields.scope : undefined,
    target: optional(fields, 'target', targetOf),
    author: textIn(fields, 'author'),
    createdAt: textIn(fields, 'createdAt'),
    updatedAt: textIn(fields, 'updatedAt'),
    resolvedBy: textIn(fields, 'resolvedBy'),
    resolvedAt: textIn(fields, 'resolvedAt'),
    change: optional(fields, 'change', changeOf),
    decision: optional(fields, 'decision', decisionOf),
    automatic: fields.automatic === true ? true : undefined,
    agent: textIn(fields, 'agent'),
    meta: metaIn(fields),
  });
}

/** The comment a record under a comment's key holds; null where there is no such record. */
export function entryOf(id: string, fields: Fields | undefined): CommentEntry | null {
  if (!fields) return null;
  const { author, text, createdAt } = fields;
  if (!isString(author) || !isString(text) || !isString(createdAt)) return null;
  return plain<CommentEntry>({
    id,
    author,
    text,
    createdAt,
    editedAt: textIn(fields, 'editedAt'),
    agent: textIn(fields, 'agent'),
    meta: metaIn(fields),
    deletedBy: textIn(fields, 'deletedBy'),
    deletedAt: textIn(fields, 'deletedAt'),
  });
}

// A thread changed at `at`, when that is later than its record says.
function touch(thread: CommentThread, at: string | undefined): void {
  if (at !== undefined && at > (thread.updatedAt ?? '')) thread.updatedAt = at;
}

// Sets a thread's field from the record kept apart for it, which says when it was set; a record
// that does not hold the field leaves the thread as its own record has it.
const fieldReaders: Record<ThreadFieldKind, (thread: CommentThread, fields: Fields) => void> = {
  state(thread, fields) {
    const { state } = fields;
    if (state !== 'open' && state !== 'resolved') return;
    thread.state = state;
    thread.resolvedBy = state === 'resolved' ? textIn(fields, 'by') : undefined;
    thread.resolvedAt = state === 'resolved' ? textIn(fields, 'at') : undefined;
    touch(thread, textIn(fields, 'at'));
  },
  decision(thread, fields) {
    const decision = decisionOf(fields);
    if (!decision) return;
    thread.decision = decision;
    touch(thread, decision.at);
  },
  quote(thread, fields) {
    if (!isString(fields.value)) return;
    thread.quote = fields.value;
    touch(thread, textIn(fields, 'at'));
  },
  target(thread, fields) {
    const target = optional(fields, 'value', targetOf);
    if (target === undefined) return;
    thread.target = target;
    touch(thread, textIn(fields, 'at'));
  },
  change(thread, fields) {
    const change = optional(fields, 'value', changeOf);
    if (change === undefined) return;
    thread.change = change;
    touch(thread, textIn(fields, 'at'));
  },
};

const isFieldKind = (kind: RecordKey[0]): kind is ThreadFieldKind =>
  Object.hasOwn(fieldReaders, kind);

// A record by its key; null where the key holds a value that is not a record.
type Stored = readonly [key: RecordKey, record: Fields | null];

function recordsOf(type: Type): Stored[] {
  const records: Stored[] = [];
  type.forEachAttr((value, name) => {
    const key = parseKey(String(name));
    if (key) records.push([key, isFields(value) ? value : null]);
  });
  return records;
}

function readRecords(records: ReadonlyMap<string, unknown>): Stored[] {
  return [...records.keys()].flatMap((name) => {
    const key = parseKey(name);
    return key ? [[key, recordAt(records, name) ?? null] as const] : [];
  });
}

// The threads by id, each as its record has it with the fields set since; a deleted thread, which
// a removal record marks, is deleted by whom and when it says, whatever its fields say.
function threadsOf(records: readonly Stored[]): Map<string, CommentThread> {
  const threads = new Map<string, CommentThread>();
  for (const [key, value] of records) {
    const thread = key[0] === 'thread' && value ? threadOf(key[1], value) : null;
    if (thread) threads.set(thread.id, thread);
  }
  for (const [[kind, id], fields] of records) {
    const thread = threads.get(id);
    if (thread && fields && isFieldKind(kind)) fieldReaders[kind](thread, fields);
  }
  for (const [[kind, id], value] of records) {
    const thread = kind === 'removed' ? threads.get(id) : undefined;
    if (!thread) continue;
    const fields = value ?? {};
    Object.assign(thread, { state: 'deleted', resolvedBy: undefined, resolvedAt: undefined });
    Object.assign(thread, { deletedBy: textIn(fields, 'by'), deletedAt: textIn(fields, 'at') });
  }
  return threads;
}

// The comments by thread, then by id.
function entriesOf(records: readonly Stored[]): Map<string, Map<string, CommentEntry>> {
  const entries = new Map<string, Map<string, CommentEntry>>();
  for (const [key, value] of records) {
    const entry = key[0] === 'entry' ? entryOf(key[2], value ?? undefined) : null;
    if (!entry) continue;
    const ofThread = entries.get(key[1]) ?? new Map<string, CommentEntry>();
    entries.set(key[1], ofThread.set(entry.id, entry));
  }
  return entries;
}

/** Every thread the `comments` type holds, comments oldest first. */
export function readRoomThreads(type: Type): CommentThread[] {
  return threadsFrom(recordsOf(type));
}

/** Every thread records by attribute name hold, as `readRoomThreads` reads them. */
export function readRecordThreads(records: ReadonlyMap<string, unknown>): CommentThread[] {
  return threadsFrom(readRecords(records));
}

// Collect people per target and emoji before sorting each list once.
function attachReactions(
  records: readonly Stored[],
  threads: Map<string, CommentThread>,
  entries: Map<string, Map<string, CommentEntry>>,
) {
  const byTarget = new Map<CommentThread | CommentEntry, Map<string, string[]>>();
  for (const [key] of records) {
    if (key[0] !== 'reaction') continue;
    const [, threadId, entryId, emoji, person] = key;
    const target = entryId ? entries.get(threadId)?.get(entryId) : threads.get(threadId);
    if (!target || (entryId && target.deletedAt)) continue;
    let groups = byTarget.get(target);
    if (!groups) {
      groups = new Map();
      byTarget.set(target, groups);
    }
    const people = groups.get(emoji);
    if (people) people.push(person);
    else groups.set(emoji, [person]);
  }
  for (const [target, groups] of byTarget)
    target.reactions = Object.fromEntries(
      [...groups].map(([emoji, people]) => [emoji, people.sort()]),
    );
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function threadsFrom(records: readonly Stored[]): CommentThread[] {
  const threads = threadsOf(records);
  const entries = entriesOf(records);
  attachReactions(records, threads, entries);
  return [...threads.values()].map((thread) => {
    const listed = [...(entries.get(thread.id)?.values() ?? [])];
    // By code point, as every writer of a room orders them, whatever the browser's language.
    listed.sort((a, b) => compareText(a.createdAt, b.createdAt) || compareText(a.id, b.id));
    return plain({ ...thread, entries: listed });
  });
}
