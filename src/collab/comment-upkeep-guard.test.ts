// @vitest-environment node
// The writes the comments margin makes without the reader asking (DOCE-COMMENTS-1.14,
// DOCE-COMMENTS-2.19, DOCE-COMMENTS-2.21, DOCE-COMMENTS-2.36), each made by one writer of two in a
// guarded room as the margin makes it, so none of them can cost a writer the connection.
import {
  createRoomProvider,
  type RoomProvider,
} from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import { applyUpdate, Doc, encodeStateAsUpdate } from '@y/y';
import { EditorState, type Transaction } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { describeCommentTarget } from '../engine/comment-targets.js';
import { assignElementIds } from '../engine/element-ids.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { type CommentThread, createMemoryHost } from '../host/index.js';
import type { DocumentFile } from '../model/index.js';
import type { JsonValue } from '../utils/value-guards.js';
import { writeRoomComments } from './comment-seed.js';
import { createRoomCommentStore } from './comment-store.js';
import { encodeRoomDocument } from './convert.js';
import { readContent } from './delta.js';
import { diffNodes } from './diff.js';
import {
  checkCommentChanges,
  type GuardPermissions,
  isCrossedCommentChange,
} from './guard-comments.js';
import { createRoomChangeGuard } from './room-change-guard.js';

const THREAD = 'c0ffee01';
const WRITER: GuardPermissions = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: GuardPermissions = { edit: false, suggest: true, comment: true, decide: false };
const COMMENTER: GuardPermissions = { edit: false, suggest: false, comment: true, decide: false };
const RIGHTS = new Map<string, GuardPermissions>([
  ['grace', WRITER],
  ['ada', WRITER],
  ['sam', SUGGESTER],
  ['cleo', COMMENTER],
]);

// Grace's thread on "operator", stored with its target as her editor described it.
const graceThread: CommentThread = {
  id: THREAD,
  quote: 'operator',
  suggestion: null,
  state: 'open',
  author: 'grace',
  createdAt: '2026-01-05T09:00:00.000Z',
  updatedAt: '2026-01-05T09:00:00.000Z',
  target: {
    quote: 'operator',
    ranges: [{ element: 'a0000001', start: 4, end: 12, text: 'operator' }],
  },
  entries: [
    { id: 'e1', author: 'grace', text: 'Which operator?', createdAt: '2026-01-05T09:00:00.000Z' },
  ],
};

function seedRoom(): Uint8Array {
  const file: DocumentFile = {
    formatVersion: 1,
    template: null,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'a0000001' },
            content: [
              { type: 'text', text: 'The ' },
              {
                type: 'text',
                text: 'operator',
                marks: [{ type: 'comment', attrs: { thread: THREAD } }],
              },
              { type: 'text', text: ' acknowledges each alarm.' },
            ],
          },
        ],
      },
    ],
  };
  const seed = new Doc();
  applyUpdate(seed, encodeRoomDocument(file, { schema }));
  writeRoomComments(seed, [graceThread]);
  const update = encodeStateAsUpdate(seed);
  seed.destroy();
  return update;
}

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A guarded room seeded with Grace's thread, and a way for each writer to join it. */
function openGuardedRoom() {
  const server = createRoomServer({
    storeDebounceMs: 0,
    host: {
      persistence: createMemoryPersistence(),
      auth: {
        admit: ({ token }) =>
          Promise.resolve({
            ok: true,
            actor: { id: token ?? 'nobody' },
            access: 'read-write',
            capabilities: [],
          }),
      },
      permissions: {
        rulesFor: () => ({
          verifyEvery: 1,
          openGuard: (shadow) =>
            createRoomChangeGuard(shadow, {
              schema,
              permissions: (actor) =>
                RIGHTS.get(actor.id) ?? {
                  edit: false,
                  suggest: false,
                  comment: false,
                  decide: false,
                },
            }),
        }),
      },
      seeds: { seed: () => Promise.resolve(seedRoom()) },
    },
  });
  cleanups.push(() => server.close());
  const { createSocket } = connectToServer(server);
  // A writer's client id orders their record among another's set at once; the higher one wins.
  return async (name: string, clientID?: number) => {
    const doc = new Doc();
    if (clientID !== undefined) doc.clientID = clientID;
    const provider = createRoomProvider({
      endpoint: 'ws://in-process.test/rooms',
      room: 'upkeep',
      doc,
      getToken: () => name,
      createSocket,
    });
    cleanups.push(() => provider.destroy());
    await vi.waitFor(() => expect(provider.getState()).toMatchObject({ synced: true }));
    const { identity } = createMemoryHost({ person: { id: name, name } });
    let ids = 0;
    const store = createRoomCommentStore({
      doc: provider.doc,
      identity,
      createId: () => `${name}-${String((ids += 1))}`,
      permissions: () => RIGHTS.get(name) ?? WRITER,
    });
    return { provider, store, ...editing(provider) };
  };
}

// A writer's editor over the room's content: changes made to its state reach the room as the sync
// binding sends them.
function editing(provider: RoomProvider) {
  const state = () => {
    const content = readContent(schema, provider.doc.get('content'));
    if (!content) throw new Error('The room has no content.');
    return EditorState.create({ doc: content });
  };
  const edit = (make: (state: EditorState) => Transaction | null) => {
    const before = state();
    const tr = make(before);
    if (!tr) throw new Error('The edit was refused.');
    const after = before.apply(tr);
    const named = after.tr;
    const sent = assignElementIds(named, {}) ? after.apply(named) : after;
    provider.doc.get('content').applyDelta(diffNodes(before.doc, sent.doc));
    return sent;
  };
  return { state, edit };
}

// Where the paragraph's text starts.
function textStart(state: EditorState): number {
  let start = -1;
  state.doc.descendants((node, pos) => {
    if (start < 0 && node.isText) start = pos;
    return start < 0;
  });
  return start;
}

const stored = (provider: RoomProvider) =>
  vi.waitFor(() => expect(provider.getState()).toMatchObject({ hasUnconfirmedChanges: false }));

async function threadOf(store: ReturnType<typeof createRoomCommentStore>, id = THREAD) {
  const listed = await store.list('upkeep');
  return listed.ok ? listed.value.find((thread) => thread.id === id) : undefined;
}

describe('DOCE-COLLAB-7.6 DOCE-COMMENTS-1.14 DOCE-COMMENTS-2.39 targets kept to the text in a guarded room', () => {
  it('keeps a writer connected who types before another person’s thread, and the target follows', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    const after = ada.edit((state) => state.tr.insertText('Now ', textStart(state)));
    await stored(ada.provider);
    // The margin, once Ada pauses (use-target-write-back.ts).
    const target = describeCommentTarget(after, THREAD);
    expect(target?.ranges[0]).toMatchObject({ element: 'a0000001', start: 8, end: 16 });
    const result = await ada.store.update?.('upkeep', THREAD, { target, quote: target?.quote });
    expect(result?.ok).toBe(true);
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
    await vi.waitFor(async () =>
      expect((await threadOf(grace.store))?.target?.ranges[0]?.start).toBe(8),
    );
    expect((await threadOf(grace.store))?.author).toBe('grace');
  });

  it('keeps a writer who may only suggest connected as their suggestion moves the target', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const sam = await join('sam');
    const after = sam.edit((state) =>
      suggestTransaction(state.tr.insertText('Now ', textStart(state)), state, { author: 'sam' }),
    );
    await stored(sam.provider);
    const target = describeCommentTarget(after, THREAD);
    const result = await sam.store.update?.('upkeep', THREAD, { target, quote: target?.quote });
    expect(result?.ok).toBe(true);
    await stored(sam.provider);
    expect(sam.provider.getState().refusal).toBeNull();
  });

  it('DOCE-COMMENTS-2.44 lets a writer store another person’s thread without a place once its text is deleted', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    ada.edit((state) => state.tr.delete(textStart(state) + 4, textStart(state) + 13));
    await stored(ada.provider);
    const target = { ranges: [], quote: 'operator' };
    expect((await ada.store.update?.('upkeep', THREAD, { target, quote: 'operator' }))?.ok).toBe(
      true,
    );
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
    await vi.waitFor(async () => expect((await threadOf(grace.store))?.target).toEqual(target));
  });

  it('refuses in the store, never in the room, a target a reader who may only comment writes', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const cleo = await join('cleo');
    const target = {
      quote: 'The',
      ranges: [{ element: 'a0000001', start: 0, end: 3, text: 'The' }],
    };
    const result = await cleo.store.update?.('upkeep', THREAD, { target, quote: 'The' });
    expect(result).toEqual({ ok: false, error: { kind: 'denied' } });
    expect(cleo.provider.getState().hasUnconfirmedChanges).toBe(false);
    expect(cleo.provider.getState().refusal).toBeNull();
    expect((await threadOf(cleo.store))?.target?.ranges[0]?.start).toBe(4);
  });

  it('refuses as a conflict a target written to a thread its owner deleted meanwhile, keeping the writer', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    ada.provider.disconnect();
    const target = {
      quote: 'operator',
      ranges: [{ element: 'a0000001', start: 8, end: 16, text: 'operator' }],
    };
    expect((await ada.store.update?.('upkeep', THREAD, { target }))?.ok).toBe(true);
    expect((await grace.store.remove('upkeep', THREAD)).ok).toBe(true);
    await stored(grace.provider);
    ada.provider.connect();
    await vi.waitFor(() =>
      expect(ada.provider.getState()).toMatchObject({ refusedChanges: 1, refusal: null }),
    );
    await stored(ada.provider);
    const deleted = await threadOf(grace.store);
    expect(deleted?.state).toBe('deleted');
    expect(deleted?.target?.ranges[0]?.start).toBe(4);
    expect(grace.provider.getState().refusal).toBeNull();
  });
});

describe('DOCE-COLLAB-7.6 DOCE-COMMENTS-2.21 DOCE-COMMENTS-2.36 DOCE-COMMENTS-2.39 suggestion threads in a guarded room', () => {
  it('starts, updates and deletes the writer’s own automatic thread', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const ada = await join('ada');
    // The margin's upkeep (use-suggestion-threads.ts): started, kept to the change, deleted.
    const thread = {
      id: 'auto0001',
      quote: 'X',
      text: '',
      suggestion: 'b0000001',
      automatic: true,
    };
    expect(
      (await ada.store.create('upkeep', { ...thread, change: { kind: 'insert', inserted: 'X' } }))
        .ok,
    ).toBe(true);
    expect(
      (
        await ada.store.update?.('upkeep', 'auto0001', {
          quote: 'XY',
          change: { kind: 'insert', inserted: 'XY' },
        })
      )?.ok,
    ).toBe(true);
    expect((await ada.store.remove('upkeep', 'auto0001')).ok).toBe(true);
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
    expect((await threadOf(ada.store, 'auto0001'))?.state).toBe('deleted');
  });

  it('refuses in the store a change written to another writer’s thread', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const ada = await join('ada');
    const result = await ada.store.update?.('upkeep', THREAD, {
      change: { kind: 'delete', deleted: 'operator' },
    });
    expect(result).toEqual({ ok: false, error: { kind: 'denied' } });
    expect(ada.provider.getState().refusal).toBeNull();
  });

  it('starts a missing thread again for another writer’s suggestion', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const ada = await join('ada');
    const again = { id: 'lost0001', quote: 'X', text: '', suggestion: 'b0000002', automatic: true };
    expect((await ada.store.create('upkeep', again)).ok).toBe(true);
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
  });

  it('records a writer’s decision on another writer’s suggestion thread', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const ada = await join('ada');
    // The decision records (use-decision-records.ts).
    const result = await ada.store.decide?.('upkeep', {
      threadId: THREAD,
      decision: 'accept',
      suggestion: 'b0000001',
    });
    expect(result?.ok).toBe(true);
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
  });

  it('refuses as a conflict a decision recorded on a thread deleted meanwhile, keeping the writer', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    ada.provider.disconnect();
    const decision = { threadId: THREAD, decision: 'reject' as const, suggestion: 'b0000001' };
    expect((await ada.store.decide?.('upkeep', decision))?.ok).toBe(true);
    expect((await grace.store.remove('upkeep', THREAD)).ok).toBe(true);
    await stored(grace.provider);
    ada.provider.connect();
    await vi.waitFor(() =>
      expect(ada.provider.getState()).toMatchObject({ refusedChanges: 1, refusal: null }),
    );
    await stored(ada.provider);
    const deleted = await threadOf(grace.store);
    expect(deleted?.state).toBe('deleted');
    expect(deleted?.decision ?? null).toBeNull();
  });

  it('refuses as a conflict the later of two writers starting one missing thread again at once', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace', 1);
    // Ada's record wins the merge, so the room sees her start overwrite Grace's.
    const ada = await join('ada', 2);
    grace.provider.disconnect();
    ada.provider.disconnect();
    const again = { id: 'lost0001', quote: 'X', text: '', suggestion: 'b0000002', automatic: true };
    expect((await grace.store.create('upkeep', again)).ok).toBe(true);
    expect((await ada.store.create('upkeep', again)).ok).toBe(true);
    grace.provider.connect();
    await stored(grace.provider);
    ada.provider.connect();
    await vi.waitFor(() =>
      expect(ada.provider.getState()).toMatchObject({ refusedChanges: 1, refusal: null }),
    );
    await stored(ada.provider);
    expect(grace.provider.getState().refusal).toBeNull();
    expect((await threadOf(grace.store, 'lost0001'))?.author).toBe('grace');
  });
});
const name = (kind: string) => JSON.stringify([kind, THREAD]);

const decidedBy = (by: string) =>
  new Map<string, unknown>([
    [
      name('thread'),
      {
        id: THREAD,
        quote: 'x',
        suggestion: 's1',
        state: 'open',
        author: 'grace',
        createdAt: 'a',
      },
    ],
    [name('state'), { state: 'resolved', by, at: 'b' }],
    [name('decision'), { decision: 'accept', suggestion: 's1', by, at: 'b' }],
  ]);

const takeBackAs = (by: string, actor: string) => {
  const before = decidedBy(by);
  const after = new Map(before);
  after.delete(name('decision'));
  after.set(name('state'), { state: 'open', by: actor, at: 'c' });
  const permissions = { edit: false, suggest: false, comment: false, decide: true };
  return checkCommentChanges({ before, after, actor, permissions });
};

describe('DOCE-COMMENTS-2.42 a decision taken back in a guarded room', () => {
  it('opens the thread again and drops the writer’s own decision, which the guard lets through', async () => {
    const join = openGuardedRoom();
    await join('grace');
    const ada = await join('ada');
    const decision = { threadId: THREAD, decision: 'accept' as const, suggestion: 'b0000001' };
    expect((await ada.store.decide?.('upkeep', decision))?.ok).toBe(true);
    const undone = await ada.store.undecide?.('upkeep', THREAD);
    expect(undone).toMatchObject({ ok: true, value: { state: 'open' } });
    expect(undone?.ok && undone.value.decision).toBeFalsy();
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
  });

  it('lets a reader who may decide but not comment take back only their own decision', () => {
    expect(takeBackAs('ada', 'ada')).toBe(true);
    expect(takeBackAs('grace', 'ada')).toBe(false);
  });
});

describe('DOCE-COMMENTS-2.46 a decision taken back restores the state it found', () => {
  it('returns a thread another person resolved to resolved by them, in the room', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    const resolved = await grace.store.setState('upkeep', THREAD, 'resolved');
    const { resolvedAt } = resolved.ok ? resolved.value : { resolvedAt: undefined };
    await stored(grace.provider);
    await vi.waitFor(async () => expect((await threadOf(ada.store))?.state).toBe('resolved'));
    const decision = { threadId: THREAD, decision: 'accept' as const, suggestion: 'b0000001' };
    expect(await ada.store.decide?.('upkeep', decision)).toMatchObject({
      ok: true,
      value: { resolvedBy: 'ada', decision: { before: { state: 'resolved', by: 'grace' } } },
    });
    expect(await ada.store.undecide?.('upkeep', THREAD)).toMatchObject({
      ok: true,
      value: { state: 'resolved', resolvedBy: 'grace', resolvedAt },
    });
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
    await vi.waitFor(async () =>
      expect(await threadOf(grace.store)).toMatchObject({ state: 'resolved', resolvedBy: 'grace' }),
    );
  });

  it('keeps a state another person set after the decision, in the room', async () => {
    const join = openGuardedRoom();
    const grace = await join('grace');
    const ada = await join('ada');
    await grace.store.setState('upkeep', THREAD, 'resolved');
    await stored(grace.provider);
    await vi.waitFor(async () => expect((await threadOf(ada.store))?.state).toBe('resolved'));
    const decision = { threadId: THREAD, decision: 'accept' as const, suggestion: 'b0000001' };
    expect((await ada.store.decide?.('upkeep', decision))?.ok).toBe(true);
    await stored(ada.provider);
    await vi.waitFor(async () => expect((await threadOf(grace.store))?.resolvedBy).toBe('ada'));
    expect((await grace.store.setState('upkeep', THREAD, 'open')).ok).toBe(true);
    await stored(grace.provider);
    await vi.waitFor(async () => expect((await threadOf(ada.store))?.state).toBe('open'));
    expect(await ada.store.undecide?.('upkeep', THREAD)).toMatchObject({
      ok: true,
      value: { state: 'open' },
    });
    await stored(ada.provider);
    expect(ada.provider.getState().refusal).toBeNull();
    await vi.waitFor(async () => {
      const thread = await threadOf(grace.store);
      expect(thread?.state).toBe('open');
      expect(thread?.decision).toBeUndefined();
    });
  });

  it('lets a reader who may decide but not comment write back only the state the decision found', () => {
    const name = (kind: string) => JSON.stringify([kind, THREAD]);
    const thread = {
      id: THREAD,
      quote: 'x',
      suggestion: 's1',
      state: 'open',
      author: 'grace',
      createdAt: 'a',
    };
    const graceResolved = { state: 'resolved', by: 'grace', at: 'a2' };
    const decision = { decision: 'accept', suggestion: 's1', by: 'ada', at: 'b' };
    const permissions = { edit: false, suggest: false, comment: false, decide: true };
    const decided = new Map<string, unknown>([
      [name('thread'), thread],
      [name('state'), { state: 'resolved', by: 'ada', at: 'b' }],
      [name('decision'), { ...decision, before: graceResolved }],
    ]);
    const takeBack = (state: JsonValue | undefined) => {
      const after = new Map(decided);
      after.delete(name('decision'));
      if (state === undefined) after.delete(name('state'));
      else after.set(name('state'), state);
      return checkCommentChanges({ before: decided, after, actor: 'ada', permissions });
    };
    expect(takeBack(graceResolved)).toBe(true);
    expect(takeBack({ state: 'open', by: 'ada', at: 'c' })).toBe(false);
    expect(takeBack({ ...graceResolved, at: 'other' })).toBe(false);
    // Once someone changed the thread's state after the decision, taking it back writes no state.
    const reopened = new Map(decided).set(name('state'), { state: 'open', by: 'grace', at: 'c' });
    const after = new Map(reopened).set(name('state'), graceResolved);
    after.delete(name('decision'));
    expect(checkCommentChanges({ before: reopened, after, actor: 'ada', permissions })).toBe(false);
    after.set(name('state'), { state: 'open', by: 'grace', at: 'c' });
    expect(checkCommentChanges({ before: reopened, after, actor: 'ada', permissions })).toBe(true);
    // A decision must keep the state it found: one that names another is refused.
    const open = new Map<string, unknown>([
      [name('thread'), thread],
      [name('state'), graceResolved],
    ]);
    const decide = (before: JsonValue) =>
      checkCommentChanges({
        before: open,
        after: new Map([
          ...open,
          [name('state'), { state: 'resolved', by: 'ada', at: 'b' }],
          [name('decision'), { ...decision, before }],
        ]),
        actor: 'ada',
        permissions,
      });
    expect(decide(graceResolved)).toBe(true);
    expect(decide(null)).toBe(false);
    expect(decide({ state: 'resolved', by: 'cleo', at: 'z' })).toBe(false);
  });
});

describe('DOCE-COLLAB-7.6 the guard’s rule for targets and quotes', () => {
  const name = (kind: string) => JSON.stringify([kind, THREAD]);
  const before = new Map<string, unknown>([
    [
      name('thread'),
      {
        id: THREAD,
        quote: 'operator',
        suggestion: null,
        state: 'open',
        author: 'grace',
        createdAt: '2026-01-05',
      },
    ],
  ]);
  const moved = {
    value: {
      ranges: [{ element: 'a0000001', start: 8, end: 16, text: 'operator' }],
      quote: 'operator',
    },
    at: '2026-01-06',
  };
  const judge = (records: [string, unknown][], actor: string, permissions: GuardPermissions) =>
    checkCommentChanges({ before, after: new Map([...before, ...records]), actor, permissions });

  it('lets a writer who may edit or suggest move another person’s target and quote', () => {
    const records: [string, unknown][] = [
      [name('target'), moved],
      [name('quote'), { value: 'operator', at: '2026-01-06' }],
    ];
    expect(judge(records, 'ada', WRITER)).toBe(true);
    expect(judge(records, 'sam', SUGGESTER)).toBe(true);
    expect(judge(records, 'ada', { ...WRITER, comment: false, decide: false })).toBe(true);
  });

  it('refuses it to a reader who may only comment, an emptied target, a change and a deleted thread', () => {
    expect(judge([[name('target'), moved]], 'cleo', COMMENTER)).toBe(false);
    expect(judge([[name('target'), { value: null, at: '2026-01-06' }]], 'ada', WRITER)).toBe(false);
    expect(judge([[name('target'), { value: moved.value }]], 'ada', WRITER)).toBe(false);
    expect(
      judge([[name('change'), { value: { kind: 'format' }, at: '2026-01-06' }]], 'ada', WRITER),
    ).toBe(false);
    const removed: [string, unknown] = [name('removed'), { by: 'grace', at: '2026-01-06' }];
    const deleted = new Map([...before, removed]);
    expect(
      checkCommentChanges({
        before: deleted,
        after: new Map([...deleted, [name('target'), moved]]),
        actor: 'ada',
        permissions: WRITER,
      }),
    ).toBe(false);
    // The owner's rules stay: they may still empty their own target.
    expect(judge([[name('target'), { value: null, at: '2026-01-06' }]], 'grace', WRITER)).toBe(
      true,
    );
  });

  it('reads a change crossed by a deletion or a thread started twice as the writer’s, and a forged one as not', () => {
    const removed: [string, unknown] = [name('removed'), { by: 'grace', at: '2026-01-06' }];
    const deleted = new Map([...before, removed]);
    const crossed = (after: Map<string, unknown>, actor: string, from = deleted) =>
      isCrossedCommentChange({ before: from, after, actor, permissions: WRITER });
    expect(crossed(new Map([...deleted, [name('target'), moved]]), 'ada')).toBe(true);
    // Taking the deletion away is no crossing.
    expect(crossed(new Map([...before, [name('target'), moved]]), 'ada')).toBe(false);
    // A reader who may only comment had no right to the target, crossed or not.
    expect(
      isCrossedCommentChange({
        before: deleted,
        after: new Map([...deleted, [name('target'), moved]]),
        actor: 'cleo',
        permissions: COMMENTER,
      }),
    ).toBe(false);
    // The thread started again by Ada over Grace's start.
    const thread = expectPresent(before.get(name('thread')));
    const restarted = new Map([[name('thread'), { ...thread, author: 'ada' }]]);
    expect(crossed(restarted, 'ada', before)).toBe(true);
    // A thread record naming someone else is forged, crossed or not.
    const forged = new Map([[name('thread'), { ...thread, author: 'cleo' }]]);
    expect(crossed(forged, 'ada', before)).toBe(false);
  });
});
