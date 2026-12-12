// @vitest-environment node
import {
  createRoomProvider,
  type RoomProvider,
} from '@flamboyantengineer/collaboration-tools/client';
import {
  createMemoryPersistence,
  createRoomServer,
  type RoomServer,
} from '@flamboyantengineer/collaboration-tools/server';
import { connectToServer } from '@flamboyantengineer/collaboration-tools/testing';
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, mergeUpdates } from '@y/y';
import { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import stored from '../../test/fixtures/yjs-pending-updates.json' with { type: 'json' };
import { roomSynced } from '../../test/room-synced.js';
import { createMemoryDrafts } from '../host/memory-session.js';
import type { LifecycleEvent } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { encodeRoomDocument } from './convert.js';
import {
  captureRoomDraft,
  keepRoomDrafts,
  mergeRoomDraft,
  readRoomGeneration,
  restoreRoomDraft,
  type RoomDraft,
} from './offline.js';

const providers: RoomProvider[] = [];
let server: RoomServer | null = null;

afterEach(async () => {
  for (const provider of providers.splice(0)) provider.destroy();
  await server?.close();
  server = null;
  vi.useRealTimers();
});

function startServer() {
  server = createRoomServer({
    host: {
      permissions: { rulesFor: () => ({ required: {}, otherwise: 'write' }) },
      auth: {
        admit: () =>
          Promise.resolve({
            ok: true,
            actor: { id: 'ada' },
            access: 'read-write',
            capabilities: ['write'],
          }),
      },
      persistence: createMemoryPersistence(),
    },
    storeDebounceMs: 10,
    storeMaxDebounceMs: 20,
  });
  return connectToServer(server).createSocket;
}

function openProvider(
  createSocket: ReturnType<typeof startServer>,
  doc: Doc,
  unconfirmedUpdates: readonly Uint8Array[] = [],
) {
  const provider = createRoomProvider({
    endpoint: 'ws://in-process.test/rooms',
    room: 'offline',
    doc,
    createSocket,
    unconfirmedUpdates,
  });
  providers.push(provider);
  return provider;
}

const textOf = (doc: Doc) => String(doc.get('content').toString());

const write = (doc: Doc, at: number, text: string) => {
  doc.get('content').insert(at, text);
};

async function readDraft(drafts: ReturnType<typeof createMemoryDrafts>): Promise<RoomDraft> {
  const read = await drafts.get('doc', 'room');
  if (!read.ok || read.value?.mode !== 'room') throw new Error('No room draft was kept.');
  return read.value;
}

describe('room-mode drafts', () => {
  it('DOCE-SESSION-6.7 keeps the latest state after a lifecycle save and a slow preceding write', async () => {
    const provider = openProvider(startServer(), new Doc());
    const connection = provider;
    await roomSynced(connection);
    provider.disconnect();
    const drafts = createMemoryDrafts();
    const put = drafts.put.bind(drafts);
    const held: (() => void)[] = [];
    const writes = vi.spyOn(drafts, 'put').mockImplementation(async (...args) => {
      if (held.length === 0)
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return put(...args);
    });
    let onLifecycle: ((event: LifecycleEvent) => void) | undefined;
    const kept = keepRoomDrafts({
      documentId: 'doc',
      drafts,
      connection,
      lifecycle: {
        subscribe: (onEvent) => {
          onLifecycle = onEvent;
          return () => {
            onLifecycle = undefined;
          };
        },
      },
    });
    write(provider.doc, 0, 'First');
    const first = kept.flush();
    expect(held).toHaveLength(1);
    write(provider.doc, 5, ', second');
    onLifecycle?.('hidden');
    write(provider.doc, 13, ', third');
    kept.stop();
    expect(writes).toHaveBeenCalledTimes(1);

    held[0]?.();
    await first;
    await vi.waitFor(async () => {
      const restored = new Doc();
      try {
        expect(restoreRoomDraft(restored, await readDraft(drafts))).toBe(true);
        expect(textOf(restored)).toContain('First, second, third');
      } finally {
        restored.destroy();
      }
    });
  });

  it('DOCE-SESSION-6.7 keeps its restored baseline independent of the opened draft', async () => {
    const provider = openProvider(startServer(), new Doc());
    const connection = provider;
    await roomSynced(connection);
    connection.getUnconfirmedUpdates = () => [new Uint8Array([1])];
    const restored = captureRoomDraft(connection, { confirmed: new Uint8Array([7, 8]) });
    const keeping = keepRoomDrafts({
      documentId: 'doc',
      connection,
      restored,
      drafts: createMemoryDrafts(),
      delay: 60_000,
    });
    restored.confirmed?.fill(0);
    try {
      expect(keeping.capture().confirmed).toEqual(new Uint8Array([7, 8]));
    } finally {
      keeping.stop();
    }
  });

  it('DOCE-SESSION-6.7 captures unconfirmed bytes independently of the provider queue', async () => {
    const provider = openProvider(startServer(), new Doc());
    const connection = provider;
    await roomSynced(connection);
    const update = new Uint8Array([1, 2, 3]);
    const queued = [update];
    const previous = new Uint8Array([7, 8]);
    connection.getUnconfirmedUpdates = () => queued;
    const captured = captureRoomDraft(connection, { confirmed: previous });
    update.fill(0);
    queued.length = 0;
    previous.fill(0);
    expect(captured.unconfirmed).toEqual([new Uint8Array([1, 2, 3])]);
    expect(captured.confirmed).toEqual(new Uint8Array([7, 8]));
  });

  it('DOCE-SESSION-6.7 keeps the state, the unconfirmed changes and the confirmed base', async () => {
    const createSocket = startServer();
    const drafts = createMemoryDrafts();
    const provider = openProvider(createSocket, new Doc());
    const connection = provider;
    await roomSynced(connection);
    const kept = keepRoomDrafts({ documentId: 'doc', drafts, connection, delay: 10 });
    write(provider.doc, 0, 'Hello');
    expect(await connection.whenStored()).toBe(true);
    await vi.waitFor(async () => expect((await readDraft(drafts)).unconfirmed).toEqual([]));
    const confirmed = await readDraft(drafts);
    expect(confirmed.confirmed).toEqual(confirmed.state);
    expect(confirmed.generation).toBe(readRoomGeneration(provider.doc));
    expect(confirmed.generation).not.toBeNull();

    provider.disconnect();
    write(provider.doc, 5, ' world');
    await kept.flush();
    const offline = await readDraft(drafts);
    expect(offline.unconfirmed).toHaveLength(1);
    expect(offline.confirmed).toEqual(confirmed.state);
    const base = new Doc();
    applyUpdate(base, offline.confirmed ?? new Uint8Array());
    expect(textOf(base)).toBe('Hello');
    kept.stop();
  });

  it('DOCE-SESSION-6.7 takes the confirmed base when the connection is lost, before the draft is kept', async () => {
    const createSocket = startServer();
    const drafts = createMemoryDrafts();
    const provider = openProvider(createSocket, new Doc());
    const connection = provider;
    await roomSynced(connection);
    const kept = keepRoomDrafts({ documentId: 'doc', drafts, connection, delay: 1e6 });
    write(provider.doc, 0, 'Hello');
    expect(await connection.whenStored()).toBe(true);
    await vi.waitFor(() => expect(connection.getState().hasUnconfirmedChanges).toBe(false));
    provider.disconnect();
    write(provider.doc, 5, ' offline');
    await kept.flush();
    const base = new Doc();
    applyUpdate(base, (await readDraft(drafts)).confirmed ?? new Uint8Array());
    expect(textOf(base)).toBe('Hello');
    kept.stop();
  });

  it('DOCE-SESSION-6.7 keeps the draft at once when the page is hidden or left', async () => {
    const createSocket = startServer();
    const drafts = createMemoryDrafts();
    const provider = openProvider(createSocket, new Doc());
    const connection = provider;
    await roomSynced(connection);
    const listeners: ((event: LifecycleEvent) => void)[] = [];
    const lifecycle = {
      subscribe: (listener: (event: LifecycleEvent) => void) => {
        listeners.push(listener);
        return () => undefined;
      },
    };
    const kept = keepRoomDrafts({ documentId: 'doc', drafts, connection, lifecycle, delay: 1e6 });
    write(provider.doc, 0, 'Hello');
    for (const listener of listeners) listener('leaving');
    const draft = await vi.waitFor(() => readDraft(drafts));
    const restored = new Doc();
    applyUpdate(restored, draft.state);
    expect(textOf(restored)).toBe('Hello');
    kept.stop();
  });

  it('DOCE-SESSION-6.7 keeps a change still waiting to be kept when it stops', async () => {
    const createSocket = startServer();
    const drafts = createMemoryDrafts();
    const provider = openProvider(createSocket, new Doc());
    const connection = provider;
    await roomSynced(connection);
    const kept = keepRoomDrafts({ documentId: 'doc', drafts, connection, delay: 1e6 });
    provider.disconnect();
    write(provider.doc, 0, 'Hello');
    kept.stop();
    const draft = await vi.waitFor(() => readDraft(drafts));
    expect(draft.unconfirmed.length).toBeGreaterThan(0);
    const restored = new Doc();
    applyUpdate(restored, draft.state);
    expect(textOf(restored)).toBe('Hello');
    write(provider.doc, 5, ' again');
    await kept.flush();
    applyUpdate(restored, (await readDraft(drafts)).state);
    expect(textOf(restored)).toBe('Hello');
  });

  it('DOCE-SESSION-6.8 sends edits made offline across a reload once connected again', async () => {
    const createSocket = startServer();
    const drafts = createMemoryDrafts();
    const first = openProvider(createSocket, new Doc());
    const firstConnection = first;
    await roomSynced(firstConnection);
    const kept = keepRoomDrafts({ documentId: 'doc', drafts, connection: firstConnection });
    write(first.doc, 0, 'Hello');
    expect(await firstConnection.whenStored()).toBe(true);
    first.disconnect();
    write(first.doc, 5, ' offline');
    await kept.flush();
    kept.stop();
    first.destroy();

    // The reload: a new document from the draft, before connecting.
    const draft = await readDraft(drafts);
    const doc = new Doc();
    expect(restoreRoomDraft(doc, draft)).toBe(true);
    expect(textOf(doc)).toBe('Hello offline');
    const second = openProvider(createSocket, doc, draft.unconfirmed);
    expect(await second.whenStored()).toBe(true);

    const reader = openProvider(createSocket, new Doc());
    await vi.waitFor(() => expect(textOf(reader.doc)).toBe('Hello offline'));
  });

  it('DOCE-SESSION-6.8 restores cached updates whole, whatever order they were kept in', () => {
    const updates = stored.map((base64) => new Uint8Array(Buffer.from(base64, 'base64')));
    const reference = new Doc();
    applyUpdate(reference, mergeUpdates(updates));
    const half = Math.floor(updates.length / 2);
    const doc = new Doc();
    const restored = restoreRoomDraft(doc, {
      mode: 'room',
      generation: null,
      // The later updates first, as a cache could hold them.
      state: mergeUpdates(updates.slice(half)),
      unconfirmed: [mergeUpdates(updates.slice(0, half))],
      confirmed: null,
      savedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(restored).toBe(true);
    expect(encodeStateVector(doc)).toEqual(encodeStateVector(reference));
  });
});

const textOfState = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|');

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const file = (...texts: string[]): DocumentFile => ({
  formatVersion: 1,
  sections: [
    { name: null, content: texts.map((text, at) => paragraph(`a000000${String(at + 1)}`, text)) },
  ],
});

describe('merging a room draft into a new generation', () => {
  const schema = createDocumentSchema();
  const editorOf = (content: DocumentFile) =>
    EditorState.create({ doc: readDocumentFile(content, schema).doc });
  const draftOf = (mine: DocumentFile, confirmed: DocumentFile | null): RoomDraft => {
    const state = encodeRoomDocument(mine, { schema });
    return {
      mode: 'room',
      generation: 'g1',
      state,
      unconfirmed: [state],
      confirmed: confirmed && encodeRoomDocument(confirmed, { schema }),
      savedAt: '2026-01-01T00:00:00.000Z',
    };
  };

  const memo = { id: 'memo', revision: 'rev-1' };
  const revised = { id: 'memo', revision: 'rev-2' };
  const letter = { id: 'letter', revision: null };
  it.each([
    { name: 'local', base: null, mine: memo, theirs: null, expected: memo },
    { name: 'remote', base: memo, mine: memo, theirs: revised, expected: undefined },
    { name: 'matching', base: memo, mine: letter, theirs: letter, expected: undefined },
    { name: 'base', base: memo, mine: null, theirs: memo, expected: null },
  ])(
    'DOCE-SESSION-6.9 recovers a $name pin alongside the new room text',
    ({ base, mine, theirs, expected }) => {
      const draft = draftOf({ ...file('One'), template: mine }, { ...file('One'), template: base });
      const state = editorOf(file('Room text'));
      const merge = mergeRoomDraft(state, draft, { schema, pin: theirs });
      expect(merge.pin).toEqual(expected);
      expect(merge.leftovers).toEqual([]);
      expect(merge.transaction).toBeNull();
    },
  );

  it('DOCE-SESSION-6.9 treats a legacy draft with no template field as no pin change', () => {
    const draft = draftOf(file('Offline'), { ...file('One'), template: memo });
    const doc = new Doc();
    try {
      applyUpdate(doc, draft.state);
      doc.get('meta').deleteAttr('template');
      draft.state = encodeStateAsUpdate(doc);
      draft.unconfirmed = [draft.state];
    } finally {
      doc.destroy();
    }
    const state = editorOf(file('One'));
    const merge = mergeRoomDraft(state, draft, { schema, pin: revised });
    expect(merge.pin).toBeUndefined();
    expect(merge.leftovers).toEqual([]);
    expect(merge.transaction?.doc.textContent).toBe('Offline');
  });

  it('DOCE-SESSION-6.9 reports both revisions for competing choices', () => {
    const draft = draftOf(
      { ...file('One'), template: revised },
      { ...file('One'), template: letter },
    );
    const merge = mergeRoomDraft(editorOf(file('One')), draft, { schema, pin: memo });
    expect(merge.pin).toBeUndefined();
    expect(merge.leftovers).toMatchObject([{ template: { mine: revised, theirs: memo } }]);
  });

  it('DOCE-SESSION-6.9 takes offline edits into blocks the new generation left alone', () => {
    const state = editorOf(file('One', 'Two changed'));
    const merge = mergeRoomDraft(state, draftOf(file('One offline', 'Two'), file('One', 'Two')), {
      schema,
    });
    expect(merge.leftovers).toEqual([]);
    expect(merge.transaction).not.toBeNull();
    const next = state.apply(merge.transaction ?? state.tr);
    expect(textOfState(next)).toBe('One offline|Two changed');
  });

  it.each(['state', 'baseline'])(
    'DOCE-SESSION-6.8 DOCE-SESSION-6.9 refuses to merge a partially integrated draft %s',
    (part) => {
      const state = editorOf(file('Original'));
      const draft = draftOf(file('Locally changed'), file('Original'));
      const incomplete = stored[1];
      if (!incomplete) throw new Error('Missing dependent update.');
      const missing = new Uint8Array(Buffer.from(incomplete, 'base64'));
      if (part === 'state') draft.unconfirmed = [missing];
      else
        draft.confirmed = mergeUpdates([
          new Uint8Array(encodeRoomDocument(file('Original'), { schema })),
          missing,
        ]);
      expect(() => mergeRoomDraft(state, draft, { schema })).toThrow(/incomplete/i);
      expect(textOfState(state)).toBe('Original');
    },
  );

  it('DOCE-SESSION-6.9 keeps the new generation in blocks both changed and reports the draft', () => {
    const state = editorOf(file('One there', 'Two'));
    const merge = mergeRoomDraft(state, draftOf(file('One offline', 'Two'), file('One', 'Two')), {
      schema,
    });
    expect(merge.transaction).toBeNull();
    expect(merge.leftovers).toMatchObject([
      { id: 'a0000001', theirs: { attrs: { id: 'a0000001' } } },
    ]);
    expect(JSON.stringify(merge.leftovers[0]?.mine)).toContain('One offline');
  });

  it('DOCE-SESSION-6.9 ignores unreadable cached state when the draft has no changes to recover', () => {
    const state = editorOf(file('Current'));
    const draft = { ...draftOf(file('Old'), null), unconfirmed: [], state: new Uint8Array([1]) };
    expect(mergeRoomDraft(state, draft, { schema })).toEqual({ transaction: null, leftovers: [] });
  });

  it('DOCE-SESSION-6.9 merges nothing from a draft with no unconfirmed changes', () => {
    const state = editorOf(file('One', 'Two'));
    const draft = { ...draftOf(file('Other', 'Two'), file('One', 'Two')), unconfirmed: [] };
    expect(mergeRoomDraft(state, draft, { schema })).toEqual({ transaction: null, leftovers: [] });
  });

  it('DOCE-SESSION-6.9 reports every differing block when no confirmed state is known', () => {
    const state = editorOf(file('One', 'Two'));
    const merge = mergeRoomDraft(state, draftOf(file('One offline', 'Two'), null), { schema });
    expect(merge.transaction).toBeNull();
    expect(merge.leftovers.map((leftover) => leftover.id)).toEqual(['a0000001']);
  });
});
