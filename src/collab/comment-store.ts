// A comment store kept in a shared room's `comments` type (decision D29), so threads reach every
// writer with the document and a commenter, who may write only that type, can keep them. Each
// thread, each field of it that changes, each comment and each reaction is its own attribute, so
// two people changing one thread at once both keep what they did (`comment-records.ts`).

import type * as Y from '@y/y';
import { toHexString } from 'lib0/buffer';
import type { IdentityAdapter } from '../host/adapters.js';
import { mayChangeComment } from '../host/comment-rules.js';
import type {
  CommentEntry,
  CommentStoreAdapter,
  CommentThread,
  HostResult,
} from '../host/index.js';
import {
  entryOf,
  keyOf,
  parseKey,
  readRoomThreads,
  type RecordKey,
  roomRecord,
  type ThreadFieldKind,
} from './comment-records.js';
import { resolveRoomScope, type RoomScope } from './room-scope.js';

/** The room's shared document and how the store tells time and makes ids. */
export interface RoomCommentStoreOptions {
  /** The shared document, such as a room provider's; the threads are its `comments` type. */
  doc: Y.Doc;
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

/** What the store's changes act through: the type, the writer, the reader and the time. */
interface Room {
  type: Y.Type;
  write: (change: () => void) => void;
  me: () => string;
  stamp: () => string;
  /** Whether the type holds the thread, and it was not deleted. */
  has: (threadId: string) => boolean;
  found: (threadId: string) => HostResult<CommentThread>;
  /** Whether the reader moderates the comments. */
  moderates: boolean;
}

// The changes to a thread's own fields: resolving, deciding and updating it. Each field is
// written apart from the thread's record, with when it was set, so that two writers changing
// different fields at once, or one changing a field while another removes the thread, undo nothing.
function fieldChanges(room: Room): Pick<CommentStoreAdapter, 'setState' | 'decide' | 'update'> {
  const { type, write, me, stamp, has, found } = room;
  const set = (threadId: string, kind: ThreadFieldKind, record: object) =>
    type.setAttr(keyOf([kind, threadId]), roomRecord(record));
  const change = (threadId: string, make: () => void) => {
    if (!has(threadId)) return Promise.resolve(missing<CommentThread>(threadId));
    write(make);
    return Promise.resolve(found(threadId));
  };
  const setState = (threadId: string, state: CommentThread['state']) =>
    set(threadId, 'state', { state, by: me(), at: stamp() });
  return {
    setState: (_documentId, threadId, state) => change(threadId, () => setState(threadId, state)),
    decide: (_documentId, { threadId, ...decision }) =>
      change(threadId, () => {
        setState(threadId, 'resolved');
        set(threadId, 'decision', { ...decision, by: me(), at: stamp() });
      }),
    update: (_documentId, threadId, fields) =>
      change(threadId, () => {
        for (const kind of ['quote', 'target', 'change'] as const) {
          if (fields[kind] !== undefined) set(threadId, kind, { value: fields[kind], at: stamp() });
        }
      }),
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
}: RoomCommentStoreOptions): CommentStoreAdapter {
  const type = resolveRoomScope(doc, scope).comments;
  const origin = { roomComments: true };
  const me = () => identity.currentPerson().id;
  const stamp = () => now().toISOString();
  const write = (change: () => void) => doc.transact(change, origin);
  const held = (kind: 'thread' | 'removed', threadId: string) =>
    type.getAttr(keyOf([kind, threadId])) !== undefined;
  const has = (threadId: string) => held('thread', threadId) && !held('removed', threadId);
  const found = (threadId: string): HostResult<CommentThread> => {
    const thread = readRoomThreads(type).find((each) => each.id === threadId);
    return thread ? { ok: true, value: thread } : missing(threadId);
  };
  const room: Room = { type, write, me, stamp, has, found, moderates };
  const addEntry = (threadId: string, text: string, id = createId()) => {
    type.setAttr(keyOf(['entry', threadId, id]), { id, author: me(), text, createdAt: stamp() });
  };
  return {
    list: () => Promise.resolve({ ok: true, value: readRoomThreads(type) }),
    create: (_documentId, { text, suggestion = null, ...fields }) => {
      // A removed thread's id is not taken again: its mark would hide the new thread.
      if (held('thread', fields.id) || held('removed', fields.id))
        return Promise.resolve({ ok: false, error: { kind: 'conflict' } });
      const at = stamp();
      write(() => {
        type.setAttr(
          keyOf(['thread', fields.id]),
          roomRecord({
            ...fields,
            suggestion,
            state: 'open' as const,
            author: me(),
            createdAt: at,
            updatedAt: at,
          }),
        );
        if (text) addEntry(fields.id, text);
      });
      return Promise.resolve(found(fields.id));
    },
    reply: (_documentId, { threadId, text, id }) => {
      if (!has(threadId)) return Promise.resolve(missing(threadId));
      // A retry of a reply the room already holds adds nothing.
      if (!id || type.getAttr(keyOf(['entry', threadId, id])) === undefined)
        write(() => addEntry(threadId, text, id));
      return Promise.resolve(found(threadId));
    },
    ...fieldChanges(room),
    remove: (_documentId, threadId) => {
      const thread = found(threadId);
      if (!thread.ok || !has(threadId)) return Promise.resolve(missing(threadId));
      if (!moderates && thread.value.author !== me())
        return Promise.resolve({ ok: false, error: { kind: 'denied' } });
      // The thread stays, with its comments, deleted by the reader and now.
      write(() => type.setAttr(keyOf(['removed', threadId]), { by: me(), at: stamp() }));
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

// Deletes the records whose keys `matches` takes, found before any is deleted.
function deleteRecords(type: Y.Type, matches: (key: RecordKey) => boolean): void {
  const names: string[] = [];
  type.forEachAttr((_value: unknown, name: string | number) => {
    const key = parseKey(String(name));
    if (key && matches(key)) names.push(String(name));
  });
  for (const name of names) type.deleteAttr(name);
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
    const entry = entryOf(entryId, type.getAttr(key));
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
      write(() => type.setAttr(mine.key, { ...mine.entry, text, editedAt: stamp() }));
      return Promise.resolve(found(threadId));
    },
    removeEntry: (_documentId, { threadId, entryId }) => {
      const mine = own(threadId, entryId);
      if ('refused' in mine) return Promise.resolve(mine.refused);
      // The comment stays as a record of it, deleted by the reader and now; its reactions go.
      write(() => {
        type.setAttr(mine.key, { ...mine.entry, deletedBy: me(), deletedAt: stamp() });
        deleteRecords(
          type,
          ([kind, thread, entry]) =>
            kind === 'reaction' && thread === threadId && entry === entryId,
        );
      });
      return Promise.resolve(found(threadId));
    },
    react: (_documentId, { threadId, entryId = '', emoji, reacted }) => {
      const thread = found(threadId);
      if (!thread.ok) return Promise.resolve(thread);
      // A deleted thread or comment takes no reactions.
      const entry = entryId ? thread.value.entries.find((each) => each.id === entryId) : null;
      if (!has(threadId) || entry?.deletedAt || (entryId && !entry))
        return Promise.resolve(missing<CommentThread>(entryId || threadId));
      const key = keyOf(['reaction', threadId, entryId, emoji, me()]);
      write(() => (reacted ? type.setAttr(key, true) : type.deleteAttr(key)));
      return Promise.resolve(found(threadId));
    },
  };
}
