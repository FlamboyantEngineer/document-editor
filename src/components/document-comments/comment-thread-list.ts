// A document's threads as the store lists them and tells of changes, kept through the reader's own
// changes: a listing that was asked for before one of them keeps the thread as that change left it,
// and a listing that fails keeps the threads already shown.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { hostResult } from '../../host/host-result.js';
import type { CommentStoreAdapter, CommentThread } from '../../host/index.js';
import { useCommentDocumentState } from './use-comment-document-state.js';

type Threads = ReadonlyMap<string, CommentThread>;

/** The threads, why they could not be listed, and how the reader's changes are kept. */
interface ThreadList {
  readonly threads: Threads;
  /** Whether the store has listed the threads once, or told of them. */
  readonly listed: boolean;
  readonly error: string | null;
  /** Notes that the reader is changing a thread, before the store is asked. */
  readonly write: (threadId: string) => void;
  /**
   * Ends the reader's change: keeps the thread as the store returned it, forgets it (`null`), or,
   * when the store refused the change (`undefined`), leaves it as it was.
   */
  readonly settle: (threadId: string, thread: CommentThread | null | undefined) => void;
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

/**
 * The threads of `listed`, except those `kept` names, which stay as they are in `current`: the
 * threads the reader changed after the listing was asked for, which it may not show yet.
 */
function mergeListed(
  current: Threads,
  listed: readonly CommentThread[],
  kept: ReadonlySet<string>,
): Threads {
  const next = new Map<string, CommentThread>();
  for (const thread of listed) {
    const shown = kept.has(thread.id) ? null : shownThread(thread);
    if (shown) next.set(thread.id, shown);
  }
  for (const id of kept) {
    const thread = current.get(id);
    if (thread) next.set(id, thread);
  }
  return next;
}

const emptyList = (): Pick<ThreadList, 'threads' | 'error' | 'listed'> => ({
  threads: new Map(),
  error: null,
  listed: false,
});

// A pending listing keeps changes started since its request. A subscription keeps changes its
// document's store has yet to answer.
function trackWrites(documentId: string) {
  let count = 0;
  const at = new Map<string, number>();
  const open = new Set<string>();
  return {
    documentId,
    open,
    count: () => count,
    since: (from: number) => new Set([...at].flatMap(([id, when]) => (when > from ? [id] : []))),
    write: (id: string) => {
      at.set(id, ++count);
      open.add(id);
    },
  };
}

/** Lists a document's threads from the store and follows its changes. */
export function useThreadList(
  store: CommentStoreAdapter,
  { documentId, failed }: { documentId: string; failed: string },
): ThreadList {
  const [list, update] = useCommentDocumentState(documentId, emptyList);
  const writes = useMemo(() => ({ store, ...trackWrites(documentId) }), [store, documentId]);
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
          update((current) => ({ ...current, error: result.error.message ?? failed }));
          return;
        }
        update((current) => ({
          threads: mergeListed(current.threads, result.value, writes.since(since)),
          listed: true,
          error: null,
        }));
      },
    );
    // A store that tells of changes keeps the threads current, whoever changes them; it tells of
    // the state after every change it has taken, so only changes it has not answered are kept.
    const stop = store.subscribe?.(writes.documentId, (listed) => {
      if (!watching) return;
      // A full report supersedes any earlier listing, including its failure.
      controller.abort();
      update((current) => ({
        error: null,
        listed: true,
        threads: mergeListed(current.threads, listed, writes.open),
      }));
    });
    return () => {
      watching = false;
      controller.abort();
      stop?.();
    };
  }, [writes, failed, update]);
  const settle = useCallback(
    (threadId: string, thread: CommentThread | null | undefined) => {
      writes.open.delete(threadId);
      if (active.current !== writes || thread === undefined) return;
      update((current) => {
        const next = new Map(current.threads);
        const shown = thread && shownThread(thread);
        if (shown) next.set(threadId, shown);
        else next.delete(threadId);
        return { ...current, threads: next };
      });
    },
    [writes, update],
  );
  return { ...list, write: writes.write, settle };
}
