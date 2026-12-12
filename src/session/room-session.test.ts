import { getEventListeners } from 'node:events';
import { Type } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { roomSynced } from '../../test/room-synced.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { readContent } from '../collab/delta.js';
import { diffNodes } from '../collab/diff.js';
import { sendRoomDocument } from '../collab/offline.js';
import { createRoomScope } from '../collab/room-scope.js';
import { selectBody } from '../engine/editing-commands.js';
import { listPeers } from '../engine/presence.js';
import { undoCommand } from '../engine/undo-commands.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost, type MemoryHostOptions } from '../host/memory-host.js';
import type { CollaborationAdapter, RoomState } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { isFields } from '../utils/value-guards.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { createRoomSession } from './room-session.js';
import { createDocumentVersions } from './versions.js';
const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'Hello' }],
        },
      ],
    },
  ],
};

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];
const views: EditorView[] = [];

afterEach(async () => {
  for (const view of views.splice(0)) view.destroy();
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

const roomsFor = (content: DocumentFile = DOCUMENT, options: Partial<SessionRoomsOptions> = {}) => {
  rooms = createSessionRooms({ documents: [{ id: 'doc', content }], ...options });
  return rooms;
};
type SessionRoomsOptions = Parameters<typeof createSessionRooms>[0];

// A session for `person` on the rooms, with a memory host's other adapters.
function openAs(person: string, options: MemoryHostOptions = {}) {
  const host = createMemoryHost({ person: { id: person, name: person }, ...options });
  const session = createRoomSession({
    host: { ...host, collaboration: rooms?.adapter(person) },
    documentId: 'doc',
    // The test's own events count as the reader's, placed in the content from the start.
    presence: { isReader: () => true, placed: true },
  });
  sessions.push(session);
  return session;
}

const shown = (session: DocumentSession) => {
  const document = session.document.get();
  if (!document) throw new Error('The session has no document.');
  return document;
};

const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size);

// An editor view on the session's state, as `DocumentEditor` mounts it, so the room binds.
function mount(session: DocumentSession) {
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: shown(session).state,
    dispatchTransaction: (tr) => {
      const next = view.state.apply(tr);
      view.updateState(next);
      session.update(next);
    },
  });
  views.push(view);
  return view;
}
function below(type: Type, index: number): Type {
  const child: unknown = type.get(index);
  if (child instanceof Type) return child;
  throw new Error(`No shared type at ${String(index)}.`);
}

// Writes a block of a type no schema here has into the room through a person's connection, as a
// reader on a newer schema would.
function writeUnknownBlock(room: SessionRooms, person: string) {
  const doc = room.providerOf(person)?.doc;
  if (!doc) throw new Error(`${person} has no connection.`);
  const blocks = below(below(below(doc.get('content'), 0), 0), 1);
  const added = createDelta('hologram').insert('Seen from every side.').done();
  blocks.applyDelta(createDelta().retain(1).insert([added]).done());
}

// A connection's reload subscription that throws, as a host's may.
function failToFollow(): () => void {
  throw new Error('Cannot follow reloads.');
}

describe('createRoomSession', () => {
  it('DOCE-SESSION-3.1 destroys a late connection once and opens the next session cleanly', async () => {
    const adapter = roomsFor().adapter('ada');
    const connected = await adapter.connect('doc');
    if (!connected.ok) throw new Error('Cannot prepare connection.');
    const destroy = vi.spyOn(connected.value, 'destroy');
    const held = deferred<Awaited<ReturnType<typeof adapter.connect>>>();
    const connect = vi.spyOn(adapter, 'connect').mockReturnValueOnce(held.promise);
    const host = { ...createMemoryHost(), collaboration: adapter };
    const first = createRoomSession({ host, documentId: 'doc' });
    sessions.push(first);
    await vi.waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
    first.close();
    held.resolve(connected);
    expect(await first.ready).toBe(false);
    first.close();
    expect(destroy).toHaveBeenCalledTimes(1);
    const second = createRoomSession({ host, documentId: 'doc' });
    sessions.push(second);
    expect(await second.ready).toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
    second.close();
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('DOCE-SESSION-3.1 releases the connection on close while rights are still loading', async () => {
    const host = createMemoryHost();
    const adapter = roomsFor().adapter('ada');
    const connected = await adapter.connect('doc');
    if (!connected.ok) throw new Error('Cannot prepare connection.');
    const destroy = vi.spyOn(connected.value, 'destroy');
    const loading = deferred<Awaited<ReturnType<typeof host.permissions.capabilities>>>();
    const rights = vi.spyOn(host.permissions, 'capabilities').mockReturnValueOnce(loading.promise);
    vi.spyOn(adapter, 'connect').mockResolvedValueOnce(connected);
    const session = createRoomSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    await vi.waitFor(() => expect(rights).toHaveBeenCalled());
    session.close();
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(1));
    loading.resolve({ ok: true, value: FULL_CAPABILITIES });
    expect(await session.ready).toBe(false);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('DOCE-SESSION-3.2 opens a document in its room once the connection synced', async () => {
    roomsFor();
    const session = openAs('ada');
    expect(session.mode).toBe('room');
    expect(session.status.get().load).toBe('connecting');
    expect(await session.ready).toBe(true);
    const document = shown(session);
    expect(textOf(document.state)).toBe('Hello');
    expect(document.pin).toBeNull();
    expect(document.capabilities).toEqual(FULL_CAPABILITIES);
    expect(document.editingMode).toBe('edit');
    expect(session.status.get().load).toBe('ready');
  });

  it('DOCE-SESSION-1.3 releases the abort listener after each successful first sync', async () => {
    const adapter = roomsFor().adapter('ada');
    const connect = vi.spyOn(adapter, 'connect');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    await session.suspend();
    expect(await session.resume()).toBe(true);
    const signal = connect.mock.calls[0]?.[1]?.signal;
    if (!signal) throw new Error('Missing session signal.');
    expect(getEventListeners(signal, 'abort')).toHaveLength(0);
  });

  it('DOCE-SESSION-1.3 skips connecting to a closed room after a pending draft read', async () => {
    const host = createMemoryHost();
    if (!host.drafts) throw new Error('Missing drafts.');
    const draft = deferred<Awaited<ReturnType<typeof host.drafts.get>>>();
    const read = vi.spyOn(host.drafts, 'get').mockReturnValue(draft.promise);
    const adapter = roomsFor().adapter('ada');
    const connect = vi.spyOn(adapter, 'connect');
    const session = createRoomSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(read).toHaveBeenCalled();
    session.close();
    draft.resolve({ ok: true, value: null });
    expect(await session.ready).toBe(false);
    expect(connect).not.toHaveBeenCalled();
  });

  it('DOCE-SESSION-1.3 joins no room when closed before it opens', async () => {
    const room = roomsFor();
    const adapter = room.adapter('ada');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    session.close();
    expect(await session.ready).toBe(false);
    expect(session.document.get()).toBeNull();
  });

  it('DOCE-SESSION-3.2 reports a host with no rooms and a refused connection', async () => {
    const session = createRoomSession({
      host: createMemoryHost(),
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: { kind: 'unavailable' } });
    roomsFor(DOCUMENT, { refused: ['eve'] });
    const refused = openAs('eve');
    expect(await refused.ready).toBe(false);
    expect(refused.status.get()).toMatchObject({ load: 'failed', error: { kind: 'denied' } });
    expect(refused.document.get()).toBeNull();
  });

  it('DOCE-SESSION-3.2 refuses a connection whose document is not a shared document', async () => {
    const rooms = roomsFor().adapter('ada');
    let closed = false;
    const adapter: CollaborationAdapter = {
      connect: async (documentId, options) => {
        const connected = await rooms.connect(documentId, options);
        if (!connected.ok) return connected;
        const destroy = () => {
          closed = true;
          connected.value.destroy();
        };
        return { ok: true, value: { ...connected.value, doc: { content: [] }, destroy } };
      },
    };
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: { kind: 'unavailable' } });
    expect(session.document.get()).toBeNull();
    expect(closed).toBe(true);
  });

  it('DOCE-SESSION-3.2 fails to open a room whose document its schema cannot read', async () => {
    const room = roomsFor();
    const grace = openAs('grace');
    await grace.ready;
    writeUnknownBlock(room, 'grace');
    await grace.flush();
    const ada = openAs('ada');
    expect(await ada.ready).toBe(false);
    expect(ada.status.get()).toMatchObject({ load: 'failed', error: { kind: 'unavailable' } });
    expect(ada.status.get().error?.message).toContain('hologram');
    expect(ada.document.get()).toBeNull();
  });

  it('DOCE-SESSION-1.2 DOCE-SESSION-3.2 reports editor state preparation failures and closes the connection', async () => {
    const room = roomsFor();
    const adapter = room.adapter('ada');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      createState: () => {
        throw new Error('Cannot prepare the editor state.');
      },
    });
    sessions.push(session);
    await expect(session.ready).resolves.toBe(false);
    expect(session.status.get()).toMatchObject({
      load: 'failed',
      error: { kind: 'unavailable', message: 'Cannot prepare the editor state.' },
    });
    expect(session.document.get()).toBeNull();
    expect(room.providerOf('ada')?.getState().status).toBe('disconnected');
  });

  it.each(['state', 'reload'])(
    'DOCE-SESSION-1.2 DOCE-SESSION-3.2 closes the connection when its %s subscription throws',
    async (failurePoint) => {
      const room = roomsFor();
      const real = room.adapter('ada');
      const message = 'Cannot follow the connection.';
      const fail = () => {
        throw new Error(message);
      };
      let subscriptions = 0;
      const adapter: typeof real = {
        connect: async (...args) => {
          const connected = await real.connect(...args);
          if (!connected.ok) return connected;
          const connection = connected.value;
          const getState = () => {
            const state = connection.getState();
            return failurePoint === 'state' ? { ...state, synced: false } : state;
          };
          const subscribe: typeof connection.subscribe = (listener) => {
            if (failurePoint === 'state') return fail();
            const stop = connection.subscribe(listener);
            subscriptions += 1;
            return () => {
              subscriptions -= 1;
              stop();
            };
          };
          return { ok: true, value: { ...connection, getState, subscribe, onReload: fail } };
        },
      };
      const session = createRoomSession({
        host: { ...createMemoryHost(), collaboration: adapter },
        documentId: 'doc',
      });
      sessions.push(session);
      expect(await session.ready).toBe(false);
      expect(session.status.get()).toMatchObject({
        load: 'failed',
        error: { kind: 'unavailable', message },
      });
      expect(session.document.get()).toBeNull();
      expect(subscriptions).toBe(0);
      expect(room.providerOf('ada')?.getState().status).toBe('disconnected');
    },
  );

  it.each([true, false])(
    'DOCE-SESSION-1.4 DOCE-COLLAB-4.9 uses the live edit capability (%s) for remote id repairs',
    async (mayEdit) => {
      const room = roomsFor();
      const host = createMemoryHost({
        capabilities: mayEdit ? READ_ONLY_CAPABILITIES : FULL_CAPABILITIES,
      });
      const reader = createRoomSession({
        host: { ...host, collaboration: room.adapter('ada') },
        documentId: 'doc',
      });
      sessions.push(reader);
      const writer = openAs('grace');
      await Promise.all([writer.ready, reader.ready]);
      const view = mount(reader);
      host.memory.setCapabilities(mayEdit ? FULL_CAPABILITIES : READ_ONLY_CAPABILITIES);
      const shared = expectPresent(room.providerOf('grace')?.doc);
      const { content } = createRoomScope(shared);
      const start = shown(writer).state;
      const hello = start.doc.resolve(positionOf(start.doc, 'Hello'));
      const duplicate = start.schema.node(
        'paragraph',
        { dataId: 'a0000001' },
        start.schema.text('Again'),
      );
      const changed = start.tr.insert(hello.after(), duplicate).doc;
      content.applyDelta(diffNodes(start.doc, changed));

      await vi.waitFor(() => expect(textOf(view.state)).toBe('HelloAgain'));
      await reader.flush();
      const actual = expectPresent(readContent(documentSchema, content));
      const ids: string[] = [];
      actual.descendants((node) => {
        if (node.type.name === 'paragraph') ids.push(String(node.attrs.dataId));
      });
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(mayEdit ? 2 : 1);
    },
  );

  it('DOCE-SESSION-3.2 keeps two readers of a room on the same document', async () => {
    roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const view = mount(ada);
    mount(grace);
    view.dispatch(view.state.tr.insertText('Well, ', 1));
    await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Well, Hello'));
  });

  it('DOCE-SESSION-3.2 writes a change made with no editor bound to the room', async () => {
    roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const graceView = mount(grace);
    ada.update((state) => state.apply(state.tr.insertText('Well, ', 1)));
    expect(ada.hasUnsavedChanges()).toBe(true);
    await vi.waitFor(() => expect(textOf(graceView.state)).toBe('Well, Hello'));
    // The editor that binds later takes the room's content, which holds the change.
    const adaView = mount(ada);
    await ada.flush();
    expect(textOf(adaView.state)).toBe('Well, Hello');
  });

  it('DOCE-SESSION-3.2 DOCE-COLLAB-6.10 preserves the next paragraph when editing an unmarked first paragraph', async () => {
    const single = DOCUMENT.sections[0]?.content[0];
    if (!single) throw new Error('Missing first paragraph.');
    const second = {
      type: 'paragraph',
      attrs: { id: 'a0000002' },
      content: [{ type: 'text', text: 'Second' }],
    };
    const room = roomsFor({ ...DOCUMENT, sections: [{ content: [single, second] }] });
    const session = openAs('ada');
    expect(await session.ready).toBe(true);
    const shared = expectPresent(room.providerOf('ada')?.doc);
    const { content } = createRoomScope(shared);
    below(below(below(content, 0), 0), 1).delete(0, 1);
    session.update((state) => {
      const end = positionOf(state.doc, 'Hello') + 'Hello'.length;
      return state.apply(state.tr.insertText('!', end));
    });

    const paragraphs: string[] = [];
    expectPresent(readContent(documentSchema, content)).descendants((node) => {
      if (node.type.name === 'paragraph') paragraphs.push(node.textContent);
    });
    expect(paragraphs).toEqual(['Hello!', 'Second']);
  });

  it('DOCE-SESSION-3.2 publishes the first edit before an editor is mounted in an empty room', async () => {
    const room = roomsFor(DOCUMENT, { documents: [] });
    const ada = openAs('ada');
    const grace = openAs('grace');
    expect(await ada.ready).toBe(true);
    expect(await grace.ready).toBe(true);
    const shared = room.providerOf('ada')?.doc;
    if (!shared) throw new Error('The room is not connected.');
    expect(readContent(documentSchema, shared.get('content'))).toBeNull();
    const reader = mount(grace);

    ada.update((state) => state.apply(state.tr.insertText('First edit')));
    expect(readContent(documentSchema, shared.get('content'))?.textContent).toBe('First edit');
    expect(await ada.flush()).toBe(true);
    await vi.waitFor(() => expect(textOf(reader.state)).toBe('First edit'));
    ada.close();
    const reopened = openAs('ada');
    expect(await reopened.ready).toBe(true);
    expect(textOf(shown(reopened).state)).toBe('First edit');
  });

  it('DOCE-SESSION-1.4 keeps a capability update received while the room’s template loads', async () => {
    const pin = { id: 'memo', revision: 'rev-1' };
    const room = roomsFor({ ...DOCUMENT, template: pin });
    const host = createMemoryHost({ templates: [{ formatVersion: 1, id: pin.id }] });
    const templates = host.templates;
    if (!templates) throw new Error('The host has no templates.');
    const load = templates.load.bind(templates);
    const held: (() => void)[] = [];
    templates.load = async (...args) => {
      if (args[0] === pin.id)
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return load(...args);
    };
    const session = createRoomSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
    });
    sessions.push(session);
    await vi.waitFor(() => expect(held).toHaveLength(1));
    host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    held.shift()?.();

    expect(await session.ready).toBe(true);
    expect(shown(session).pin).toEqual(pin);
    expect(shown(session).editingMode).toBe('read');
    expect(shown(session).capabilities).toEqual(READ_ONLY_CAPABILITIES);
  });

  it('DOCE-SESSION-3.2 makes a change with no editor bound on what the room holds by then', async () => {
    const room = roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const graceView = mount(grace);
    const arrived = new Promise((resolve) => {
      room.providerOf('ada')?.doc.once('update', resolve);
    });
    graceView.dispatch(graceView.state.tr.insertText('!', graceView.state.doc.content.size - 3));
    await arrived;
    // A whole state made from what the session shows, which the room has moved on from, is not
    // written, or it would take back what the others changed since.
    const stale = shown(ada).state;
    ada.update(stale.apply(stale.tr.insertText('Oh, ', 1)));
    expect(ada.hasUnsavedChanges()).toBe(false);
    expect(textOf(shown(ada).state)).toBe('Hello!');
    ada.update((state) => state.apply(state.tr.insertText('Well, ', 1)));
    expect(textOf(shown(ada).state)).toBe('Well, Hello!');
    await vi.waitFor(() => expect(textOf(graceView.state)).toBe('Well, Hello!'));
  });

  it.each(['during update', 'during send'] as const)(
    'DOCE-SESSION-3.2 keeps a same-room peer edit received %s without a bound editor',
    async (arrival) => {
      const room = roomsFor();
      const session = openAs('ada');
      expect(await session.ready).toBe(true);
      const shared = room.providerOf('ada')?.doc;
      if (!shared) throw new Error('The room is not connected.');
      const appendPeerText = () => {
        const doc = readContent(documentSchema, shared.get('content'));
        if (!doc) throw new Error('The room has no content.');
        const from = EditorState.create({ doc });
        const end = positionOf(doc, 'Hello') + 'Hello'.length;
        sendRoomDocument(shared, { from, to: from.apply(from.tr.insertText(' peer', end)) });
      };
      if (arrival === 'during send') shared.once('update', appendPeerText);
      session.update((state) => {
        if (arrival === 'during update') appendPeerText();
        const start = positionOf(state.doc, 'Hello');
        return state.apply(state.tr.insertText('Local ', start));
      });
      expect(textOf(shown(session).state)).toBe('Local Hello peer');
      expect(readContent(documentSchema, shared.get('content'))?.textContent).toBe(
        'Local Hello peer',
      );
    },
  );

  it('DOCE-COLLAB-6.3 undoes only the reader’s own change in a room', async () => {
    roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const adaView = mount(ada);
    const graceView = mount(grace);
    adaView.dispatch(adaView.state.tr.insertText('Well, ', 1));
    await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Well, Hello'));
    graceView.dispatch(graceView.state.tr.insertText('!', graceView.state.doc.content.size - 3));
    await vi.waitFor(() => expect(textOf(shown(ada).state)).toBe('Well, Hello!'));
    expect(undoCommand(adaView.state, adaView.dispatch, adaView)).toBe(true);
    await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Hello!'));
    expect(textOf(adaView.state)).toBe('Hello!');
  });

  it('DOCE-SESSION-3.3 follows the room’s status and waits for it to store changes', async () => {
    const room = roomsFor();
    const session = openAs('ada');
    await session.ready;
    const view = mount(session);
    view.dispatch(view.state.tr.insertText('Oh ', 1));
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(session.status.get()).toMatchObject({ save: 'saving', dirty: true });
    expect(await session.flush()).toBe(true);
    await vi.waitFor(() => expect(session.status.get()).toMatchObject({ save: 'saved' }));
    expect(session.hasUnsavedChanges()).toBe(false);
    room.providers.at(-1)?.disconnect();
    await vi.waitFor(() => expect(session.status.get().save).toBe('offline'));
  });

  it('DOCE-SESSION-3.4 narrows what the reader may do by the connection’s gate', async () => {
    roomsFor(DOCUMENT, { readers: ['grace'] });
    const session = openAs('grace');
    await session.ready;
    await vi.waitFor(() => expect(session.connection.get()?.phase).toBe('read-only'));
    expect(shown(session).capabilities).toMatchObject({
      edit: false,
      suggest: false,
      comment: true,
    });
    expect(shown(session).editingMode).toBe('comment');
  });

  it('DOCE-SESSION-3.4 DOCE-COLLAB-4.7 locks the document once the room holds what its schema cannot read', async () => {
    const room = roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const view = mount(ada);
    writeUnknownBlock(room, 'grace');
    await vi.waitFor(() => expect(ada.status.get().error?.kind).toBe('unavailable'));
    expect(ada.status.get()).toMatchObject({ load: 'ready', save: 'error' });
    expect(ada.status.get().error?.message).toContain('hologram');
    expect(ada.connection.get()?.gate).toEqual({ editable: false, locked: true });
    expect(shown(ada).capabilities).toMatchObject({ edit: false, suggest: false, comment: false });
    expect(shown(ada).editingMode).toBe('read');
    // The error stands while the connection's state goes on changing.
    room.providerOf('ada')?.disconnect();
    await vi.waitFor(() => expect(ada.connection.get()?.phase).toBe('offline'));
    expect(ada.status.get().error?.kind).toBe('unavailable');
    expect(ada.connection.get()?.gate).toEqual({ editable: false, locked: true });
    expect(textOf(view.state)).toBe('Hello');
  });

  it('DOCE-SESSION-3.8 tells the connection’s phase and gate', async () => {
    const room = roomsFor();
    const session = openAs('ada');
    expect(session.connection.get()).toEqual({
      phase: 'connecting',
      gate: { editable: false, locked: false },
    });
    await session.ready;
    await vi.waitFor(() => expect(session.connection.get()?.phase).toBe('synced'));
    expect(shown(session).editingMode).toBe('edit');
    room.providerOf('ada')?.disconnect();
    await vi.waitFor(() => expect(session.connection.get()?.phase).toBe('offline'));
    // A document that synced stays editable offline; its changes wait for the room.
    expect(session.connection.get()?.gate).toEqual({ editable: true, locked: false });
    expect(shown(session).editingMode).toBe('edit');
    const store = createDocumentSession({
      host: createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] }),
      documentId: 'doc',
      mode: 'store',
    });
    sessions.push(store);
    await store.ready;
    expect(store.connection.get()).toBeNull();
  });

  it('DOCE-SESSION-3.9 shows the other people in the room', async () => {
    roomsFor();
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const adaView = mount(ada);
    const graceView = mount(grace);
    adaView.dispatch(adaView.state.tr.setSelection(TextSelection.create(adaView.state.doc, 3)));
    await vi.waitFor(() =>
      expect(listPeers(graceView.state).map((peer) => peer.id)).toContain('ada'),
    );
    expect(listPeers(graceView.state).find((peer) => peer.id === 'ada')?.head).toBe(3);
  });

  it('DOCE-SESSION-3.5 pins another template for every reader of the room', async () => {
    roomsFor();
    const templates = [
      { formatVersion: 1 as const, id: 'memo', page: { size: 'US Letter' as const } },
    ];
    const ada = openAs('ada', { templates });
    const grace = openAs('grace', { templates });
    await Promise.all([ada.ready, grace.ready]);
    const pin = { id: 'memo', revision: null };
    const changed = ada.setTemplate(pin);
    pin.id = 'changed after requesting';
    expect(await changed).toEqual({
      ok: true,
      value: null,
    });
    expect(shown(ada).pin?.id).toBe('memo');
    expect(shown(ada).template.page?.size).toBe('US Letter');
    await vi.waitFor(() => expect(shown(grace).pin?.id).toBe('memo'));
    await vi.waitFor(() => expect(shown(grace).template.page?.size).toBe('US Letter'));
  });

  it('DOCE-SESSION-1.5 DOCE-SESSION-3.5 declines a pending template switch when edit permission is revoked', async () => {
    const room = roomsFor();
    const templates = [{ formatVersion: 1 as const, id: 'memo' }];
    const host = createMemoryHost({ templates });
    const load = host.templates.load.bind(host.templates);
    const asked = deferred<void>();
    const finish = deferred<void>();
    host.templates.load = async (...args) => {
      if (args[0] === 'memo') {
        asked.resolve(undefined);
        await finish.promise;
      }
      return load(...args);
    };
    const session = createRoomSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
    });
    sessions.push(session);
    const peer = openAs('grace', { templates });
    await Promise.all([session.ready, peer.ready]);
    const shared = room.providerOf('ada')?.doc;
    if (!shared) throw new Error('Ada has no room.');
    const meta = createRoomScope(shared).meta;
    const original = meta.getAttr('template');
    const pin = { id: 'memo', revision: 'rev-1' };
    const change = session.setTemplate(pin);
    await asked.promise;
    host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    expect(shown(session).editingMode).toBe('read');
    finish.resolve(undefined);

    expect(await change).toMatchObject({ ok: false, error: { kind: 'denied' } });
    expect(meta.getAttr('template')).toEqual(original);
    expect(shown(session).pin).toBeNull();
    expect(await peer.setTemplate(pin)).toEqual({ ok: true, value: null });
    await vi.waitFor(() => expect(shown(session).pin).toEqual(pin));
    expect(shown(session).editingMode).toBe('read');
  });

  it('DOCE-SESSION-3.5 stores the pin and the content moved to the template in one change', async () => {
    roomsFor({
      formatVersion: 1,
      sections: [
        {
          name: 'cover',
          content: [
            {
              type: 'paragraph',
              attrs: { id: 'c0000001' },
              content: [{ type: 'text', text: 'Old cover' }],
            },
          ],
        },
        expectPresent(DOCUMENT.sections[0]),
      ],
    });
    const templates = [
      {
        formatVersion: 1 as const,
        id: 'memo',
        sections: [
          {
            name: 'cover',
            required: true,
            editable: false,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New cover' }] }],
          },
        ],
      },
    ];
    const ada = openAs('ada', { templates });
    const grace = openAs('grace', { templates });
    await Promise.all([ada.ready, grace.ready]);
    mount(ada);
    const graceDoc = rooms?.providerOf('grace')?.doc;
    if (!graceDoc) throw new Error('Grace has no room.');
    const scope = createRoomScope(graceDoc);
    // Each time Grace's copy of the room changes, whether it pins the template and holds its cover.
    const seen: [unknown, boolean][] = [];
    graceDoc.on('afterTransaction', () => {
      const text = readContent(documentSchema, scope.content)?.textContent ?? '';
      const pin: unknown = scope.meta.getAttr('template');
      seen.push([isFields(pin) ? pin.id : undefined, text.includes('New cover')]);
    });
    expect(await ada.setTemplate({ id: 'memo', revision: null })).toEqual({
      ok: true,
      value: null,
    });
    await vi.waitFor(() => expect(seen.at(-1)).toEqual(['memo', true]));
    expect(seen.filter(([pin, moved]) => (pin === 'memo') !== moved)).toEqual([]);
    expect(textOf(shown(ada).state)).toContain('New cover');
  });

  it('DOCE-SESSION-3.5 shows moved content together with the pin before an editor is mounted', async () => {
    roomsFor();
    const templates = [
      {
        formatVersion: 1 as const,
        id: 'memo',
        sections: [
          {
            name: 'cover',
            required: true,
            editable: false,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New cover' }] }],
          },
        ],
      },
    ];
    const session = openAs('ada', { templates });
    expect(await session.ready).toBe(true);
    session.update((state) => {
      const caret = positionOf(state.doc, 'Hello') + 2;
      return state.apply(state.tr.setSelection(TextSelection.create(state.doc, caret)));
    });
    const pin = { id: 'memo', revision: 'rev-1' };
    const seen: [string | null, boolean][] = [];
    const stop = session.document.subscribe((document) => {
      if (document)
        seen.push([document.pin?.id ?? null, textOf(document.state).includes('New cover')]);
    });
    try {
      expect(await session.setTemplate(pin)).toEqual({ ok: true, value: null });
      expect(shown(session).pin).toEqual(pin);
      expect(textOf(shown(session).state)).toContain('New cover');
      expect(textOf(shown(session).state)).toContain('Hello');
      const { doc, selection } = shown(session).state;
      expect(selection.head).toBe(positionOf(doc, 'Hello') + 2);
      expect(seen.filter(([id, moved]) => (id === pin.id) !== moved)).toEqual([]);
    } finally {
      stop();
    }
  });

  it('DOCE-SESSION-3.5 keeps every body selected when a template adds a section before mount', async () => {
    roomsFor();
    const session = openAs('ada', {
      templates: [
        {
          id: 'memo',
          formatVersion: 1,
          sections: [
            {
              name: 'cover',
              required: true,
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'New cover' }] }],
            },
          ],
        },
      ],
    });
    expect(await session.ready).toBe(true);
    const before = shown(session).state;
    expect(selectBody(before, (tr) => session.update(before.apply(tr)))).toBe(true);
    expect(await session.setTemplate({ id: 'memo', revision: 'rev-1' })).toEqual({
      ok: true,
      value: null,
    });
    const { doc, selection } = shown(session).state;
    expect(selection.ranges.map(({ $from, $to }) => doc.textBetween($from.pos, $to.pos))).toEqual([
      'Hello',
      'New cover',
    ]);
  });

  it('DOCE-SESSION-3.7 connects through a room provider', async () => {
    const room = roomsFor();
    const connected = await room.adapter('ada').connect('doc');
    if (!connected.ok) throw new Error('The rooms did not connect.');
    const connection = connected.value;
    await roomSynced(connection);
    expect(connection.getState()).toMatchObject({ status: 'connected', access: 'read-write' });
    expect(connection.getUnconfirmedUpdates()).toEqual([]);
    connection.destroy();
    expect(room.sockets.at(-1)?.closedByClient).toBe(true);
  });

  it('DOCE-SESSION-3.3 releases the room receipt listener when the transport throws', async () => {
    const room = roomsFor();
    const session = openAs('ada');
    await session.ready;
    const provider = room.providerOf('ada');
    if (!provider) throw new Error('Missing provider.');
    const stop = vi.fn();
    vi.spyOn(provider, 'subscribe').mockReturnValueOnce(stop);
    vi.spyOn(provider, 'whenStored').mockImplementationOnce(() => {
      throw new Error('offline');
    });
    await expect(session.flush()).resolves.toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(session.flush()).resolves.toBe(true);
  });

  it('DOCE-SESSION-3.3 handles an immediate disconnect while subscribing to a receipt', async () => {
    const room = roomsFor();
    const session = openAs('ada');
    await session.ready;
    const provider = room.providerOf('ada');
    if (!provider) throw new Error('Missing provider.');
    const stop = vi.fn();
    vi.spyOn(provider, 'subscribe').mockImplementationOnce((listener) => {
      listener({ ...provider.getState(), status: 'disconnected', hasUnconfirmedChanges: true });
      return stop;
    });
    await expect(session.flush()).resolves.toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it.each(['during opening', 'after opening'] as const)(
    'DOCE-SESSION-3.4 preserves the newest gate when a status subscriber reports a new connection state %s',
    async (when) => {
      const room = roomsFor();
      const real = room.adapter('ada');
      const listeners = new Set<(state: RoomState) => void>();
      let override: RoomState | null = null;
      const adapter: typeof real = {
        connect: async (...args) => {
          const connected = await real.connect(...args);
          if (!connected.ok) return connected;
          const connection = connected.value;
          const subscribe: typeof connection.subscribe = (listener) => {
            const stop = connection.subscribe(listener);
            listeners.add(listener);
            return () => {
              stop();
              listeners.delete(listener);
            };
          };
          const getState = () => override ?? connection.getState();
          return { ok: true, value: { ...connection, subscribe, getState } };
        },
      };
      const session = createRoomSession({
        host: { ...createMemoryHost(), collaboration: adapter },
        documentId: 'doc',
      });
      sessions.push(session);
      const getState = () => expectPresent(room.providerOf('ada')).getState();
      const notify = (state: RoomState) => {
        override = state;
        for (const listener of listeners) listener(state);
      };
      let syncing = false;
      const stop = session.status.subscribe((status) => {
        if (when === 'during opening' && status.load === 'syncing') {
          if (!syncing) {
            syncing = true;
            return;
          }
          stop();
          notify({ ...getState(), access: 'read-only' });
        } else if (status.save === 'saving') {
          stop();
          notify({ ...getState(), access: 'read-only' });
        }
      });
      expect(await session.ready).toBe(true);
      if (when === 'after opening') {
        notify({ ...getState(), hasUnconfirmedChanges: true, status: 'connecting' });
      }
      stop();

      expect(session.connection.get()).toMatchObject({ phase: 'read-only' });
      expect(shown(session).editingMode).toBe('comment');
    },
  );

  it('DOCE-SESSION-3.6 DOCE-SESSION-6.10 keeps a local composition in the draft when the session closes', async () => {
    const room = roomsFor();
    const host = createMemoryHost();
    const openReader = (offline?: boolean) => {
      const reader = createRoomSession({
        host: { ...host, collaboration: room.adapter('ada', { offline }) },
        documentId: 'doc',
      });
      sessions.push(reader);
      return reader;
    };
    const reader = openReader();
    const writer = openAs('grace');
    await Promise.all([reader.ready, writer.ready]);
    const view = mount(reader);
    view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    writer.update((state) => state.apply(state.tr.insertText('Remote ', 1)));
    const shared = expectPresent(room.providerOf('ada')?.doc);
    const { content } = createRoomScope(shared);
    await vi.waitFor(() =>
      expect(readContent(documentSchema, content)?.textContent).toBe('Remote Hello'),
    );
    expect(textOf(view.state)).toBe('Hello');
    const end = positionOf(view.state.doc, 'Hello') + 'Hello'.length;
    view.dispatch(view.state.tr.insertText(' local', end));
    view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    reader.close();

    const reopened = openReader(true);
    expect(await reopened.ready).toBe(true);
    expect(textOf(shown(reopened).state)).toBe('Remote Hello local');
  });

  it('DOCE-SESSION-3.10 retains unconfirmed edits when history opens offline without a draft adapter', async () => {
    const room = roomsFor();
    const { drafts: _, ...host } = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
    });
    const session = createRoomSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
    });
    sessions.push(session);
    await session.ready;
    const view = mount(session);
    const provider = room.providerOf('ada');
    if (!provider) throw new Error('Missing provider.');
    provider.disconnect();
    view.dispatch(view.state.tr.insertText('Pending ', 1));
    expect(await session.flush()).toBe(false);
    const history = createDocumentVersions({ host, session });
    await history.refreshVersions();
    const opened = await history.viewVersion('rev-1', { returnTo: 'edit' });
    history.returnFromView();
    await session.resume();
    expect(textOf(shown(session).state)).toBe('Pending Hello');
    expect(opened).toMatchObject({ ok: false, error: { kind: 'unavailable' } });
    expect(room.providerOf('ada')).toBe(provider);
    provider.connect();
    await vi.waitFor(async () => expect(await session.flush()).toBe(true));
    expect((await history.viewVersion('rev-1', { returnTo: 'edit' })).ok).toBe(true);
    history.close();
  });

  it('DOCE-SESSION-3.10 retries a room open after the draft read rejects', async () => {
    const host = createMemoryHost();
    if (!host.drafts) throw new Error('Missing drafts.');
    const adapter = roomsFor().adapter('ada');
    const session = createRoomSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    await session.suspend();
    vi.spyOn(host.drafts, 'get').mockRejectedValueOnce(new Error('draft service unavailable'));
    await expect(session.resume()).resolves.toBe(false);
    expect(session.status.get()).toMatchObject({
      load: 'failed',
      error: { kind: 'unavailable', message: 'draft service unavailable' },
    });
    expect(await session.resume()).toBe(true);
    await session.suspend();
    expect(session.connection.get()?.phase).toBe('connecting');
  });

  it.each(['throws', 'fails'] as const)(
    'DOCE-SESSION-3.10 keeps the document locked when a rejoin %s',
    async (outcome) => {
      const real = roomsFor().adapter('ada');
      const host = createMemoryHost();
      let failNext = false;
      const adapter: typeof real = {
        connect: async (...args) => {
          if (failNext && outcome === 'fails') {
            failNext = false;
            return { ok: false, error: { kind: 'unavailable' } };
          }
          const connected = await real.connect(...args);
          if (!connected.ok || !failNext) return connected;
          failNext = false;
          return { ok: true, value: { ...connected.value, onReload: failToFollow } };
        },
      };
      const session = createRoomSession({
        host: { ...host, collaboration: adapter },
        documentId: 'doc',
      });
      sessions.push(session);
      expect(await session.ready).toBe(true);
      expect(session.document.get()?.capabilities.edit).toBe(true);
      await session.suspend();
      failNext = true;
      await expect(session.resume()).resolves.toBe(false);
      expect(session.status.get()).toMatchObject({ load: 'failed' });
      expect(session.document.get()).toMatchObject({
        editingMode: 'read',
        capabilities: { edit: false, comment: false },
      });
      host.memory.setCapabilities(FULL_CAPABILITIES);
      expect(session.connection.get()?.gate).toEqual({ editable: false, locked: true });
      expect(session.document.get()).toMatchObject({
        editingMode: 'read',
        capabilities: { edit: false, comment: false },
      });
      expect(await session.resume()).toBe(true);
      expect(session.document.get()?.capabilities).toMatchObject({ edit: true, comment: true });
    },
  );

  it('DOCE-SESSION-3.10 retries a rejoin after the adapter rejects the connection', async () => {
    const adapter = roomsFor().adapter('ada');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    await session.suspend();
    vi.spyOn(adapter, 'connect').mockRejectedValueOnce(new Error('offline'));
    await expect(session.resume()).resolves.toBe(false);
    expect(session.status.get()).toMatchObject({
      load: 'failed',
      error: { kind: 'unavailable', message: 'offline' },
    });
    expect(await session.resume()).toBe(true);
  });

  it('DOCE-SESSION-3.10 shares a pending room rejoin and retries a failed one', async () => {
    const adapter = roomsFor().adapter('ada');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    await session.suspend();
    const held = deferred<Awaited<ReturnType<typeof adapter.connect>>>();
    const connect = vi.spyOn(adapter, 'connect').mockReturnValueOnce(held.promise);
    const first = session.resume();
    const second = session.resume();
    held.resolve({ ok: false, error: { kind: 'unavailable' } });
    expect(await Promise.all([first, second])).toEqual([false, false]);
    expect(await session.resume()).toBe(true);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(session.connection.get()?.phase).toBe('synced');
  });

  it('DOCE-SESSION-3.10 stays out of the room when suspended during a pending rejoin', async () => {
    const room = roomsFor();
    const adapter = room.adapter('ada');
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    await session.suspend();
    const held = deferred<void>();
    const connect = adapter.connect.bind(adapter);
    vi.spyOn(adapter, 'connect').mockImplementationOnce(async (...args) => {
      await held.promise;
      return connect(...args);
    });
    const joining = session.resume();
    const leaving = session.suspend();
    held.resolve();
    await Promise.all([joining, leaving]);
    expect(session.connection.get()?.phase).toBe('connecting');
    expect(await session.resume()).toBe(true);
    expect(room.providers).toHaveLength(3);
  });

  it('DOCE-SESSION-3.10 stays out of the room when suspended during the initial open', async () => {
    const room = roomsFor();
    const adapter = room.adapter('ada');
    const held = deferred<void>();
    const connect = adapter.connect.bind(adapter);
    vi.spyOn(adapter, 'connect').mockImplementationOnce(async (...args) => {
      await held.promise;
      return connect(...args);
    });
    const session = createRoomSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(session);
    const leaving = session.suspend();
    held.resolve();
    expect(await session.ready).toBe(true);
    await leaving;
    expect(room.providerOf('ada')?.getState().status).toBe('disconnected');
    expect(session.connection.get()?.phase).toBe('connecting');
    expect(await session.resume()).toBe(true);
    expect(room.providers).toHaveLength(2);
  });

  it('DOCE-SESSION-3.10 DOCE-VERSIONS-5.1 leaves the room while a version shows and joins it again on return', async () => {
    const room = roomsFor();
    const stored = { documents: [{ id: 'doc', content: DOCUMENT }] };
    const ada = openAs('ada', stored);
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const adaView = mount(ada);
    const graceView = mount(grace);
    adaView.dispatch(adaView.state.tr.setSelection(TextSelection.create(adaView.state.doc, 3)));
    await vi.waitFor(() =>
      expect(listPeers(graceView.state).map((peer) => peer.id)).toContain('ada'),
    );
    // A change not yet confirmed is kept before the room is left.
    adaView.dispatch(adaView.state.tr.insertText('Well, ', 1));
    const versions = createDocumentVersions<string>({
      host: createMemoryHost({ person: { id: 'ada', name: 'ada' }, ...stored }),
      session: ada,
    });
    await versions.refreshVersions();

    expect((await versions.viewVersion('rev-1', { returnTo: 'back' })).ok).toBe(true);
    const left = room.providerOf('ada');
    expect(left?.getState().status).toBe('disconnected');
    await vi.waitFor(() => expect(textOf(graceView.state)).toBe('Well, Hello'));
    await vi.waitFor(() =>
      expect(listPeers(graceView.state).map((peer) => peer.id)).not.toContain('ada'),
    );
    // While the version shows, nothing reaches the reader's document from the room.
    graceView.dispatch(graceView.state.tr.insertText('!', graceView.state.doc.content.size - 1));
    await vi.waitFor(() => expect(textOf(graceView.state)).toBe('Well, Hello!'));
    expect(textOf(shown(ada).state)).toBe('Well, Hello');
    expect(ada.hasUnsavedChanges()).toBe(false);

    expect(versions.returnFromView()).toBe('back');
    await vi.waitFor(() => expect(textOf(shown(ada).state)).toBe('Well, Hello!'));
    expect(room.providerOf('ada')).not.toBe(left);
    expect(ada.status.get().load).toBe('ready');
    const rejoined = mount(ada);
    rejoined.dispatch(rejoined.state.tr.setSelection(TextSelection.create(rejoined.state.doc, 4)));
    await vi.waitFor(() =>
      expect(listPeers(graceView.state).find((peer) => peer.id === 'ada')?.head).toBe(4),
    );
    versions.close();
  });

  it('DOCE-SESSION-3.6 ends its connection when it closes', async () => {
    const room = roomsFor();
    const session = openAs('ada');
    await session.ready;
    session.close();
    await vi.waitFor(() => expect(room.sockets.at(-1)?.closedByClient).toBe(true));
    const early = openAs('grace');
    early.close();
    expect(await early.ready).toBe(false);
    expect(room.providers.at(-1)?.getState().status).toBe('disconnected');
  });
});

it.each(['retry', 'repin'] as const)(
  'DOCE-SESSION-3.5 keeps the previous body while the peer template is unavailable, then handles a %s',
  async (action) => {
    const room = roomsFor();
    const templates = ['memo', 'letter'].map((id) => ({
      id,
      formatVersion: 1 as const,
      page: { size: 'US Letter' as const },
      sections: [
        {
          name: 'cover',
          required: true,
          editable: false,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: id + ' cover' }] }],
        },
      ],
    }));
    const host = createMemoryHost({ templates });
    const ada = openAs('ada', { templates });
    const grace = createRoomSession({
      host: { ...host, collaboration: room.adapter('grace') },
      documentId: 'doc',
    });
    sessions.push(grace);
    await Promise.all([ada.ready, grace.ready]);
    const view = mount(grace);
    const received: string[] = [];
    const stop = grace.document.subscribe((next) => {
      if (!next) return;
      if (next.state !== view.state) view.updateState(next.state);
      received.push([next.pin?.id ?? 'base', textOf(next.state)].join('/'));
    });
    const request = deferred<void>();
    const missing = deferred<Awaited<ReturnType<typeof host.templates.load>>>();
    const load = host.templates.load.bind(host.templates);
    host.templates.load = (...args) => {
      if (args[0] !== 'memo') return load(...args);
      request.resolve();
      return missing.promise;
    };
    try {
      expect((await ada.setTemplate({ id: 'memo', revision: 'rev-1' })).ok).toBe(true);
      await request.promise;
      expect(shown(grace)).toMatchObject({ editingMode: 'read', pin: null });
      expect(textOf(view.state)).toBe('Hello');
      view.dispatch(view.state.tr.insertText('Blocked ', 1));
      expect(textOf(view.state)).toBe('Hello');
      host.templates.load = load;
      if (action === 'repin') {
        expect((await ada.setTemplate({ id: 'letter', revision: null })).ok).toBe(true);
        await vi.waitFor(() => expect(shown(grace).pin?.id).toBe('letter'));
      }
      missing.resolve({
        ok: false,
        error: { kind: 'unavailable', message: 'Template unavailable' },
      });
      if (action === 'retry') {
        await vi.waitFor(() =>
          expect(grace.status.get()).toMatchObject({
            save: 'error',
            error: { message: 'Template unavailable' },
          }),
        );
        expect(shown(grace)).toMatchObject({ editingMode: 'read', pin: null });
        expect(await grace.save()).toBe(true);
      }
      expect(grace.status.get().error).toBeNull();
      expect(shown(grace).pin).toEqual(shown(ada).pin);
      expect(shown(grace).template.page?.size).toBe('US Letter');
      expect(shown(grace).editingMode).toBe('edit');
      expect(view.state.doc.toJSON()).toEqual(shown(ada).state.doc.toJSON());
      expect(received.filter((line) => line.startsWith('base/') && line !== 'base/Hello')).toEqual(
        [],
      );
    } finally {
      stop();
    }
  },
);

it('DOCE-SESSION-3.4 DOCE-COLLAB-5.2 keeps a cached reader in comment mode while offline until a new grant', async () => {
  const readers = ['grace'];
  const room = roomsFor(DOCUMENT, { readers });
  const host = createMemoryHost();
  const session = createRoomSession({
    host: { ...host, collaboration: room.adapter('grace') },
    documentId: 'doc',
  });
  sessions.push(session);
  expect(await session.ready).toBe(true);
  const first = expectPresent(room.providerOf('grace'));
  first.disconnect();
  expect(shown(session).editingMode).toBe('comment');
  session.update((state) => state.apply(state.tr.insertText('Blocked ', 1)));
  expect(textOf(shown(session).state)).toBe('Hello');
  expect(first.getUnconfirmedUpdates()).toEqual([]);
  session.close();
  const again = createRoomSession({
    host: { ...host, collaboration: room.adapter('grace', { offline: true }) },
    documentId: 'doc',
  });
  sessions.push(again);
  expect(await again.ready).toBe(true);
  expect(shown(again).editingMode).toBe('comment');
  readers.pop();
  const next = expectPresent(room.providerOf('grace'));
  next.connect();
  expect(shown(again).editingMode).toBe('comment');
  await vi.waitFor(() => expect(shown(again).editingMode).toBe('edit'));
  expect(again.hasUnsavedChanges()).toBe(false);
});

it.each([true, false])(
  'DOCE-SESSION-3.10 pauses edits before the last receipt without drafts (cancel %s)',
  async (cancel) => {
    const room = roomsFor();
    const host = { ...createMemoryHost(), drafts: undefined, collaboration: room.adapter('ada') };
    const session = createRoomSession({ host, documentId: 'doc' });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const provider = expectPresent(room.providerOf('ada'));
    const release = deferred<void>();
    const original = provider.whenStored.bind(provider);
    provider.whenStored = async () => {
      const result = await original();
      await release.promise;
      return result;
    };
    // Controlled rendering need not follow an update until after suspension.
    mount(session);
    const commit = session.holdPendingEdits(() => {
      session.update((state) => state.apply(state.tr.insertText('Held ', 1)));
      commit();
    });
    const leaving = session.suspend();
    expect(shown(session).editingMode).toBe('read');
    session.update((state) => state.apply(state.tr.insertText('Late ', 1)));
    expect(textOf(shown(session).state)).toBe('Held Hello');
    if (cancel) {
      expect(await session.resume()).toBe(true);
      expect(shown(session).editingMode).toBe('edit');
      session.update((state) => state.apply(state.tr.insertText('Later ', 1)));
    }
    release.resolve();
    await leaving;
    expect(await session.resume()).toBe(true);
    expect(textOf(shown(session).state)).toBe(cancel ? 'Later Held Hello' : 'Held Hello');
    expect(room.providers).toHaveLength(cancel ? 1 : 2);
  },
);

it('DOCE-SESSION-3.10 cancels suspension after a late provider write misses the receipt', async () => {
  const room = roomsFor();
  const host = { ...createMemoryHost(), drafts: undefined, collaboration: room.adapter('ada') };
  const session = createRoomSession({ host, documentId: 'doc' });
  sessions.push(session);
  expect(await session.ready).toBe(true);
  const provider = expectPresent(room.providerOf('ada'));
  const view = mount(session);
  const receipt = deferred<void>();
  const release = deferred<void>();
  const original = provider.whenStored.bind(provider);
  provider.whenStored = async () => {
    const result = await original();
    receipt.resolve();
    await release.promise;
    return result;
  };
  const leaving = session.suspend();
  await receipt.promise;
  const socket = expectPresent(room.sockets[0]);
  const queued: Parameters<typeof socket.send>[] = [];
  const send = vi.spyOn(socket, 'send').mockImplementation((...args) => {
    queued.push(args);
  });
  const from = EditorState.create({ doc: view.state.doc });
  const to = from.apply(from.tr.insertText('Late ', positionOf(from.doc, 'Hello')));
  sendRoomDocument(provider.doc, { from, to });
  provider.whenStored = original;
  release.resolve();
  await expect(leaving).rejects.toThrow(/pending/i);
  expect(session.hasUnsavedChanges()).toBe(true);
  expect(shown(session).editingMode).toBe('edit');
  expect(textOf(view.state)).toBe('Late Hello');
  send.mockRestore();
  for (const args of queued) socket.send(...args);
  expect(await session.flush()).toBe(true);
  await session.suspend();
  expect(await session.resume()).toBe(true);
  expect(textOf(shown(session).state)).toBe('Late Hello');
});

it('DOCE-SESSION-3.5 ignores a failed retry after a successful newer template lookup', async () => {
  const room = roomsFor();
  const host = createMemoryHost({ templates: [{ id: 'memo', formatVersion: 1 }] });
  const grace = createRoomSession({
    host: { ...host, collaboration: room.adapter('grace') },
    documentId: 'doc',
  });
  const ada = openAs('ada', { templates: [{ id: 'memo', formatVersion: 1 }] });
  sessions.push(grace);
  await Promise.all([ada.ready, grace.ready]);
  host.memory.failNext('templates.load', { kind: 'unavailable' });
  expect((await ada.setTemplate({ id: 'memo', revision: 'rev-1' })).ok).toBe(true);
  await vi.waitFor(() => expect(grace.status.get().save).toBe('error'));
  const first = deferred<Awaited<ReturnType<typeof host.templates.load>>>();
  vi.spyOn(host.templates, 'load').mockReturnValueOnce(first.promise);
  const pending = grace.save();
  expect(await grace.save()).toBe(true);
  first.resolve({ ok: false, error: { kind: 'unavailable' } });
  expect(await pending).toBe(false);
  expect(grace.status.get().error).toBeNull();
  expect(shown(grace)).toMatchObject({ editingMode: 'edit', pin: { id: 'memo' } });
});

it.each(['suspend', 'grant', 'role'] as const)(
  'DOCE-SESSION-3.4 DOCE-SESSION-3.10 denies room undo during a %s change',
  async (action) => {
    const readers: string[] = [];
    const room = roomsFor(DOCUMENT, { readers });
    const host = createMemoryHost();
    const session = createRoomSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const provider = expectPresent(room.providerOf('ada'));
    const view = mount(session);
    view.dispatch(view.state.tr.insertText('Saved ', 1));
    expect(await session.flush()).toBe(true);
    expect(undoCommand(view.state)).toBe(true);
    if (action === 'role') {
      provider.disconnect();
      readers.push('ada');
      provider.connect();
      await vi.waitFor(() => expect(session.connection.get()?.phase).toBe('read-only'));
    }
    if (action === 'grant') host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    const leaving = action === 'suspend' ? session.suspend() : null;
    expect(undoCommand(view.state)).toBe(false);
    expect(undoCommand(view.state, view.dispatch, view)).toBe(false);
    expect(textOf(view.state)).toBe('Saved Hello');
    expect(provider.getUnconfirmedUpdates()).toEqual([]);
    await leaving;
  },
);
