// A comment store kept in a shared room's `comments` type (decision D29), so threads reach every
// writer with the document and a commenter, who may write only that type, can keep them. Each
// thread, each field of it that changes, each comment and each reaction is its own attribute, so
// two people changing one thread at once both keep what they did (`comment-records.ts`).

import type { Doc, Type } from '@y/y';
import { toHexString } from 'lib0/buffer';
import type { IdentityAdapter } from '../host/adapters.js';
import { mayChangeComment } from '../host/comment-rules.js';
import type {
  CommentEntry,
  CommentStoreAdapter,
  CommentThread,
  HostResult,
} from '../host/index.js';
import { type Fields, isFields, isObject, type JsonValue } from '../utils/value-guards.js';
import {
  entryOf,
  keyOf,
  parseKey,
  readRoomThreads,
  type RecordKey,
  roomRecord,
  type ThreadFieldKind,
} from './comment-records.js';
import { checkCommentChanges, type GuardPermissions } from './guard-comments.js';
import { readGuardRecords } from './guard-snapshots.js';
import { resolveRoomScope, type RoomScope } from './room-scope.js';

/** The room's shared document and how the store tells time and makes ids. */
export interface RoomCommentStoreOptions {
  /** The shared document, such as a room provider's; the threads are its `comments` type. */
  doc: Doc;
  /** Shared handles for an embedded document field. */
  scope?: RoomScope | undefined;
  identity: IdentityAdapter;
  /** The time a change is made at. Defaults to now. */
  now?: (() => Date) | undefined;
  /** A new comment's id. Defaults to a random one. */
  createId?: (() => string) | undefined;
  /**
   * Whether the reader moderates the comments: changes and deletes anyone's. The room's write
   * guard must grant it too (`manageComments`).
   */
  moderates?: boolean | undefined;
  /**
   * What the room's write guard lets the reader do (the guard's `permissions` for them), read at
   * each change. Given, the store makes no change the guard would refuse it: it answers `denied`
   * and the room never hears of it, so an editor's upkeep of the threads cannot cost the reader
   * the connection (DOCE-COMMENTS-2.39).
   */
  permissions?: (() => GuardPermissions) | undefined;
}

function missing<T>(id: string): HostResult<T> {
  return { ok: false, error: { kind: 'not-found', message: `No thread with id ${id}.` } };
}

const denied: HostResult<CommentThread> = { ok: false, error: { kind: 'denied' } };

// A random id of 128 bits. `crypto.randomUUID` gives one too, but only in a secure context, and
// a document may be shown outside one.
function createRandomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return toHexString(bytes);
}

/** One change of a record: its name, and its value, or `undefined` to take it away. */
type RecordChange = readonly [name: string, value: unknown];

/** What the store's changes act through: the type, the writer, the reader and the time. */
interface Room {
  type: Type;
  /** Makes the changes in one transaction; false, making none, when the guard would refuse them. */
  write: (changes: readonly RecordChange[]) => boolean;
  me: () => string;
  stamp: () => string;
  /** Whether the type holds the thread, and it was not deleted. */
  has: (threadId: string) => boolean;
  found: (threadId: string) => HostResult<CommentThread>;
  /** Whether the reader moderates the comments. */
  moderates: boolean;
}
const field = <T extends object>(
  threadId: string,
  kind: ThreadFieldKind,
  record: T,
): RecordChange => [keyOf([kind, threadId]), roomRecord(record)];

// The changes to a thread's own fields: resolving, deciding and updating it. Each field is
// written apart from the thread's record, with when it was set, so that two writers changing
// different fields at once, or one changing a field while another removes the thread, undo nothing.
function fieldChanges(
  room: Room,
): Pick<CommentStoreAdapter, 'setState' | 'decide' | 'undecide' | 'update'> {
  const { type, write, me, stamp, has, found } = room;
  const change = (threadId: string, changes: readonly RecordChange[]) => {
    if (!has(threadId)) return Promise.resolve(missing<CommentThread>(threadId));
    return Promise.resolve(write(changes) ? found(threadId) : denied);
  };
  // The record a key holds; no fields where it holds none.
  const recordUnder = (key: string): Fields => {
    const stored: unknown = type.getAttr(key);
    return isFields(stored) ? stored : {};
  };
  const state = (threadId: string, value: CommentThread['state']) =>
    field(threadId, 'state', { state: value, by: me(), at: stamp() });
  // The state record a decision found, as it was, or open by the reader for a decision that kept
  // none; nothing while somebody opened or resolved the thread since the decision.
  const restoredState = (threadId: string): RecordChange[] => {
    const decision = recordUnder(keyOf(['decision', threadId]));
    const current = recordUnder(keyOf(['state', threadId]));
    const left =
      current.state === 'resolved' && current.by === decision.by && current.at === decision.at;
    if (!left) return [];
    if (decision.before === undefined) return [state(threadId, 'open')];
    const { before } = decision;
    const restored = isObject(before) ? roomRecord(before) : undefined;
    return [[keyOf(['state', threadId]), restored]];
  };
  return {
    setState: (_documentId, threadId, value) => change(threadId, [state(threadId, value)]),
    // The decision keeps the state record it found, or null where the thread's own record held
    // the state; taking it back writes that again (DOCE-COMMENTS-2.46).
    decide: (_documentId, { threadId, ...decision }) => {
      const [by, at] = [me(), stamp()];
      const before: unknown = type.getAttr(keyOf(['state', threadId])) ?? null;
      return change(threadId, [
        field(threadId, 'state', { state: 'resolved', by, at }),
        field(threadId, 'decision', { ...decision, by, at, before }),
      ]);
    },
    undecide: (_documentId, threadId) =>
      change(threadId, [...restoredState(threadId), [keyOf(['decision', threadId]), undefined]]),
    update: (_documentId, threadId, fields) =>
      change(
        threadId,
        (['quote', 'target', 'change'] as const).flatMap((kind) =>
          fields[kind] === undefined
            ? []
            : [field(threadId, kind, { value: fields[kind], at: stamp() })],
        ),
      ),
  };
}

// Makes record changes in one transaction of the reader's, after asking the guard's rule when the
// store was told what the guard lets the reader do (DOCE-COMMENTS-2.39).
function recordWriter(
  doc: Doc,
  type: Type,
  { me, permissions }: { me: () => string; permissions: (() => GuardPermissions) | undefined },
): Room['write'] {
  const origin = { roomComments: true };
  return (changes) => {
    if (permissions) {
      const before = readGuardRecords(type);
      const after = new Map(before);
      for (const [name, value] of changes)
        if (value === undefined) after.delete(name);
        else after.set(name, value);
      if (!checkCommentChanges({ before, after, actor: me(), permissions: permissions() }))
        return false;
    }
    doc.transact(() => {
      for (const [name, value] of changes)
        if (value === undefined) type.deleteAttr(name);
        else type.setAttr(name, value);
    }, origin);
    return true;
  };
}

/**
 * A comment store over a shared room's `comments` type: every writer's threads, attributed to the
 * reader, told to each subscriber as they change, by anyone. The room is the document, so the
 * document id the editor passes is not needed.
 */
export function createRoomCommentStore({
  doc,
  scope,
  identity,
  now = () => new Date(),
  createId = createRandomId,
  moderates = false,
  permissions,
}: RoomCommentStoreOptions): CommentStoreAdapter {
  const type = resolveRoomScope(doc, scope).comments;
  const me = () => identity.currentPerson().id;
  const stamp = () => now().toISOString();
  const write = recordWriter(doc, type, { me, permissions });
  const held = (kind: 'thread' | 'removed', threadId: string) =>
    type.getAttr(keyOf([kind, threadId])) !== undefined;
  const has = (threadId: string) => held('thread', threadId) && !held('removed', threadId);
  const found = (threadId: string): HostResult<CommentThread> => {
    const thread = readRoomThreads(type).find((each) => each.id === threadId);
    return thread ? { ok: true, value: thread } : missing(threadId);
  };
  const room: Room = { type, write, me, stamp, has, found, moderates };
  const entry = (threadId: string, text: string, id = createId()): RecordChange => [
    keyOf(['entry', threadId, id]),
    { id, author: me(), text, createdAt: stamp() },
  ];
  return {
    list: () => Promise.resolve({ ok: true, value: readRoomThreads(type) }),
    create: (_documentId, { text, suggestion = null, ...fields }) => {
      // A removed thread's id is not taken again: its mark would hide the new thread.
      if (held('thread', fields.id) || held('removed', fields.id))
        return Promise.resolve({ ok: false, error: { kind: 'conflict' } });
      const at = stamp();
      const record = roomRecord({
        ...fields,
        suggestion,
        state: 'open' as const,
        author: me(),
        createdAt: at,
        updatedAt: at,
      });
      const changes: RecordChange[] = [[keyOf(['thread', fields.id]), record]];
      if (text) changes.push(entry(fields.id, text));
      return Promise.resolve(write(changes) ? found(fields.id) : denied);
    },
    reply: (_documentId, { threadId, text, id }) => {
      if (!has(threadId)) return Promise.resolve(missing(threadId));
      // A retry of a reply the room already holds adds nothing.
      const held = id !== undefined && type.getAttr(keyOf(['entry', threadId, id])) !== undefined;
      if (!held && !write([entry(threadId, text, id)])) return Promise.resolve(denied);
      return Promise.resolve(found(threadId));
    },
    ...fieldChanges(room),
    remove: (_documentId, threadId) => {
      const thread = found(threadId);
      if (!thread.ok || !has(threadId)) return Promise.resolve(missing(threadId));
      if (!moderates && thread.value.author !== me())
        return Promise.resolve({ ok: false, error: { kind: 'denied' } });
      // The thread stays, with its comments, deleted by the reader and now.
      if (!write([[keyOf(['removed', threadId]), { by: me(), at: stamp() }]]))
        return Promise.resolve({ ok: false, error: { kind: 'denied' } });
      return Promise.resolve({ ok: true, value: null });
    },
    ...entryChanges(room),
    subscribe: (_documentId, onThreads) => {
      const tell = () => onThreads(readRoomThreads(type));
      type.observe(tell);
      return () => type.unobserve(tell);
    },
  };
}

// The deletions of the records whose keys `matches` takes.
function deletedRecords(type: Type, matches: (key: RecordKey) => boolean): RecordChange[] {
  const changes: RecordChange[] = [];
  type.forEachAttr((_value: JsonValue, name: string | number) => {
    const key = parseKey(String(name));
    if (key && matches(key)) changes.push([String(name), undefined]);
  });
  return changes;
}

// The changes to one comment: editing and deleting the reader's own, and reacting to a comment or,
// without one, to the thread.
function entryChanges({
  type,
  write,
  me,
  stamp,
  has,
  found,
  moderates,
}: Room): Pick<CommentStoreAdapter, 'edit' | 'removeEntry' | 'react'> {
  // A comment the reader may change, or why they may not: their own, and a reply only while it is
  // the last one left in an open thread; any, for a moderator.
  const own = (
    threadId: string,
    entryId: string,
  ): { key: string; entry: CommentEntry } | { refused: HostResult<CommentThread> } => {
    const key = keyOf(['entry', threadId, entryId]);
    const stored: unknown = type.getAttr(key);
    const entry = entryOf(entryId, isFields(stored) ? stored : undefined);
    const thread = found(threadId);
    if (!entry || entry.deletedAt || !thread.ok || !has(threadId))
      return { refused: missing<CommentThread>(entryId) };
    return mayChangeComment(thread.value, entry, { me: me(), moderates })
      ? { key, entry }
      : { refused: denied };
  };
  return {
    edit: (_documentId, { threadId, entryId, text }) => {
      const mine = own(threadId, entryId);
      if ('refused' in mine) return Promise.resolve(mine.refused);
      if (!write([[mine.key, { ...mine.entry, text, editedAt: stamp() }]]))
        return Promise.resolve(denied);
      return Promise.resolve(found(threadId));
    },
    removeEntry: (_documentId, { threadId, entryId }) => {
      const mine = own(threadId, entryId);
      if ('refused' in mine) return Promise.resolve(mine.refused);
      // The comment stays as a record of it, deleted by the reader and now; its reactions go.
      const changes: RecordChange[] = [
        [mine.key, { ...mine.entry, deletedBy: me(), deletedAt: stamp() }],
        ...deletedRecords(
          type,
          ([kind, thread, entry]) =>
            kind === 'reaction' && thread === threadId && entry === entryId,
        ),
      ];
      return Promise.resolve(write(changes) ? found(threadId) : denied);
    },
    react: (_documentId, { threadId, entryId = '', emoji, reacted }) => {
      const thread = found(threadId);
      if (!thread.ok) return Promise.resolve(thread);
      // A deleted thread or comment takes no reactions.
      const entry = entryId ? thread.value.entries.find((each) => each.id === entryId) : null;
      if (!has(threadId) || entry?.deletedAt || (entryId && !entry))
        return Promise.resolve(missing<CommentThread>(entryId || threadId));
      const key = keyOf(['reaction', threadId, entryId, emoji, me()]);
      if (!write([[key, reacted ? true : undefined]])) return Promise.resolve(denied);
      return Promise.resolve(found(threadId));
    },
  };
}
