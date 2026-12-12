import type { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { createMemoryHost, type MemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import type { DocumentSession } from './document-session.js';
import { createRoomSession } from './room-session.js';

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const file = (one: string, two: string): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content: [paragraph('a0000001', one), paragraph('a0000002', two)] }],
});

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];
const views: EditorView[] = [];

afterEach(async () => {
  for (const view of views.splice(0)) view.destroy();
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

const roomsFor = (content: DocumentFile) => {
  rooms = createSessionRooms({ documents: [{ id: 'doc', content }] });
  return rooms;
};

function openAs(host: MemoryHost, person: string, options?: { offline?: boolean }) {
  const session = createRoomSession({
    host: { ...host, collaboration: rooms?.adapter(person, options) },
    documentId: 'doc',
  });
  sessions.push(session);
  return session;
}

const shown = (session: DocumentSession) => {
  const document = session.document.get();
  if (!document) throw new Error('The session has no document.');
  return document;
};

const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, '|');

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

// The view follows the session's state, as `DocumentEditor` does when the state changes.
function follow(session: DocumentSession, view: EditorView) {
  return session.document.subscribe((next) => {
    if (next && next.state !== view.state) view.updateState(next.state);
  });
}

// Types at the start of the document's text.
function typeFirst(view: EditorView, text: string) {
  let at = -1;
  view.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText) at = pos;
    return at < 0;
  });
  view.dispatch(view.state.tr.insertText(text, at));
}

// Ada edits the first paragraph offline and leaves, with the edit kept as a draft.
async function editOffline(room: SessionRooms, host: MemoryHost) {
  const session = openAs(host, 'ada');
  await session.ready;
  const view = mount(session);
  // The room confirmed the document as it opened: the base an offline edit merges from.
  await vi.waitFor(async () => {
    const draft = await host.drafts.get('doc', 'room');
    expect(draft.ok && draft.value?.mode === 'room' && draft.value.confirmed).toBeTruthy();
  }, 5000);
  room.providerOf('ada')?.disconnect();
  typeFirst(view, 'Offline ');
  host.memory.emitLifecycle('hidden');
  await vi.waitFor(async () => {
    const draft = await host.drafts.get('doc', 'room');
    expect(draft.ok && draft.value?.mode === 'room' && draft.value.unconfirmed).toBeTruthy();
  }, 5000);
  session.close();
}

describe('room-mode drafts in a session', () => {
  it('DOCE-SESSION-6.10 keeps a held edit when closing without a lifecycle event', async () => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    const session = openAs(host, 'ada');
    expect(await session.ready).toBe(true);
    const view = mount(session);
    room.providerOf('ada')?.disconnect();
    const release = session.holdPendingEdits(() => {
      typeFirst(view, 'Held ');
      release();
    });

    session.close();
    const reopened = openAs(host, 'ada', { offline: true });
    expect(await reopened.ready).toBe(true);
    expect(textOf(shown(reopened).state)).toBe('Held Hello|World');
  });

  it('DOCE-SESSION-6.10 opens on its draft and sends the offline edit once connected', async () => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    await editOffline(room, host);
    const again = openAs(host, 'ada');
    await again.ready;
    expect(textOf(shown(again).state)).toBe('Offline Hello|World');
    const view = mount(again);
    follow(again, view);
    const grace = openAs(createMemoryHost({ person: { id: 'grace', name: 'Grace' } }), 'grace');
    await grace.ready;
    await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Offline Hello|World'));
  });

  it.each([false, true])(
    'DOCE-SESSION-6.10 merges a draft into a room that started a new generation (transferring storage: %s)',
    async (transfer) => {
      const room = roomsFor(file('Hello', 'World'));
      const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
      await editOffline(room, host);
      if (transfer) {
        const save = host.drafts.put.bind(host.drafts);
        vi.spyOn(host.drafts, 'put').mockImplementation((id, draft) => {
          if (draft.mode === 'store') return save(id, draft);
          const bytes = [draft.state, ...draft.unconfirmed];
          if (draft.confirmed) bytes.push(draft.confirmed);
          const buffers = [
            ...new Set(bytes.map((value) => expectInstance(value.buffer, ArrayBuffer))),
          ];
          return save(id, structuredClone(draft, { transfer: buffers }));
        });
      }
      await room.startOver([{ id: 'doc', content: file('Hello', 'World anew') }]);
      const again = openAs(host, 'ada');
      await again.ready;
      await vi.waitFor(() => expect(textOf(shown(again).state)).toBe('Offline Hello|World anew'));
      expect(again.conflicts.get()).toEqual([]);
      const view = mount(again);
      follow(again, view);
      const grace = openAs(createMemoryHost({ person: { id: 'grace', name: 'Grace' } }), 'grace');
      await grace.ready;
      await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Offline Hello|World anew'));
    },
  );

  it('DOCE-SESSION-6.10 merges what the reader typed after opening on a draft the room then refuses', async () => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    await editOffline(room, host);
    await room.startOver([{ id: 'doc', content: file('Hello', 'World anew') }]);
    const again = openAs(host, 'ada', { offline: true });
    await again.ready;
    const view = mount(again);
    follow(again, view);
    typeFirst(view, 'Still ');
    expect(textOf(view.state)).toBe('Still Offline Hello|World');
    room.providerOf('ada')?.connect();
    await vi.waitFor(() =>
      expect(textOf(shown(again).state)).toBe('Still Offline Hello|World anew'),
    );
    expect(again.conflicts.get()).toEqual([]);
  });

  it('DOCE-SESSION-6.10 fails when the room cannot be opened again without the draft', async () => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    await editOffline(room, host);
    await room.startOver([{ id: 'doc', content: file('Hello', 'World anew') }]);
    const adapter = room.adapter('ada');
    let connections = 0;
    const again = createRoomSession({
      host: {
        ...host,
        collaboration: {
          connect: (...args) => {
            connections += 1;
            if (connections > 1) throw new Error('The rooms are away.');
            return adapter.connect(...args);
          },
        },
      },
      documentId: 'doc',
    });
    sessions.push(again);
    await again.ready;
    await vi.waitFor(() => expect(again.status.get().load).toBe('failed'));
    expect(again.status.get().error).toEqual({
      kind: 'unavailable',
      message: 'The rooms are away.',
    });
    // The draft stays kept for the next time the document opens.
    const draft = await host.drafts.get('doc', 'room');
    expect(draft.ok && draft.value?.mode === 'room' && draft.value.unconfirmed).toBeTruthy();
  });

  it.each(['local', 'remote'] as const)(
    'DOCE-SESSION-6.10 restores a deleted offline block in place alongside later %s edits',
    async (writer) => {
      const room = roomsFor(file('Hello', 'World'));
      const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
      await editOffline(room, host);
      await room.startOver([
        {
          id: 'doc',
          content: {
            formatVersion: 1,
            sections: [{ content: [paragraph('a0000002', 'World')] }],
          },
        },
      ]);
      const again = openAs(host, 'ada');
      await again.ready;
      await vi.waitFor(() =>
        expect(again.conflicts.get()).toMatchObject([{ id: 'a0000001', theirs: null }]),
      );
      const grace = openAs(createMemoryHost({ person: { id: 'grace', name: 'Grace' } }), 'grace');
      expect(await grace.ready).toBe(true);
      if (writer === 'local') {
        const view = mount(again);
        follow(again, view);
        typeFirst(view, 'Later ');
        expect(textOf(shown(again).state)).toBe('Later World');
      } else {
        const shared = room.providerOf('ada')?.doc;
        if (!shared) throw new Error('Missing room.');
        const received = new Promise<void>((resolve) => {
          shared.once('update', () => resolve());
        });
        const peer = mount(grace);
        follow(grace, peer);
        typeFirst(peer, 'Later ');
        await received;
        expect(textOf(shown(again).state)).toBe('World');
      }
      await again.resolveConflict('a0000001', 'mine');
      expect(textOf(shown(again).state)).toBe('Offline Hello|Later World');
      expect(again.conflicts.get()).toEqual([]);
      const reader = openAs(createMemoryHost({ person: { id: 'lin', name: 'Lin' } }), 'lin');
      expect(await reader.ready).toBe(true);
      expect(textOf(shown(reader).state)).toBe('Offline Hello|Later World');
    },
  );

  it('DOCE-SESSION-6.10 leaves a block both changed for the reader to settle', async () => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    await editOffline(room, host);
    await room.startOver([{ id: 'doc', content: file('Hello there', 'World') }]);
    const again = openAs(host, 'ada');
    await again.ready;
    await vi.waitFor(() => expect(again.conflicts.get()).toMatchObject([{ id: 'a0000001' }]));
    expect(textOf(shown(again).state)).toBe('Hello there|World');
    const kept = await host.drafts.get('doc', 'room');
    expect(kept.ok && kept.value?.mode === 'room' && kept.value.unconfirmed).toBeTruthy();
    const view = mount(again);
    follow(again, view);
    await again.resolveConflict('a0000001', 'mine');
    expect(textOf(shown(again).state)).toBe('Offline Hello|World');
    // Bound to the room, the editor takes the settled block once.
    await vi.waitFor(() => expect(textOf(view.state)).toBe('Offline Hello|World'));
    expect(again.conflicts.get()).toEqual([]);
    const grace = openAs(createMemoryHost({ person: { id: 'grace', name: 'Grace' } }), 'grace');
    await grace.ready;
    await vi.waitFor(() => expect(textOf(shown(grace).state)).toBe('Offline Hello|World'));
    expect(textOf(view.state)).toBe('Offline Hello|World');
  });
});

function typeBefore(session: DocumentSession, start: string, text: string) {
  session.update((state) => state.apply(state.tr.insertText(text, positionOf(state.doc, start))));
}

it.each(['mine', 'theirs', 'both'] as const)(
  'DOCE-SESSION-6.10 reopens unresolved versions beside a later edit and keeps %s',
  async (choice) => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost();
    const first = openAs(host, 'ada');
    expect(await first.ready).toBe(true);
    room.providerOf('ada')?.disconnect();
    typeBefore(first, 'Hello', 'Offline ');
    first.close();
    await room.startOver([{ id: 'doc', content: file('Remote Hello', 'World') }]);
    const next = openAs(host, 'ada');
    expect(await next.ready).toBe(true);
    await vi.waitFor(() => expect(next.conflicts.get()).toHaveLength(1));
    expect(next.document.get()?.editingMode).toBe('edit');
    room.providerOf('ada')?.disconnect();
    typeBefore(next, 'World', 'Later ');
    expect(textOf(shown(next).state)).toBe('Remote Hello|Later World');
    next.close();
    const restored = openAs(host, 'ada', { offline: true });
    expect(await restored.ready).toBe(true);
    expect(textOf(shown(restored).state)).toBe('Remote Hello|Later World');
    expect(restored.conflicts.get()).toMatchObject([
      {
        id: 'a0000001',
        mine: { content: [{ text: 'Offline Hello' }] },
        theirs: { content: [{ text: 'Remote Hello' }] },
      },
    ]);
    // The view is mounted, but a controlled host can delay following session publications.
    if (choice === 'mine') mount(restored);
    await restored.resolveConflict('a0000001', choice);
    const firstText = {
      mine: 'Offline Hello',
      theirs: 'Remote Hello',
      both: 'Remote Hello|Offline Hello',
    }[choice];
    expect(textOf(shown(restored).state)).toBe(firstText + '|Later World');
    expect(restored.conflicts.get()).toEqual([]);
    restored.close();
    const settled = openAs(host, 'ada', { offline: true });
    expect(await settled.ready).toBe(true);
    expect(settled.conflicts.get()).toEqual([]);
    expect(textOf(shown(settled).state)).toBe(firstText + '|Later World');
  },
);

it('DOCE-SESSION-6.10 locks further edits if the choices cannot be kept and retries storage', async () => {
  const room = roomsFor(file('Hello', 'World'));
  const host = createMemoryHost();
  const first = openAs(host, 'ada');
  expect(await first.ready).toBe(true);
  const provider = expectPresent(room.providerOf('ada'));
  provider.disconnect();
  typeBefore(first, 'Hello', 'Offline ');
  await room.startOver([{ id: 'doc', content: file('Remote Hello', 'World') }]);
  const store = host.drafts.put.bind(host.drafts);
  let blocked = true;
  host.drafts.put = (id, draft) =>
    draft.mode === 'room' && draft.conflicts?.length && blocked
      ? Promise.resolve({ ok: false, error: { kind: 'unavailable' } })
      : store(id, draft);
  provider.connect();
  await vi.waitFor(() =>
    expect(first.status.get()).toMatchObject({ load: 'ready', draft: 'failed', save: 'error' }),
  );
  expect(shown(first).editingMode).toBe('read');
  typeBefore(first, 'World', 'Blocked ');
  expect(textOf(shown(first).state)).toBe('Remote Hello|World');
  expect(first.hasUnsavedChanges()).toBe(true);
  blocked = false;
  expect(await first.save()).toBe(true);
  expect(first.status.get().draft).toBe('kept');
  expect(shown(first).editingMode).toBe('edit');
  expect(first.conflicts.get()).toHaveLength(1);
  await first.resolveConflict('a0000001', 'mine');
  expect(textOf(shown(first).state)).toBe('Offline Hello|World');
});

it.each([true, false])(
  'DOCE-SESSION-6.10 recovers twice during a first visit (draft storage %s)',
  async (stored) => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost();
    const first = createRoomSession({
      host: {
        ...host,
        drafts: stored ? host.drafts : undefined,
        collaboration: room.adapter('ada'),
      },
      documentId: 'doc',
    });
    sessions.push(first);
    expect(await first.ready).toBe(true);
    for (const round of ['A', 'B']) {
      const provider = expectPresent(room.providerOf('ada'));
      provider.disconnect();
      typeBefore(first, 'Hello', round);
      await room.startOver([
        { id: 'doc', content: file(round === 'A' ? 'Hello' : 'AHello', round + ' World') },
      ]);
      provider.connect();
      const expected = round === 'A' ? 'AHello|A World' : 'ABHello|B World';
      await vi.waitFor(() => expect(textOf(shown(first).state)).toBe(expected));
      expect(first.status.get().load).toBe('ready');
      expect(first.conflicts.get()).toEqual([]);
      expect(await first.flush()).toBe(true);
      expect(room.providerOf('ada')).not.toBe(provider);
    }
  },
);

it('DOCE-SESSION-6.10 retries a failed in-place recovery without a draft adapter', async () => {
  const room = roomsFor(file('Hello', 'World'));
  const adapter = room.adapter('ada');
  const connect = adapter.connect.bind(adapter);
  const first = createRoomSession({
    host: { ...createMemoryHost(), drafts: undefined, collaboration: adapter },
    documentId: 'doc',
  });
  sessions.push(first);
  expect(await first.ready).toBe(true);
  const provider = expectPresent(room.providerOf('ada'));
  provider.disconnect();
  typeBefore(first, 'Hello', 'Offline ');
  await room.startOver([{ id: 'doc', content: file('Hello', 'New World') }]);
  adapter.connect = () => Promise.resolve({ ok: false, error: { kind: 'unavailable' } });
  provider.connect();
  await vi.waitFor(() => expect(first.status.get().load).toBe('failed'));
  expect(first.hasUnsavedChanges()).toBe(true);
  expect(shown(first).editingMode).toBe('read');
  expect(textOf(shown(first).state)).toBe('Offline Hello|World');
  adapter.connect = connect;
  expect(await first.save()).toBe(true);
  expect(textOf(shown(first).state)).toBe('Offline Hello|New World');
  expect(await first.flush()).toBe(true);
});

it.each(['success', 'failure', 'close'] as const)(
  'DOCE-SESSION-6.10 waits for the replacement opening after prompt refusal (%s)',
  async (outcome) => {
    const room = roomsFor(file('Hello', 'World'));
    const host = createMemoryHost();
    const first = openAs(host, 'ada');
    expect(await first.ready).toBe(true);
    room.providerOf('ada')?.disconnect();
    typeBefore(first, 'Hello', 'Offline ');
    first.close();
    await room.startOver([{ id: 'doc', content: file('Hello', 'New World') }]);
    const adapter = room.adapter('ada');
    const connect = adapter.connect.bind(adapter);
    const waiting = deferred<void>();
    const release = deferred<void>();
    adapter.connect = async (...args) => {
      if (args[1]?.draft) {
        const cached = await connect(...args);
        if (cached.ok)
          await vi.waitFor(() => expect(cached.value.getState().roomGeneration).not.toBeNull());
        return cached;
      }
      waiting.resolve();
      await release.promise;
      if (outcome === 'failure') return { ok: false, error: { kind: 'unavailable' } };
      return connect(...args);
    };
    const again = createRoomSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
    });
    sessions.push(again);
    await waiting.promise;
    if (outcome === 'close') again.close();
    release.resolve();
    expect(await again.ready).toBe(outcome === 'success');
    if (outcome === 'success') {
      expect(again.status.get().load).toBe('ready');
      expect(textOf(shown(again).state)).toBe('Offline Hello|New World');
    } else if (outcome === 'failure') expect(again.status.get().load).toBe('failed');
  },
);

it('DOCE-SESSION-6.9 DOCE-SESSION-6.10 publishes an offline revision with the new room text', async () => {
  const room = roomsFor(file('Hello', 'World'));
  const host = createMemoryHost({
    templates: [{ formatVersion: 1, id: 'memo', page: { size: 'US Letter' } }],
  });
  const session = openAs(host, 'ada');
  expect(await session.ready).toBe(true);
  const provider = expectPresent(room.providerOf('ada'));
  provider.disconnect();
  const pin = { id: 'memo', revision: 'rev-1' };
  expect((await session.setTemplate(pin)).ok).toBe(true);
  await room.startOver([{ id: 'doc', content: file('Hello', 'New World') }]);
  const observed: string[] = [];
  const stop = session.document.subscribe((value) => {
    if (value?.state.doc.textContent.includes('New World')) observed.push(value.pin?.id ?? 'base');
  });
  provider.connect();
  await vi.waitFor(() => expect(textOf(shown(session).state)).toBe('Hello|New World'));
  stop();
  expect(observed.length).toBeGreaterThan(0);
  expect(new Set(observed)).toEqual(new Set(['memo']));
  expect(shown(session).pin).toEqual(pin);
  expect(shown(session).template.page?.size).toBe('US Letter');
  expect(session.conflicts.get()).toEqual([]);
  expect(await session.flush()).toBe(true);
  const peer = openAs(host, 'grace');
  expect(await peer.ready).toBe(true);
  expect(shown(peer).pin).toEqual(pin);
  expect(textOf(shown(peer).state)).toBe('Hello|New World');
});

it('DOCE-SESSION-6.9 retries an unavailable template before sharing any recovered text', async () => {
  const room = roomsFor(file('Hello', 'World'));
  const host = createMemoryHost({
    templates: [{ formatVersion: 1, id: 'memo', page: { size: 'US Letter' } }],
  });
  const session = openAs(host, 'ada');
  expect(await session.ready).toBe(true);
  const provider = expectPresent(room.providerOf('ada'));
  provider.disconnect();
  const pin = { id: 'memo', revision: 'rev-1' };
  expect((await session.setTemplate(pin)).ok).toBe(true);
  typeBefore(session, 'Hello', 'Offline ');
  await room.startOver([{ id: 'doc', content: file('Hello', 'New World') }]);
  host.memory.failNext('templates.load', { kind: 'unavailable' });
  provider.connect();
  await vi.waitFor(() => expect(session.status.get().load).toBe('failed'));
  expect(session.hasUnsavedChanges()).toBe(true);
  expect(textOf(shown(session).state)).toBe('Offline Hello|World');
  const peer = openAs(createMemoryHost(), 'grace');
  expect(await peer.ready).toBe(true);
  expect(shown(peer).pin).toBeNull();
  expect(textOf(shown(peer).state)).toBe('Hello|New World');
  expect(await session.save()).toBe(true);
  expect(shown(session).pin).toEqual(pin);
  expect(textOf(shown(session).state)).toBe('Offline Hello|New World');
});

it('DOCE-SESSION-6.10 replaces an already refused draft before loading its unavailable old template', async () => {
  const original = { ...file('Hello', 'World'), template: { id: 'old', revision: 'rev-1' } };
  const room = roomsFor(original);
  const host = createMemoryHost({ templates: [{ formatVersion: 1, id: 'old' }] });
  const first = openAs(host, 'ada');
  expect(await first.ready).toBe(true);
  room.providerOf('ada')?.disconnect();
  typeBefore(first, 'Hello', 'Offline ');
  first.close();
  await room.startOver([{ id: 'doc', content: file('Hello', 'New World') }]);
  const adapter = room.adapter('ada');
  const connect = adapter.connect.bind(adapter);
  adapter.connect = async (...args) => {
    const opened = await connect(...args);
    if (opened.ok && args[1]?.draft)
      await vi.waitFor(() => expect(opened.value.getState().roomGeneration).not.toBeNull());
    return opened;
  };
  host.memory.failNext('templates.load', { kind: 'not-found' });
  const load = vi.spyOn(host.templates, 'load');
  const next = createRoomSession({ host: { ...host, collaboration: adapter }, documentId: 'doc' });
  sessions.push(next);
  expect(await next.ready).toBe(true);
  expect(load).not.toHaveBeenCalled();
  expect(shown(next).pin).toBeNull();
  expect(textOf(shown(next).state)).toBe('Offline Hello|New World');
});

it.each(['mine', 'theirs'] as const)(
  'DOCE-SESSION-6.9 keeps competing template covers separate before and after selecting %s',
  async (choice) => {
    const room = roomsFor(file('Hello', 'World'));
    const templates = ['A', 'B'].map((id) => ({
      formatVersion: 1 as const,
      id,
      sections: [
        {
          name: id,
          required: true,
          editable: false,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: id + ' cover' }] }],
        },
      ],
    }));
    const host = createMemoryHost({ templates });
    const first = openAs(host, 'ada');
    expect(await first.ready).toBe(true);
    const provider = expectPresent(room.providerOf('ada'));
    provider.disconnect();
    const mine = { id: 'A', revision: 'rev-1' };
    const theirs = { id: 'B', revision: 'rev-1' };
    expect((await first.setTemplate(mine)).ok).toBe(true);
    typeBefore(first, 'Hello', 'Offline ');
    const other = file('Hello', 'New World');
    other.sections.push({ name: 'B', content: [paragraph('b0000001', 'B cover')] });
    await room.startOver([{ id: 'doc', content: { ...other, template: theirs } }]);
    provider.connect();
    await vi.waitFor(() =>
      expect(first.conflicts.get()).toMatchObject([{ template: { mine, theirs } }]),
    );
    expect(shown(first).pin).toEqual(theirs);
    expect(textOf(shown(first).state)).toBe('Offline Hello|New World|B cover');
    await first.resolveConflict('room:template', choice);
    const selected = choice === 'mine' ? mine : theirs;
    expect(shown(first).pin).toEqual(selected);
    expect(first.conflicts.get()).toEqual([]);
    const expected = 'Offline Hello|New World|' + selected.id + ' cover';
    expect(textOf(shown(first).state)).toBe(expected);
    expect(await first.flush()).toBe(true);
    const peer = openAs(createMemoryHost({ templates }), 'grace');
    expect(await peer.ready).toBe(true);
    expect(shown(peer).pin).toEqual(selected);
    expect(textOf(shown(peer).state)).toBe(expected);
  },
);
