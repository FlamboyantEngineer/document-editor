import type { EditorCapabilities } from '../host/capabilities.js';
import { mayChangeComment } from '../host/comment-rules.js';
import type { CommentThread } from '../host/index.js';
import { type Fields, isFields, isMissing, isString } from '../utils/value-guards.js';
import {
  entryOf,
  parseKey,
  readRecordThreads,
  recordAt,
  type RecordKey,
} from './comment-records.js';
import {
  fieldsAt,
  hasConsistentRecords,
  isDiscussionField,
  isInitialThread,
} from './guard-records.js';

export interface GuardPermissions extends Pick<
  EditorCapabilities,
  'edit' | 'suggest' | 'comment' | 'decide'
> {
  /** Host-granted exception for moderating another person's discussions. */
  manageComments?: boolean | undefined;
  /** Trusted restore/import may preserve foreign proposal attribution. */
  manageProposals?: boolean | undefined;
  /**
   * Host-granted exception for naming the assistant that wrote a thread or comment (`agent`) and
   * keeping the host's `meta` on it, as a host's assistant writing in the reader's name does.
   */
  labelAgents?: boolean | undefined;
}

interface CommentGuardOptions {
  before: ReadonlyMap<string, unknown>;
  after: ReadonlyMap<string, unknown>;
  actor: string;
  permissions: GuardPermissions;
}

const equal = <V>(a: V, b: V) => JSON.stringify(a) === JSON.stringify(b);
const nameOf = (kind: string, thread: string) => JSON.stringify([kind, thread]);

function ownsThread(thread: string, options: CommentGuardOptions): boolean {
  const name = nameOf('thread', thread);
  const records = isMissing(options.before.get(name)) ? options.after : options.before;
  return (
    options.permissions.manageComments === true || fieldsAt(records, name).author === options.actor
  );
}

// Whether a record keeps the assistant and the host's meta it had: only a writer the host lets
// label records (`labelAgents`) sets or changes them.
function keepsLabels(was: Fields, now: Fields, options: CommentGuardOptions): boolean {
  if (options.permissions.labelAgents === true) return true;
  return equal(was.agent, now.agent) && equal(was.meta, now.meta);
}

// Whether a thread is deleted: a removal record says who deleted it and when.
const isDeleted = (records: ReadonlyMap<string, unknown>, thread: string) =>
  records.has(nameOf('removed', thread));

// The threads as they were before the change, read once for all the comments it changes.
const threadsBefore = new WeakMap<ReadonlyMap<string, unknown>, Map<string, CommentThread>>();
function threadBefore(thread: string, options: CommentGuardOptions): CommentThread | undefined {
  let threads = threadsBefore.get(options.before);
  if (!threads) {
    threads = new Map(readRecordThreads(options.before).map((each) => [each.id, each]));
    threadsBefore.set(options.before, threads);
  }
  return threads.get(thread);
}

// Deleting a thread: its owner, or a moderator, says once who deleted it and when; the thread and
// its comments stay as they are.
function checkRemoval(thread: string, options: CommentGuardOptions): boolean {
  const name = nameOf('removed', thread);
  return (
    options.before.get(name) === undefined &&
    fieldsAt(options.after, name).by === options.actor &&
    options.after.has(nameOf('thread', thread)) &&
    ownsThread(thread, options)
  );
}

// A comment is written by its author, then changed or deleted only as `mayChangeComment` allows:
// by its author or a moderator. A deleted comment stays as a record of it, text and all, and is
// never taken out or changed again.
function checkEntry(
  key: readonly ['entry', string, string],
  options: CommentGuardOptions,
): boolean {
  const { before, after, actor, permissions } = options;
  const name = JSON.stringify(key);
  const previous = entryOf(key[2], recordAt(before, name));
  const current = entryOf(key[2], recordAt(after, name));
  if (!current || !after.has(nameOf('thread', key[1])) || isDeleted(after, key[1])) return false;
  if (!keepsLabels(fieldsAt(before, name), fieldsAt(after, name), options)) return false;
  if (!previous) return current.author === actor && current.deletedAt === undefined;
  const thread = threadBefore(key[1], options);
  const moderates = permissions.manageComments === true;
  if (!thread || !mayChangeComment(thread, previous, { me: actor, moderates })) return false;
  if (current.author !== previous.author || current.createdAt !== previous.createdAt) return false;
  if (current.deletedAt === undefined) return current.deletedBy === undefined;
  return (
    current.deletedBy === actor &&
    current.text === previous.text &&
    current.editedAt === previous.editedAt
  );
}

function checkThread(key: RecordKey, options: CommentGuardOptions): boolean {
  const { before, after, actor } = options;
  const name = JSON.stringify(key);
  const was = before.get(name);
  const next = after.get(name);
  // A thread's record is written once and kept, deleted or not.
  if (was !== undefined) return false;
  if (isDeleted(before, key[1]) || isDeleted(after, key[1])) return false;
  return (
    fieldsAt(after, name).author === actor &&
    keepsLabels({}, fieldsAt(after, name), options) &&
    isString(fieldsAt(after, name).createdAt) &&
    isString(fieldsAt(after, name).quote) &&
    isInitialThread(next)
  );
}

function checkOwnedField(key: RecordKey, options: CommentGuardOptions): boolean {
  const { before, after, actor } = options;
  const name = JSON.stringify(key);
  const next = after.get(name);
  if (key[0] === 'removed') return checkRemoval(key[1], options);
  if (!after.has(nameOf('thread', key[1])) || isDeleted(after, key[1])) return false;
  if (next !== undefined && !isDiscussionField(key[0], next)) return false;
  if (key[0] === 'state') return next === undefined || fieldsAt(after, name).by === actor;
  if (key[0] === 'decision')
    return (
      options.permissions.decide && fieldsAt(next === undefined ? before : after, name).by === actor
    );
  return ownsThread(key[1], options) && (next === undefined || isString(fieldsAt(after, name).at));
}

// Whether a target or quote record says where a thread's text is: a target with its text's ranges,
// or a quote, not one taken away or emptied.
const placesThread = (kind: string, record: Fields) =>
  isDiscussionField(kind, record) && (kind === 'quote' || record.value !== null);

// A thread's target and quote say where its text is in the document, and a writer who may change
// that text moves it: their editor writes them again for any thread, whoever started it, while the
// thread is not deleted (DOCE-COLLAB-7.6). Taking one away or emptying it stays with the thread's
// owner.
function checkPlacement(key: RecordKey, options: CommentGuardOptions): boolean {
  const { after, permissions } = options;
  const next = after.get(JSON.stringify(key));
  const movesText = permissions.edit || permissions.suggest;
  if (
    movesText &&
    next !== undefined &&
    after.has(nameOf('thread', key[1])) &&
    !isDeleted(after, key[1]) &&
    isFields(next) &&
    placesThread(key[0], next)
  )
    return true;
  return permissions.comment && checkOwnedField(key, options);
}

function checkReaction(
  key: readonly ['reaction', string, string, string, string],
  options: CommentGuardOptions,
): boolean {
  const { before, after, actor } = options;
  const next = after.get(JSON.stringify(key));
  if (!after.has(nameOf('thread', key[1])) || isDeleted(after, key[1])) return false;
  // The reactions to a deleted comment go with it, as whoever deletes it takes them; one to a
  // comment that is not there is only ever taken away.
  const entryName = JSON.stringify(['entry', key[1], key[2]]);
  const entry = after.get(entryName);
  if (key[2] && entry === undefined) return next === undefined;
  const deletion = fieldsAt(after, entryName);
  if (key[2] && deletion.deletedAt !== undefined)
    return (
      next === undefined &&
      (key[4] === actor ||
        (deletion.deletedBy === actor && fieldsAt(before, entryName).deletedAt === undefined))
    );
  return key[4] === actor && (next === true || next === undefined);
}

// Whether a change records or takes back a decision on a thread.
const changesDecision = (thread: string, { before, after }: CommentGuardOptions) =>
  !equal(before.get(nameOf('decision', thread)), after.get(nameOf('decision', thread)));

// Whether a decision recorded keeps the state record it found, or null where there was none, so
// taking it back returns the thread to that state (DOCE-COMMENTS-2.46). A decision of an earlier
// editor keeps none.
function keepsStateFound(thread: string, { before, after }: CommentGuardOptions): boolean {
  const decision = after.get(nameOf('decision', thread));
  const found = fieldsAt(after, nameOf('decision', thread)).before;
  if (decision === undefined || found === undefined) return true;
  return equal(found, before.get(nameOf('state', thread)) ?? null);
}

// Whether a state goes with the reader's own decision: resolved by them as they record it, or, as
// they take it back, the state the decision found, which a reader who may decide but not comment
// writes too (DOCE-COMMENTS-2.42, DOCE-COMMENTS-2.46). A decision that kept no state leaves the
// thread open by them.
function isDecisionState(key: RecordKey, options: CommentGuardOptions): boolean {
  if (key[0] !== 'state' || !options.permissions.decide) return false;
  const decisionName = nameOf('decision', key[1]);
  const name = JSON.stringify(key);
  const next = options.after.get(name);
  const state = fieldsAt(options.after, name);
  if (options.after.get(decisionName) !== undefined) {
    return (
      fieldsAt(options.after, decisionName).by === options.actor &&
      state.by === options.actor &&
      state.state === 'resolved'
    );
  }
  const before = fieldsAt(options.before, decisionName);
  if (before.by !== options.actor) return false;
  const found = before.before;
  if (found === undefined) return state.by === options.actor && state.state === 'open';
  return (
    isLeftByDecision(fieldsAt(options.before, name), before) &&
    (found === null ? next === undefined : equal(next, found))
  );
}

// Whether a thread's state is still the one its decision left: resolved by the decider, then.
function isLeftByDecision(state: Fields, decision: Fields): boolean {
  return state.state === 'resolved' && state.by === decision.by && state.at === decision.at;
}

// A state written with a decision: the one the decision rule allows, on a thread still there.
function checkDecisionState(key: RecordKey, options: CommentGuardOptions): boolean {
  const next = options.after.get(JSON.stringify(key));
  return (
    isDecisionState(key, options) &&
    options.after.has(nameOf('thread', key[1])) &&
    !isDeleted(options.after, key[1]) &&
    (next === undefined || isDiscussionField('state', next))
  );
}

function checkRecord(name: string, options: CommentGuardOptions): boolean {
  const { before, after, permissions } = options;
  const next = after.get(name);
  if (equal(before.get(name), next)) return true;
  const key = parseKey(name);
  if (!key) return false;
  if (key[0] === 'decision')
    return checkOwnedField(key, options) && keepsStateFound(key[1], options);
  if (key[0] === 'target' || key[0] === 'quote') return checkPlacement(key, options);
  if (key[0] === 'state' && changesDecision(key[1], options))
    return checkDecisionState(key, options);
  if (!permissions.comment) return false;
  if (key[0] === 'entry') return checkEntry(key, options);
  if (key[0] === 'thread') return checkThread(key, options);
  if (key[0] === 'reaction') return checkReaction(key, options);
  return checkOwnedField(key, options);
}

/** Enforces immutable attribution and ownership on independently encoded discussion records. */
export function checkCommentChanges(options: CommentGuardOptions): boolean {
  return (
    hasConsistentRecords(options.after) &&
    [...new Set([...options.before.keys(), ...options.after.keys()])].every((name) =>
      checkRecord(name, options),
    )
  );
}

// The records as the writer could have read them before another writer's change crossed theirs:
// without the deletions the change leaves as they are, and without the threads it starts that the
// room already held, as when two writers' editors start one suggestion's thread again at once.
function readingBeforeCrossing(options: CommentGuardOptions): CommentGuardOptions | null {
  const before = new Map(options.before);
  const after = new Map(options.after);
  let crossed = false;
  for (const [name, value] of options.before) {
    const key = parseKey(name);
    const next = options.after.get(name);
    if (key?.[0] === 'removed' && equal(value, next)) {
      before.delete(name);
      after.delete(name);
      crossed = true;
    } else if (
      key?.[0] === 'thread' &&
      !equal(value, next) &&
      fieldsAt(options.after, name).author === options.actor
    ) {
      before.delete(name);
      crossed = true;
    }
  }
  return crossed ? { ...options, before, after } : null;
}

/**
 * Whether a comment change the guard refuses is one the writer may make on the room as it stood
 * before another writer's change crossed it: written to a thread deleted meanwhile, or starting a
 * thread another writer started at once. The room refuses it for its merge, not for the writer's
 * rights (DOCE-COLLAB-7.6).
 */
export function isCrossedCommentChange(options: CommentGuardOptions): boolean {
  const reading = readingBeforeCrossing(options);
  return reading !== null && checkCommentChanges(reading);
}
