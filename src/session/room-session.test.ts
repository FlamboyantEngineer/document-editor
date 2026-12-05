import { getEventListeners } from 'node:events';
import type { Type } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import { type EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { documentSchema } from '../../test/document-markup.js';
import { expectPresent } from '../../test/narrowing.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { readContent } from '../collab/delta.js';
import type * as Activity from '../collab/presence-activity.js';
import { createRoomScope } from '../collab/room-scope.js';
import { selectBody } from '../engine/editing-commands.js';
import { listPeers } from '../engine/presence.js';
import { undoCommand } from '../engine/undo-commands.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost, type MemoryHostOptions } from '../host/memory-host.js';
import type { CollaborationAdapter } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { createDocumentVersions } from './versions.js';
// Counts the test's own events as the reader's and, unless a test says otherwise, takes the reader
// as placed in the content from the start.
const reader = vi.hoisted(() => ({ placed: true }));

vi.mock('../collab/presence-activity.js', async (importOriginal) => {
  const actual = await importOriginal<typeof Activity>();
  return {
    ...actual,
    followReader: (...[view, gate, handlers]: Parameters<typeof actual.followReader>) => {
      if (reader.placed) gate.placed = true;
      return actual.followReader(view, gate, { ...handlers, isReader: () => true });
    },
  };
});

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
  const session = createDocumentSession({
    host: { ...host, collaboration: rooms?.adapter(person) },
    documentId: 'doc',
    mode: 'room',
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
const below = (type: Type, index: number) => type.get(index) as Type;

// Writes a block of a type no schema here has into the room through a person's connection, as a
// reader on a newer schema would.
function writeUnknownBlock(room: SessionRooms, person: string) {
  const doc = room.providerOf(person)?.doc;
  if (!doc) throw new Error(`${person} has no connection.`);
  const blocks = below(below(below(doc.get('content'), 0), 0), 1);
  const added = createDelta('hologram').insert('Seen from every side.').done();
  blocks.applyDelta(createDelta().retain(1).insert([added]).done());
}

describe('createDocumentSession in room mode', () => {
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
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(read).toHaveBeenCalled();
    session.close();
    draft.resolve({ ok: true, value: null });
    expect(await session.ready).toBe(false);
    expect(connect).not.toHaveBeenCalled();
  });

  it('DOCE-SESSION-1.3 connects to no room on a signal aborted already', async () => {
    const room = roomsFor();
    const adapter = room.adapter('ada');
    const connect = vi.spyOn(adapter, 'connect');
    const aborted = new AbortController();
    aborted.abort();
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
      signal: aborted.signal,
    });
    sessions.push(session);
    expect(await session.ready).toBe(false);
    expect(connect).not.toHaveBeenCalled();
  });

  it('DOCE-SESSION-3.2 reports a host with no rooms and a refused connection', async () => {
    const session = createDocumentSession({
      host: createMemoryHost(),
      documentId: 'doc',
      mode: 'room',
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
        const close = () => {
          closed = true;
          connected.value.close();
        };
        return { ok: true, value: { ...connected.value, doc: { content: [] }, close } };
      },
    };
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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
    const session = createDocumentSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
      mode: 'room',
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
    ada.update((state) => state.apply(state.tr.insertText('Well, ', 1)));
    expect(textOf(shown(ada).state)).toBe('Well, Hello!');
    await vi.waitFor(() => expect(textOf(graceView.state)).toBe('Well, Hello!'));
  });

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
    expect(await ada.setTemplate({ id: 'memo', revision: null })).toBe(true);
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
    const session = createDocumentSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
      mode: 'room',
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

    expect(await change).toBe(false);
    expect(meta.getAttr('template')).toEqual(original);
    expect(shown(session).pin).toBeNull();
    expect(await peer.setTemplate(pin)).toBe(true);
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
      seen.push([
        (scope.meta.getAttr('template') as { id?: string } | undefined)?.id,
        text.includes('New cover'),
      ]);
    });
    expect(await ada.setTemplate({ id: 'memo', revision: null })).toBe(true);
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
      expect(await session.setTemplate(pin)).toBe(true);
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
    expect(await session.setTemplate({ id: 'memo', revision: 'rev-1' })).toBe(true);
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
    await connection.whenSynced;
    expect(connection.state()).toMatchObject({ status: 'connected', access: 'read-write' });
    expect(connection.unconfirmedUpdates()).toEqual([]);
    connection.close();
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

  it('DOCE-SESSION-3.10 retains unconfirmed edits when history opens offline without a draft adapter', async () => {
    const room = roomsFor();
    const { drafts: _, ...host } = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
    });
    const session = createDocumentSession({
      host: { ...host, collaboration: room.adapter('ada') },
      documentId: 'doc',
      mode: 'room',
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
    await history.refresh();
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
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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

  it('DOCE-SESSION-3.10 retries a rejoin after the adapter rejects the connection', async () => {
    const adapter = roomsFor().adapter('ada');
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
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
    await versions.refresh();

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
