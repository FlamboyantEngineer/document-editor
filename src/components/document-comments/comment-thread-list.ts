// A document's threads as the store lists them and tells of changes, kept through the reader's own
// changes: a listing that was asked for before one of them keeps the thread as that change left it,
// and a listing that fails keeps the threads already shown.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { hostResult } from '../../host/host-result.js';
import type { CommentStoreAdapter, CommentThread } from '../../host/index.js';
import type { ThreadChange } from './comment-thread-actions.js';
import { useCommentDocumentState } from './use-comment-document-state.js';

type Threads = ReadonlyMap<string, CommentThread>;

/** The threads, why they could not be listed, and how the reader's changes are kept. */
interface ThreadList {
  readonly threads: Threads;
  /** Whether the store has listed the threads once, or told of them. */
  readonly listed: boolean;
  readonly error: string | null;
  /** Asks the store for a change and keeps the thread it returns. */
  readonly write: ThreadChange;
}

/**
 * A thread as the cards show it: a deleted thread not at all, and a thread without its deleted
 * replies, which the store keeps as a record of them.
 */
function shownThread(thread: CommentThread): CommentThread | null {
  if (thread.state === 'deleted') return null;
  const entries = thread.entries.filter((entry) => entry.deletedAt === undefined);
  return entries.length === thread.entries.length ? thread : { ...thread, entries };
}

function withThread(threads: Threads, id: string, thread: CommentThread | null): Threads {
  const next = new Map(threads);
  const shown = thread && shownThread(thread);
  if (shown) next.set(id, shown);
  else next.delete(id);
  return next;
}

/**
 * The threads of `listed`, except those `kept` names, which stay as they are in `current`: the
 * threads the reader changed after the listing was asked for, which it may not show yet.
 */
function mergeListed(
  current: Threads,
  listed: readonly CommentThread[],
  kept: ReadonlySet<string> = new Set(),
): Listing {
  const next = new Map<string, CommentThread>();
  for (const thread of listed) {
    const shown = kept.has(thread.id) ? null : shownThread(thread);
    if (shown) next.set(thread.id, shown);
  }
  for (const id of kept) {
    const thread = current.get(id);
    if (thread) next.set(id, thread);
  }
  return { threads: next, error: null, listed: true };
}

interface Listing extends Pick<ThreadList, 'threads' | 'listed'> {
  /** A full listing can fail, or a check of one thread after overlapping changes. */
  readonly error: { readonly message: string; readonly threadId?: string } | null;
}

const emptyList = (): Listing => ({
  threads: new Map(),
  error: null,
  listed: false,
});

// A full report supersedes outstanding requests. Without one, two changes to the same thread
// can finish in either order. Read that thread back once both have reached the store.
function trackWrites(store: CommentStoreAdapter, documentId: string) {
  let count = 0;
  let reported = 0;
  const at = new Map<string, { when: number; deleted: boolean }>();
  return {
    store,
    documentId,
    count: () => count,
    since: (from: number) =>
      new Set([...at].flatMap(([id, { when }]) => (when > from ? [id] : []))),
    report: () => {
      reported = ++count;
      at.clear();
    },
    accept: (id: string, from: number, thread: CommentThread | null) => {
      const previous = at.get(id);
      // Deletion is final in either response order, so there is nothing to check.
      if (reported > from || previous?.deleted) return null;
      const deleted = !thread || thread.state === 'deleted';
      const overlap = !deleted && (previous?.when ?? 0) > from;
      const accepted = { when: ++count, deleted };
      at.set(id, accepted);
      return { overlap, isCurrent: () => at.get(id) === accepted };
    },
  };
}

/** Lists a document's threads from the store and follows its changes. */
export function useThreadList(
  store: CommentStoreAdapter,
  { documentId, failed }: { documentId: string; failed: string },
): ThreadList {
  const [list, update] = useCommentDocumentState(documentId, emptyList);
  const writes = useMemo(() => trackWrites(store, documentId), [store, documentId]);
  const active = useRef<typeof writes | null>(null);
  useLayoutEffect(() => {
    active.current = writes;
    return () => {
      active.current = null;
    };
  }, [writes]);
  useEffect(() => {
    const { store } = writes;
    let watching = true;
    const controller = new AbortController();
    const since = writes.count();
    void hostResult(() => store.list(writes.documentId, { signal: controller.signal })).then(
      (result) => {
        if (controller.signal.aborted) return;
        if (!result.ok) {
          update((current) => ({ ...current, error: { message: result.error.message ?? failed } }));
          return;
        }
        update((current) => mergeListed(current.threads, result.value, writes.since(since)));
      },
    );
    // The subscription reports every change, including the reader's own, in store order.
    const stop = store.subscribe?.(writes.documentId, (listed) => {
      if (!watching) return;
      // A full report supersedes any earlier listing, including its failure.
      controller.abort();
      writes.report();
      update((current) => mergeListed(current.threads, listed));
    });
    return () => {
      watching = false;
      controller.abort();
      stop?.();
    };
  }, [writes, failed, update]);
  const write = useCallback<ThreadChange>(
    async (threadId, ask) => {
      const since = writes.count();
      const result = await hostResult(ask);
      if (!result.ok) throw new Error(result.error.message ?? failed);
      if (active.current !== writes) return result.value;
      const accepted = writes.accept(threadId, since, result.value);
      if (!accepted) return result.value;
      const show = (thread: CommentThread | null) =>
        update((current) => ({
          ...current,
          error: current.error?.threadId === threadId ? null : current.error,
          threads: withThread(current.threads, threadId, thread),
        }));
      if (accepted.overlap) {
        void hostResult(() => writes.store.list(writes.documentId)).then((latest) => {
          if (active.current !== writes || !accepted.isCurrent()) return;
          if (latest.ok) show(latest.value.find((item) => item.id === threadId) ?? null);
          else
            update((current) => ({
              ...current,
              error: { threadId, message: latest.error.message ?? failed },
            }));
        });
      } else {
        show(result.value);
      }
      return result.value;
    },
    [writes, failed, update],
  );
  return { ...list, error: list.error?.message ?? null, write };
}
