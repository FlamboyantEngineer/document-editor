import { type Fields, isBoolean, isFields, isNumber, isString } from '../utils/value-guards.js';
import { parseKey, recordAt, type RecordKey } from './comment-records.js';

/** The fields of the record `records` hold under `name`; none where it holds no record. */
export const fieldsAt = (records: ReadonlyMap<string, unknown>, name: string): Fields =>
  recordAt(records, name) ?? {};

const recordFields = new Map<string, readonly string[]>([
  [
    'thread',
    [
      'id',
      'quote',
      'suggestion',
      'state',
      'author',
      'createdAt',
      'updatedAt',
      'scope',
      'target',
      'change',
      'automatic',
      'agent',
      'meta',
    ],
  ],
  [
    'entry',
    ['id', 'author', 'text', 'createdAt', 'editedAt', 'agent', 'meta', 'deletedBy', 'deletedAt'],
  ],
  ['removed', ['by', 'at']],
  ['state', ['state', 'by', 'at']],
  ['decision', ['decision', 'suggestion', 'by', 'at', 'dependsOn', 'before']],
  ['quote', ['value', 'at']],
  ['target', ['value', 'at']],
  ['change', ['value', 'at']],
]);
const hasOnly = (value: unknown, names: readonly string[]): value is Fields =>
  isFields(value) && Object.keys(value).every((key) => names.includes(key));

function isTarget(value: unknown): value is Fields | null {
  if (value === null) return true;
  if (!hasOnly(value, ['ranges', 'quote'])) return false;
  const { ranges, quote } = value;
  if (!isString(quote) || !Array.isArray(ranges)) return false;
  return ranges.every((range) => {
    if (!hasOnly(range, ['element', 'start', 'end', 'text'])) return false;
    const { element, start, end, text } = range;
    return (
      isString(element) &&
      isString(text) &&
      isNumber(start) &&
      Number.isFinite(start) &&
      start >= 0 &&
      isNumber(end) &&
      Number.isFinite(end) &&
      end >= start
    );
  });
}

function isChange(value: unknown): value is Fields | null {
  if (value === null) return true;
  if (!hasOnly(value, ['kind', 'inserted', 'deleted'])) return false;
  const { kind, inserted, deleted } = value;
  return (
    ['insert', 'delete', 'replace', 'format'].includes(String(kind)) &&
    (inserted === undefined || isString(inserted)) &&
    (deleted === undefined || isString(deleted))
  );
}

// A state record: open or resolved, by whom and when.
function isStateRecord(record: unknown): record is Fields {
  return (
    hasOnly(record, recordFields.get('state') ?? []) &&
    isString(record.at) &&
    (record.state === 'open' || record.state === 'resolved') &&
    isString(record.by)
  );
}

/** A field record must be readable rather than silently discarded by the discussion reader. */
export function isDiscussionField(kind: string, record: unknown): record is Fields {
  if (!isFields(record) || !isString(record.at)) return false;
  const value = record;
  if (kind === 'state') return isStateRecord(record);
  if (kind === 'decision')
    return (
      (value.decision === 'accept' || value.decision === 'reject') &&
      isString(value.by) &&
      isString(value.suggestion) &&
      (value.before === undefined || value.before === null || isStateRecord(value.before))
    );
  if (kind === 'quote') return isString(value.value);
  return kind === 'target' ? isTarget(value.value) : isChange(value.value);
}

// The assistant a thread or a comment names is text, and the host's meta a record of its own.
function hasValidLabels({ agent, meta }: Fields): boolean {
  const isRecord = isFields(meta);
  return (agent === undefined || isString(agent)) && (meta === undefined || isRecord);
}

// A thread's or a comment's record names the id its key does, and its labels are well formed.
function hasRecordIdentity(key: RecordKey, value: Fields): boolean {
  if (key[0] === 'thread') return value.id === key[1] && hasValidLabels(value);
  if (key[0] === 'entry') return value.id === key[2] && hasValidLabels(value);
  return true;
}

/** Who deleted a thread and when, as its removal record says. */
function isRemoval(value: unknown): value is Fields {
  return hasOnly(value, ['by', 'at']) && isString(value.by) && isString(value.at);
}

/** Rejects dangling records and removals of threads that are not there. */
export function hasConsistentRecords(records: ReadonlyMap<string, unknown>): boolean {
  for (const [name, value] of records) {
    const key = parseKey(name);
    if (!key) return false;
    const [kind, thread] = key;
    const identified = isFields(value)
      ? hasRecordIdentity(key, value)
      : key[0] !== 'thread' && key[0] !== 'entry';
    if (!identified) return false;
    const allowed = recordFields.get(kind);
    if (allowed && !hasOnly(value, allowed)) return false;
    if (kind === 'removed' && !isRemoval(value)) return false;
    if (!records.has(JSON.stringify(['thread', thread]))) return false;
    if (kind === 'reaction' && key[2] && !records.has(JSON.stringify(['entry', thread, key[2]])))
      return false;
  }
  return true;
}

function hasInitialThreadFields(record: Fields): boolean {
  const validScope =
    record.scope === undefined || record.scope === 'text' || record.scope === 'document';
  const validSuggestion = record.suggestion === null || isString(record.suggestion);
  return (
    validScope &&
    validSuggestion &&
    (record.automatic === undefined || isBoolean(record.automatic)) &&
    (record.updatedAt === undefined || isString(record.updatedAt))
  );
}

/** Initial thread records cannot smuggle a decision or resolved authorship into immutable data. */
export function isInitialThread(record: unknown): record is Fields {
  return (
    isFields(record) &&
    hasInitialThreadFields(record) &&
    record.state === 'open' &&
    record.decision === undefined &&
    record.resolvedBy === undefined &&
    record.resolvedAt === undefined &&
    isString(record.quote) &&
    (record.target === undefined || isTarget(record.target)) &&
    (record.change === undefined || isChange(record.change))
  );
}
