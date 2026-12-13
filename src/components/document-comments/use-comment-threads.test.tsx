import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { deferred } from '../../../test/deferred.js';
import { expectPresent } from '../../../test/narrowing.js';
import {
  type CommentStoreAdapter,
  type CommentThread,
  createMemoryHost,
  type HostResult,
} from '../../host/index.js';
import { useCommentThreads } from './use-comment-threads.js';

const thread = (id: string, text = 'Why?'): CommentThread => ({
  id,
  state: 'open',
  quote: 'blue',
  suggestion: null,
  entries: [{ id: `${id}-1`, author: 'ada', text, createdAt: '2026-01-02T03:04:05Z' }],
});

function host(threads: CommentThread[] = [thread('t1')]) {
  const made = createMemoryHost({
    person: { id: 'ada', name: 'Ada Lovelace' },
    people: [{ id: 'bot', name: 'Helper' }],
    comments: { threads: { doc: threads } },
  });
  if (!made.comments) throw new Error('The host should keep comments.');
  return { store: made.comments, identity: made.identity };
}

function useThreads(store: CommentStoreAdapter, identity: ReturnType<typeof host>['identity']) {
  return useCommentThreads({ store, documentId: 'doc', identity, failed: 'Not saved.' });
}

let tell: (activity: { threadId: string; person: string; kind: 'typing' }[]) => void = () =>
  undefined;

describe('useCommentThreads', () => {
  it('DOCE-COMMENTS-2.1 names the people who reacted to or decided a thread', async () => {
    const reacted: CommentThread = {
      ...thread('t1'),
      suggestion: 's1',
      decision: { decision: 'accept', suggestion: 's1', by: 'bot', at: '2026-01-02T03:04:05Z' },
      entries: thread('t1').entries.map((entry) => ({ ...entry, reactions: { '👍': ['bot'] } })),
    };
    const { store, identity } = host([reacted]);
    const { result } = renderHook(() => useThreads(store, identity));
    await waitFor(() => expect(result.current.people.get('bot')?.name).toBe('Helper'));
  });

  it('DOCE-COMMENTS-2.15 keeps the threads listed before when a later listing fails', async () => {
    const { store, identity } = host();
    const { result, rerender } = renderHook((props) => useThreads(props.store, identity), {
      initialProps: { store },
    });
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    const failing: CommentStoreAdapter = {
      ...store,
      list: () =>
        Promise.resolve({ ok: false, error: { kind: 'unavailable', message: 'Offline.' } }),
    };
    rerender({ store: failing });
    await waitFor(() => expect(result.current.error).toBe('Offline.'));
    expect([...result.current.threads.keys()]).toEqual(['t1']);
  });

  it.each(['success', 'failure'])(
    'DOCE-COMMENTS-2.15 keeps a previous document’s reply %s out of the new document',
    async (outcome) => {
      const { store, identity } = host();
      const listing = deferred<HostResult<CommentThread[]>>();
      const reply = deferred<HostResult<CommentThread>>();
      const slow: CommentStoreAdapter = {
        ...store,
        list: (id) => (id === 'doc' ? store.list(id) : listing.promise),
        reply: () => reply.promise,
        subscribe: undefined,
      };
      const { result, rerender } = renderHook(
        (documentId) =>
          useCommentThreads({ store: slow, documentId, identity, failed: 'Offline.' }),
        { initialProps: 'doc' },
      );
      await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
      let posted: Promise<CommentThread | null> = Promise.resolve(null);
      act(() => {
        posted = result.current.reply('t1', 'First document');
      });
      rerender('other');
      expect(result.current.listed).toBe(false);
      expect(result.current.threads.size).toBe(0);
      expect(result.current.activity.size).toBe(0);
      await act(async () => listing.resolve({ ok: true, value: [thread('t1', 'Other document')] }));
      await act(async () => {
        reply.resolve(
          outcome === 'success'
            ? { ok: true, value: thread('t1', 'First document') }
            : { ok: false, error: { kind: 'unavailable' } },
        );
        await posted;
      });
      expect(result.current.threads.get('t1')?.entries[0]?.text).toBe('Other document');
      expect(result.current.activity.size).toBe(0);
    },
  );

  it.each(['success', 'failure', 'rejection'])(
    'DOCE-COMMENTS-2.16 keeps a subscription update when the earlier listing settles with %s',
    async (outcome) => {
      const { store, identity } = host([]);
      const listing = deferred<void>();
      const slow: CommentStoreAdapter = {
        ...store,
        list: async () => {
          await listing.promise;
          if (outcome === 'rejection') throw new Error('Disconnected');
          if (outcome === 'failure') return { ok: false, error: { kind: 'unavailable' } };
          return { ok: true, value: [thread('old')] };
        },
      };
      const { result } = renderHook(() => useThreads(slow, identity));
      await act(() => store.create('doc', { id: 'new', quote: 'blue', text: 'First' }));
      expect([...result.current.threads.keys()]).toEqual(['new']);
      await act(async () => listing.resolve());
      expect([...result.current.threads.keys()]).toEqual(['new']);
      expect(result.current.error).toBeNull();
      await act(() => store.remove('doc', 'new'));
      expect(result.current.threads.size).toBe(0);
    },
  );

  it.each(['success', 'failure'])(
    'DOCE-COMMENTS-2.15 keeps a replaced store’s reply %s out of the current store',
    async (outcome) => {
      const { store, identity } = host();
      const replacement = host([thread('t1', 'Current store')]).store;
      const reply = deferred<HostResult<CommentThread>>();
      const slow: CommentStoreAdapter = { ...store, reply: () => reply.promise };
      const { result, rerender } = renderHook((adapter) => useThreads(adapter, identity), {
        initialProps: slow,
      });
      await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
      let posted: Promise<CommentThread | null> = Promise.resolve(null);
      act(() => {
        posted = result.current.reply('t1', 'Old store');
      });
      rerender(replacement);
      await waitFor(() =>
        expect(result.current.threads.get('t1')?.entries[0]?.text).toBe('Current store'),
      );
      await act(async () => {
        reply.resolve(
          outcome === 'success'
            ? { ok: true, value: thread('t1', 'Old store') }
            : { ok: false, error: { kind: 'unavailable' } },
        );
        await posted;
      });
      expect(result.current.threads.get('t1')?.entries[0]?.text).toBe('Current store');
      expect(result.current.activity.size).toBe(0);
    },
  );

  it('DOCE-COMMENTS-2.16 keeps a thread the reader started after a listing was asked for', async () => {
    const { store, identity } = host([]);
    const listing = deferred<HostResult<CommentThread[]>>();
    const slow: CommentStoreAdapter = {
      ...store,
      list: () => listing.promise,
      subscribe: undefined,
    };
    const { result } = renderHook(() => useThreads(slow, identity));
    await act(() => result.current.create({ id: 'new', quote: 'blue', text: 'First' }));
    // The listing was asked for before the thread was started, so it does not name it.
    await act(async () => listing.resolve({ ok: true, value: [thread('old')] }));
    expect([...result.current.threads.keys()].sort()).toEqual(['new', 'old']);
  });

  it.each(['subscribed deletion', 'resolution', 'resolution before delivery'])(
    'DOCE-COMMENTS-2.16 keeps a %s when an earlier reply returns last',
    async (action) => {
      const { store, identity } = host();
      const receipt = deferred<void>();
      const slow: CommentStoreAdapter = {
        ...store,
        subscribe: action === 'subscribed deletion' ? store.subscribe : undefined,
        reply: async (id, reply) => {
          if (action === 'resolution before delivery') await receipt.promise;
          const accepted = await store.reply(id, reply);
          await receipt.promise;
          return accepted;
        },
      };
      const { result } = renderHook(() => useThreads(slow, identity));
      await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
      let posted: Promise<CommentThread | null> = Promise.resolve(null);
      act(() => {
        posted = result.current.reply('t1', 'Because');
      });
      if (action === 'subscribed deletion') await act(() => store.remove('doc', 't1'));
      else {
        await act(() => result.current.setState('t1', 'resolved'));
        expect(result.current.threads.get('t1')?.state).toBe('resolved');
      }
      await act(async () => {
        receipt.resolve();
        await posted;
      });
      if (action === 'subscribed deletion') expect(result.current.threads.has('t1')).toBe(false);
      else {
        expect(result.current.threads.get('t1')?.state).toBe('resolved');
        expect(result.current.threads.get('t1')?.entries.at(-1)?.text).toBe('Because');
      }
    },
  );

  it.each(['reply first', 'deletion first'])(
    'DOCE-COMMENTS-2.16 hides a confirmed deletion without another listing (%s)',
    async (order) => {
      const { store, identity } = host();
      const receipt = deferred<void>();
      let offline = false;
      const adapter: CommentStoreAdapter = {
        ...store,
        subscribe: undefined,
        list: (id) => (offline ? Promise.reject(new Error('Offline.')) : store.list(id)),
        reply: async (id, reply) => {
          const answer = await store.reply(id, reply);
          if (order === 'deletion first') await receipt.promise;
          return answer;
        },
      };
      const { result } = renderHook(() => useThreads(adapter, identity));
      await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
      offline = true;
      await act(async () => {
        const posted = result.current.reply('t1', 'Because');
        await result.current.remove('t1');
        receipt.resolve();
        await posted;
      });
      expect(result.current.threads.has('t1')).toBe(false);
      expect(result.current.error).toBeNull();
    },
  );

  it.each(['later change', 'failed listing'])(
    'DOCE-COMMENTS-2.16 keeps the last known thread while checking overlapping writes (%s)',
    async (outcome) => {
      const { store, identity } = host();
      const refreshed = deferred<HostResult<CommentThread[]>>();
      let checking = false;
      const slow: CommentStoreAdapter = {
        ...store,
        subscribe: undefined,
        list: (id) => (checking ? refreshed.promise : store.list(id)),
      };
      const { result } = renderHook(() => useThreads(slow, identity));
      await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
      checking = true;
      await act(() =>
        Promise.all([
          result.current.reply('t1', 'Because'),
          result.current.setState('t1', 'resolved'),
        ]),
      );
      expect(result.current.threads.get('t1')?.entries.at(-1)?.text).toBe('Because');
      if (outcome === 'later change') {
        await act(() => result.current.remove('t1'));
        await act(async () => refreshed.resolve({ ok: true, value: [thread('t1')] }));
        expect(result.current.threads.has('t1')).toBe(false);
      } else {
        await act(async () =>
          refreshed.resolve({ ok: false, error: { kind: 'unavailable', message: 'Offline.' } }),
        );
        expect(result.current.error).toBe('Offline.');
        expect(result.current.threads.get('t1')?.entries.at(-1)?.text).toBe('Because');
        await act(() => result.current.create({ id: 't2', text: 'Another', quote: 'red' }));
        expect(result.current.error).toBe('Offline.');
        await act(() => result.current.setState('t1', 'resolved'));
        expect(result.current.threads.get('t1')?.state).toBe('resolved');
        expect(result.current.error).toBeNull();
      }
    },
  );

  it('DOCE-COMMENTS-2.15 DOCE-COMMENTS-2.17 shows a reply being posted, and a failed one with Retry', async () => {
    const { store, identity } = host();
    let answer = deferred<HostResult<CommentThread>>();
    const flaky: CommentStoreAdapter = { ...store, reply: () => answer.promise };
    const { result } = renderHook(() => useThreads(flaky, identity));
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    let posted: Promise<CommentThread | null> = Promise.resolve(null);
    act(() => {
      posted = result.current.reply('t1', 'Because');
    });
    expect(result.current.activity.get('t1')).toEqual([
      expect.objectContaining({ kind: 'pending' }),
    ]);
    await act(async () => {
      answer.resolve({ ok: false, error: { kind: 'unavailable', message: 'Offline.' } });
      await expect(posted).resolves.toBeNull();
    });
    const [row] = result.current.activity.get('t1') ?? [];
    expect(row).toMatchObject({ kind: 'error', message: 'Offline.' });
    answer = deferred();
    act(() => row?.onRetry?.());
    await act(async () => {
      answer.resolve(await store.reply('doc', { threadId: 't1', text: 'Because' }));
    });
    await waitFor(() => expect(result.current.activity.has('t1')).toBe(false));
    expect(result.current.threads.get('t1')?.entries.map((each) => each.text)).toEqual([
      'Why?',
      'Because',
    ]);
  });

  it('DOCE-COMMENTS-2.15 rejects a refused change and shows it on the thread until dismissed', async () => {
    const { store, identity } = host();
    const refusing: CommentStoreAdapter = {
      ...store,
      setState: () => Promise.resolve({ ok: false, error: { kind: 'denied' } }),
    };
    const { result } = renderHook(() => useThreads(refusing, identity));
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    await act(() =>
      expect(result.current.setState('t1', 'resolved')).rejects.toThrow('Not saved.'),
    );
    expect(result.current.threads.get('t1')?.state).toBe('open');
    const [row] = result.current.activity.get('t1') ?? [];
    expect(row).toMatchObject({ kind: 'error', message: 'Not saved.' });
    act(() => row?.onCancel?.());
    expect(result.current.activity.has('t1')).toBe(false);
  });

  it('DOCE-COMMENTS-2.15 leaves a failed start to the composer, so the thread made next shows no error', async () => {
    const { store, identity } = host([]);
    let refuse = true;
    const flaky: CommentStoreAdapter = {
      ...store,
      create: (documentId, made) =>
        refuse
          ? Promise.resolve({ ok: false, error: { kind: 'unavailable', message: 'Offline.' } })
          : store.create(documentId, made),
    };
    const { result } = renderHook(() => useThreads(flaky, identity));
    const started = { id: 't2', quote: 'blue', text: 'Say more', suggestion: null };
    await act(() => expect(result.current.create(started)).rejects.toThrow('Offline.'));
    expect(result.current.activity.has('t2')).toBe(false);
    refuse = false;
    await act(() => result.current.create(started));
    expect(result.current.threads.has('t2')).toBe(true);
    expect(result.current.activity.has('t2')).toBe(false);
  });

  it('DOCE-COMMENTS-2.17 shows replies being written for the reader and people typing', async () => {
    const { store, identity } = host([
      {
        ...thread('t1'),
        entries: [
          ...thread('t1').entries,
          { id: 'a1', author: 'bot', text: '', createdAt: '', status: 'pending' },
        ],
      },
    ]);
    const settled: unknown[] = [];
    const lively: CommentStoreAdapter = {
      ...store,
      subscribe: undefined,
      settleEntry: (_documentId, entry) => {
        settled.push(entry);
        return store.list('doc').then(() => ({ ok: true, value: thread('t1') }));
      },
      subscribeActivity: (_documentId, onActivity) => {
        tell = onActivity;
        return () => undefined;
      },
    };
    const { result } = renderHook(() => useThreads(lively, identity));
    await waitFor(() => expect(result.current.activity.get('t1')).toHaveLength(1));
    const [pending] = result.current.activity.get('t1') ?? [];
    expect(pending).toMatchObject({ kind: 'pending', person: 'bot' });
    act(() => tell([{ threadId: 't1', person: 'grace', kind: 'typing' }]));
    expect(result.current.activity.get('t1')).toEqual([
      expect.objectContaining({ kind: 'pending' }),
      expect.objectContaining({ kind: 'typing', person: 'grace' }),
    ]);
    await act(async () => pending?.onCancel?.());
    expect(settled).toEqual([{ threadId: 't1', entryId: 'a1', action: 'cancel' }]);
    expect(result.current.activity.get('t1')).toEqual([
      expect.objectContaining({ kind: 'typing', person: 'grace' }),
    ]);
  });

  it('DOCE-COMMENTS-2.17 waits for a new report when returning to a previous comment store', async () => {
    const { store, identity } = host();
    const reports: (typeof tell)[] = [];
    const original: CommentStoreAdapter = {
      ...store,
      subscribeActivity: (_documentId, onActivity) => {
        reports.push(onActivity);
        return () => undefined;
      },
    };
    const replacement = host().store;
    const { result, rerender } = renderHook((adapter) => useThreads(adapter, identity), {
      initialProps: original,
    });
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    const detached = expectPresent(reports[0]);
    act(() => detached([{ threadId: 't1', person: 'grace', kind: 'typing' }]));
    expect(result.current.activity.get('t1')).toEqual([
      expect.objectContaining({ kind: 'typing', person: 'grace' }),
    ]);
    rerender(replacement);
    expect(result.current.activity.size).toBe(0);
    rerender(original);
    expect(result.current.activity.size).toBe(0);
    act(() => detached([{ threadId: 't1', person: 'grace', kind: 'typing' }]));
    expect(result.current.activity.size).toBe(0);
    const active = expectPresent(reports.at(-1));
    act(() => active([{ threadId: 't1', person: 'ada', kind: 'typing' }]));
    expect(result.current.activity.get('t1')).toEqual([
      expect.objectContaining({ kind: 'typing', person: 'ada' }),
    ]);
  });

  it('DOCE-COMMENTS-2.15 DOCE-HOST-1.29 gives the thrown message for a listing or a lookup the host throws on', async () => {
    const { store, identity } = host();
    const { result, rerender } = renderHook(
      (props) => useCommentThreads({ ...props, documentId: 'doc', identity, failed: 'Not saved.' }),
      { initialProps: { store, identity } },
    );
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    rerender({
      store: { ...store, list: () => Promise.reject(new Error('Comments are offline.')) },
      identity: { ...identity, resolvePeople: () => Promise.reject(new Error('Socket closed')) },
    });
    await waitFor(() => expect(result.current.error).toBe('Comments are offline.'));
    expect([...result.current.threads.keys()]).toEqual(['t1']);
  });

  it('DOCE-COMMENTS-2.15 DOCE-COMMENTS-2.17 shows on the thread a reply written for the reader that could not be settled', async () => {
    const { store, identity } = host([
      {
        ...thread('t1'),
        entries: [
          ...thread('t1').entries,
          { id: 'a1', author: 'bot', text: 'Busy.', createdAt: '', status: 'failed' },
        ],
      },
    ]);
    const refusing: CommentStoreAdapter = {
      ...store,
      settleEntry: () => Promise.resolve({ ok: false, error: { kind: 'denied', message: 'No.' } }),
    };
    const { result } = renderHook(() => useThreads(refusing, identity));
    await waitFor(() => expect(result.current.activity.get('t1')).toHaveLength(1));
    act(() => result.current.activity.get('t1')?.[0]?.onRetry?.());
    await waitFor(() =>
      expect(result.current.activity.get('t1')).toContainEqual(
        expect.objectContaining({ kind: 'error', message: 'No.' }),
      ),
    );
  });

  it('DOCE-COMMENTS-2.15 offers Retry again when a decision is refused again', async () => {
    const { store, identity } = host();
    const refusing: CommentStoreAdapter = {
      ...store,
      decide: () => Promise.resolve({ ok: false, error: { kind: 'denied', message: 'No.' } }),
    };
    const { result } = renderHook(() => useThreads(refusing, identity));
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    const decision = { threadId: 't1', suggestion: 's1', decision: 'accept' } as const;
    await act(() => expect(result.current.decide?.(decision)).rejects.toThrow('No.'));
    const [first] = result.current.activity.get('t1') ?? [];
    act(() => first?.onRetry?.());
    await waitFor(() => {
      const [again] = result.current.activity.get('t1') ?? [];
      expect(again).toMatchObject({ kind: 'error', message: 'No.' });
      expect(again?.key).not.toBe(first?.key);
      expect(again?.onRetry).toBeDefined();
    });
  });

  it('DOCE-COMMENTS-2.18 decides, updates and reacts to a whole thread through the store', async () => {
    const { store, identity } = host();
    const { result } = renderHook(() => useThreads(store, identity));
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    await act(async () => {
      await result.current.update?.('t1', { quote: 'bluer' });
      await result.current.react?.({ threadId: 't1', emoji: '👍', reacted: true });
      await result.current.decide?.({ threadId: 't1', suggestion: 's1', decision: 'accept' });
    });
    expect(result.current.threads.get('t1')).toMatchObject({
      quote: 'bluer',
      state: 'resolved',
      reactions: { '👍': ['ada'] },
      decision: { decision: 'accept', suggestion: 's1', by: 'ada' },
    });
  });
  it('DOCE-COMMENTS-2.3 stores a started thread, a reply and an edit without the spaces at their ends', async () => {
    const { store, identity } = host();
    const { result } = renderHook(() => useThreads(store, identity));
    await waitFor(() => expect(result.current.threads.has('t1')).toBe(true));
    await act(async () => {
      await result.current.create({ id: 't2', quote: 'red', text: '  Why red?\n', target: null });
      await result.current.reply('t1', 'Ask @[Helper](bot) ');
      await result.current.edit?.({ threadId: 't1', entryId: 't1-1', text: '\tWhy blue? ' });
    });
    const listed = await store.list('doc');
    const stored = listed.ok ? listed.value : [];
    expect(stored.map((each) => each.entries.map((entry) => entry.text))).toEqual([
      ['Why blue?', 'Ask @[Helper](bot)'],
      ['Why red?'],
    ]);
  });
});
