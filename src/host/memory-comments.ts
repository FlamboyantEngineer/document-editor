// An in-memory comment store: each document's threads, attributed to the reader, kept for the
// page session, with every change told to the document's subscribers.

import type { HostResult, IdentityAdapter } from './adapters.js';
import type {
  CommentDecision,
  CommentEntry,
  CommentStateBefore,
  CommentStoreAdapter,
  CommentThread,
  CommentThreadState,
} from './comment-adapters.js';
import { mayChangeComment } from './comment-rules.js';

/** What the in-memory comment store starts with and how it tells time. */
export interface MemoryCommentsOptions {
  /** Threads by document id. */
  threads?: Readonly<Record<string, readonly CommentThread[]>> | undefined;
  /** The time a comment is posted at. Defaults to now. */
  now?: (() => Date) | undefined;
  /** Whether the reader moderates the comments: changes and deletes anyone's. */
  moderates?: boolean | undefined;
}

function missing<T>(threadId: string): HostResult<T> {
  return { ok: false, error: { kind: 'not-found', message: `No thread with id ${threadId}.` } };
}

const denied: HostResult<CommentThread> = { ok: false, error: { kind: 'denied' } };

// Changes a document's thread, unless the change refuses; tells the subscribers.
type Change = (
  documentId: string,
  threadId: string,
  apply: (thread: CommentThread) => HostResult<CommentThread> | null,
) => Promise<HostResult<CommentThread>>;

// A thread's state as a decision finds it, with who resolved it and when.
function stateOf(thread: CommentThread): CommentStateBefore {
  if (thread.state !== 'resolved') return { state: 'open' };
  const { resolvedBy: by, resolvedAt: at } = thread;
  const commentStateBefore: CommentStateBefore = { state: 'resolved' };
  if (by) commentStateBefore.by = by;
  if (at) commentStateBefore.at = at;
  return commentStateBefore;
}

// Whether a thread is still resolved as its decision resolved it: nobody opened or resolved it since.
const isLeftBy = (thread: CommentThread, decision: CommentDecision) =>
  thread.state === 'resolved' &&
  thread.resolvedBy === decision.by &&
  thread.resolvedAt === decision.at;

// The changes to a thread as a whole: opening and resolving it, deciding its suggestion, and
// changing what it is about.
function threadChanges(
  change: Change,
  { me, now }: { me: () => string; now: () => Date },
): Pick<CommentStoreAdapter, 'setState' | 'decide' | 'undecide' | 'update'> {
  // Opens or resolves a thread, stamping who resolved it and when.
  const resolve = (thread: CommentThread, state: CommentThreadState) => {
    thread.state = state;
    thread.resolvedBy = state === 'resolved' ? me() : undefined;
    thread.resolvedAt = state === 'resolved' ? now().toISOString() : undefined;
  };
  return {
    setState: (documentId, threadId, state) =>
      change(documentId, threadId, (thread) => {
        resolve(thread, state);
        return null;
      }),
    decide: (documentId, { threadId, ...decision }) =>
      change(documentId, threadId, (thread) => {
        const [by, at, before] = [me(), now().toISOString(), stateOf(thread)];
        thread.decision = { ...decision, by, at, before };
        Object.assign(thread, { state: 'resolved', resolvedBy: by, resolvedAt: at });
        return null;
      }),
    // The thread goes back to the state its decision found, while it is still in the state the
    // decision left it in (DOCE-COMMENTS-2.46).
    undecide: (documentId, threadId) =>
      change(documentId, threadId, (thread) => {
        const { decision } = thread;
        thread.decision = undefined;
        if (!decision || !isLeftBy(thread, decision)) return null;
        const before = decision.before ?? { state: 'open' };
        thread.state = before.state;
        thread.resolvedBy = before.state === 'resolved' ? before.by : undefined;
        thread.resolvedAt = before.state === 'resolved' ? before.at : undefined;
        return null;
      }),
    update: (documentId, threadId, fields) =>
      change(documentId, threadId, (thread) => {
        Object.assign(thread, structuredClone(fields));
        return null;
      }),
  };
}

// The changes to one comment of a thread: editing and deleting the reader's own, and reacting.
function entryChanges(
  change: Change,
  { me, now, moderates }: { me: () => string; now: () => Date; moderates: boolean },
): Pick<CommentStoreAdapter, 'edit' | 'removeEntry' | 'react'> {
  // A comment the reader may change, or why they may not.
  const own = (thread: CommentThread, entryId: string) => {
    const found = thread.entries.find((each) => each.id === entryId && !each.deletedAt);
    if (!found) return { refused: missing<CommentThread>(entryId) };
    return mayChangeComment(thread, found, { me: me(), moderates })
      ? { found }
      : { refused: denied };
  };
  return {
    edit: (documentId, { threadId, entryId, text }) =>
      change(documentId, threadId, (thread) => {
        const { found, refused } = own(thread, entryId);
        if (!found) return refused;
        found.text = text;
        found.editedAt = now().toISOString();
        return null;
      }),
    removeEntry: (documentId, { threadId, entryId }) =>
      change(documentId, threadId, (thread) => {
        const { found, refused } = own(thread, entryId);
        if (!found) return refused;
        // The reply stays as a record of it, deleted by the reader and now, without reactions.
        found.deletedBy = me();
        found.deletedAt = now().toISOString();
        found.reactions = undefined;
        return null;
      }),
    react: (documentId, { threadId, entryId, emoji, reacted }) =>
      change(documentId, threadId, (thread) => {
        const found = entryId === undefined ? thread : thread.entries.find((e) => e.id === entryId);
        if (!found || ('deletedAt' in found && found.deletedAt))
          return missing(entryId ?? threadId);
        const reactions = new Map(Object.entries(found.reactions ?? {}));
        const people = (reactions.get(emoji) ?? []).filter((person) => person !== me());
        if (reacted) people.push(me());
        if (people.length) reactions.set(emoji, people);
        else reactions.delete(emoji);
        found.reactions = Object.fromEntries(reactions);
        return null;
      }),
  };
}

// Deleting a thread, which its author or a moderator does: it is kept, deleted by them and now.
function threadRemoval(
  change: Change,
  { me, now, moderates }: { me: () => string; now: () => Date; moderates: boolean },
): CommentStoreAdapter['remove'] {
  return async (documentId, threadId) => {
    const removed = await change(documentId, threadId, (thread) => {
      if (!moderates && (thread.author ?? thread.entries[0]?.author) !== me()) return denied;
      thread.state = 'deleted';
      thread.deletedBy = me();
      thread.deletedAt = now().toISOString();
      return null;
    });
    return removed.ok ? { ok: true, value: null } : removed;
  };
}

// Keep allocated ids distinct from ids the host seeded or a caller supplied in the same thread.
function entryId(next: () => string, entries: CommentEntry[], requested?: string) {
  let id = next();
  if (requested !== undefined) return requested;
  if (!entries.some((entry) => entry.id === id)) return id;
  const occupied = new Set(entries.map((entry) => entry.id));
  while (occupied.has(id)) id = next();
  return id;
}

/**
 * A comment store that keeps threads in memory, attributing comments to the reader, and tells each
 * subscriber of a document about every change to its threads.
 */
export function createMemoryComments(
  identity: IdentityAdapter,
  { threads = {}, now = () => new Date(), moderates = false }: MemoryCommentsOptions = {},
): CommentStoreAdapter & { snapshot: (documentId: string) => CommentThread[] } {
  const stored = new Map<string, Map<string, CommentThread>>(
    Object.entries(threads).map(([id, list]) => [
      id,
      new Map(list.map((thread) => [thread.id, structuredClone(thread)])),
    ]),
  );
  const listeners = new Map<string, Set<(threads: CommentThread[]) => void>>();
  const me = () => identity.currentPerson().id;
  let entries = 0;
  const nextId = () => `comment-${String(++entries)}`;
  const entry = (text: string, id?: string, existing: CommentEntry[] = []): CommentEntry => {
    return {
      id: entryId(nextId, existing, id),
      author: me(),
      text,
      createdAt: now().toISOString(),
    };
  };
  const threadsOf = (documentId: string) => {
    const existing = stored.get(documentId) ?? new Map<string, CommentThread>();
    stored.set(documentId, existing);
    return existing;
  };
  const notify = (documentId: string) => {
    const list = [...threadsOf(documentId).values()];
    for (const listener of listeners.get(documentId) ?? []) listener(structuredClone(list));
  };
  const change: Change = (documentId, threadId, apply) => {
    const thread = threadsOf(documentId).get(threadId);
    // A deleted thread is a record of it, which nothing changes.
    if (!thread || thread.state === 'deleted') return Promise.resolve(missing(threadId));
    const unchanged = apply(thread);
    if (unchanged) return Promise.resolve(unchanged);
    thread.updatedAt = now().toISOString();
    notify(documentId);
    return Promise.resolve({ ok: true, value: structuredClone(thread) });
  };
  return {
    snapshot: (documentId) => structuredClone([...threadsOf(documentId).values()]),
    list: (documentId) =>
      Promise.resolve({ ok: true, value: structuredClone([...threadsOf(documentId).values()]) }),
    create: (documentId, { text, suggestion = null, ...fields }) => {
      const list = threadsOf(documentId);
      if (list.has(fields.id)) return Promise.resolve({ ok: false, error: { kind: 'conflict' } });
      const at = now().toISOString();
      const thread: CommentThread = {
        ...structuredClone(fields),
        state: 'open',
        suggestion,
        entries: text ? [entry(text)] : [],
        author: me(),
        createdAt: at,
        updatedAt: at,
      };
      list.set(fields.id, thread);
      notify(documentId);
      return Promise.resolve({ ok: true, value: structuredClone(thread) });
    },
    reply: (documentId, { threadId, text, id }) =>
      change(documentId, threadId, (thread) => {
        // A retry of a reply the store already holds adds nothing.
        if (id !== undefined && thread.entries.some((each) => each.id === id))
          return { ok: true, value: structuredClone(thread) };
        thread.entries.push(entry(text, id, thread.entries));
        return null;
      }),
    remove: threadRemoval(change, { me, now, moderates }),
    ...threadChanges(change, { me, now }),
    ...entryChanges(change, { me, now, moderates }),
    subscribe: (documentId, onThreads) => {
      const set = listeners.get(documentId) ?? new Set();
      listeners.set(documentId, set);
      set.add(onThreads);
      return () => set.delete(onThreads);
    },
  };
}
