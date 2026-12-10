import { applyUpdate, Doc, type IdSet, type Transaction } from '@y/y';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { documentSchema } from '../../test/document-markup.js';
import { documentWithRegions } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { encodeRoomDocument } from '../collab/convert.js';
import { readContent, writeContent } from '../collab/delta.js';
import { createRoomChangeGuard } from '../collab/room-change-guard.js';
import { createRoomScope } from '../collab/room-scope.js';
import { selectBody } from '../engine/editing-commands.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { RoomReload } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import type { TemplatePin } from '../model/format/template-format.js';
import {
  createDocumentSession,
  type DocumentSession,
  type RoomReloadNotice,
} from './document-session.js';

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

// A paragraph, then a list of two items: two writers who each delete a different item would
// leave a list with none, which the schema refuses.
const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('a0000001', 'Intro'),
        {
          type: 'bulletList',
          attrs: { id: 'a0000002' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'a0000003' },
              content: [paragraph('a0000004', 'One')],
            },
            {
              type: 'listItem',
              attrs: { id: 'a0000005' },
              content: [paragraph('a0000006', 'Two')],
            },
          ],
        },
      ],
    },
  ],
};

// A paragraph, then a table cell of two paragraphs: two writers who each delete a different one
// leave a cell with none, which the schema refuses. A list both writers empty is deleted whole
// instead (DOCE-COLLAB-4.10), so its merge fits.
const CELL_DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('a0000001', 'Intro'),
        {
          type: 'table',
          attrs: { id: 'a0000002' },
          content: [
            {
              type: 'tableRow',
              attrs: { id: 'a0000003' },
              content: [
                {
                  type: 'tableCell',
                  attrs: { id: 'a0000005' },
                  content: [paragraph('a0000004', 'One'), paragraph('a0000006', 'Two')],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

const EDIT = { edit: true, suggest: true, comment: true, decide: true };

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];
const views: EditorView[] = [];

afterEach(async () => {
  for (const view of views.splice(0)) view.destroy();
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

// Rooms whose guard lets every person edit.
function guardedRooms(content: DocumentFile = DOCUMENT) {
  rooms = createSessionRooms({
    documents: [{ id: 'doc', content }],
    rules: {
      openGuard: (shadow) =>
        createRoomChangeGuard(shadow, { schema: documentSchema, permissions: () => EDIT }),
    },
  });
  return rooms;
}

// Each reload the session reports (DOCE-SESSION-3.11), as it is reported.
function followReloads(session: DocumentSession, listener: (reload: RoomReloadNotice) => void) {
  return session.lastReload.subscribe((reload) => {
    if (reload) listener(reload);
  });
}

function openAs(person: string, onReload?: (reload: RoomReloadNotice) => void) {
  const host = createMemoryHost({ person: { id: person, name: person } });
  const session = createDocumentSession({
    host: { ...host, collaboration: rooms?.adapter(person) },
    documentId: 'doc',
    mode: 'room',
  });
  sessions.push(session);
  if (onReload) followReloads(session, onReload);
  return session;
}

// A connection that swaps its Y.Doc and notifies anyone already following reloads.
function replaceable(room: SessionRooms) {
  const adapter = room.adapter('ada');
  const connect = adapter.connect.bind(adapter);
  let replay: ((reload: RoomReload<Doc>) => void) | undefined;
  let replacement: Doc | null = null;
  adapter.connect = async (...args) => {
    const opened = await connect(...args);
    if (!opened.ok) return opened;
    return {
      ok: true,
      value: {
        ...opened.value,
        get doc() {
          return replacement ?? opened.value.doc;
        },
        onReload: (onReload) => {
          replay = onReload;
          return () => {
            replay = undefined;
          };
        },
      },
    };
  };
  return {
    adapter,
    reload: (doc: Doc, refused?: IdSet) => {
      const previous = replacement ?? room.providerOf('ada')?.doc;
      if (!previous) throw new Error('The room did not open.');
      replacement = doc;
      replay?.({ reason: 'conflict', doc, previous, refused });
      return previous;
    },
  };
}

const stateOf = (session: DocumentSession) => {
  const document = session.document.get();
  if (!document) throw new Error('The session has no document.');
  return document.state;
};

const plainText = (node: EditorState['doc']) => node.textContent;
const textOf = (state: EditorState) => state.doc.textBetween(0, state.doc.content.size, ' ');
// The text with one space between blocks however deep they sit, as in a table cell.
const wordsOf = (state: EditorState) => textOf(state).replaceAll(/\s+/g, ' ');

// An editor on the session's state that takes each state the session shows, as `DocumentEditor`.
function mount(session: DocumentSession) {
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: stateOf(session),
    dispatchTransaction: (tr) => {
      const next = view.state.apply(tr);
      view.updateState(next);
      session.update(next);
    },
  });
  views.push(view);
  session.document.subscribe((shown) => {
    if (shown && shown.state !== view.state) view.updateState(shown.state);
  });
  return view;
}

// Moves the paragraph in a table cell whose text is `text` out of the table, keeping its element
// id as a cut and a paste do: after the first paragraph, or with `end` after the table. Two
// writers who move it at once each leave a copy with that id, a merge that does not fit.
function moveItem(view: EditorView, text: string, to: 'after intro' | 'end') {
  const { doc } = view.state;
  let found: { node: EditorState['doc']; pos: number } | null = null;
  let table = -1;
  let intro = -1;
  doc.descendants((node, pos, parent) => {
    if (node.type.name === 'table') table = pos + node.nodeSize;
    if (node.textContent === 'Intro' && node.isTextblock) intro = pos + node.nodeSize;
    if (
      !found &&
      node.isTextblock &&
      parent?.type.name === 'table_cell' &&
      node.textContent === text
    )
      found = { node, pos };
    return !node.isTextblock;
  });
  if (!found) throw new Error(`No item ${text}.`);
  const { node, pos } = found as { node: EditorState['doc']; pos: number };
  const tr = view.state.tr.delete(pos, pos + node.nodeSize);
  tr.insert(tr.mapping.map(to === 'end' ? table : intro), node);
  view.dispatch(tr);
}

const roomText = (room: SessionRooms) => {
  const doc = room.providerOf('ada')?.doc;
  const content = doc && readContent(documentSchema, doc.get('content'));
  return content ? content.textBetween(0, content.content.size, ' ') : null;
};

const pause = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 600);
  });
const content = (text: string): DocumentFile => ({
  ...DOCUMENT,
  sections: [{ content: [paragraph('a0000001', text)] }],
});

// Captures the inserted ids a provider can return in a refusal.
function refusedTyping(doc: Doc, type: () => void): IdSet {
  const captures: IdSet[] = [];
  const capture = ({ insertSet }: Transaction) => {
    if (!insertSet.isEmpty()) captures.push(insertSet);
  };
  doc.on('afterTransaction', capture);
  try {
    type();
  } finally {
    doc.off('afterTransaction', capture);
  }
  const [refused] = captures;
  if (!refused) throw new Error('The room did not receive the typing.');
  return refused;
}

describe('a room that refuses a change for its merge', () => {
  it('DOCE-SESSION-3.2 opens the replacement room when its first template load was still pending', async () => {
    const original = { id: 'memo', revision: 'rev-1' };
    const replacement = { id: 'letter', revision: 'rev-1' };
    rooms = createSessionRooms({
      documents: [{ id: 'doc', content: { ...DOCUMENT, template: original } }],
    });
    const { adapter, reload } = replaceable(rooms);
    const templates = [
      { formatVersion: 1 as const, id: original.id },
      { formatVersion: 1 as const, id: replacement.id, page: { size: 'US Letter' as const } },
    ];
    const host = createMemoryHost({ templates });
    const load = host.templates.load.bind(host.templates);
    const asked = deferred<void>();
    const finish = deferred<void>();
    host.templates.load = async (...args) => {
      if (args[0] === original.id) {
        asked.resolve(undefined);
        await finish.promise;
      }
      return load(...args);
    };
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    await asked.promise;
    const shared = new Doc();
    applyUpdate(
      shared,
      encodeRoomDocument(
        {
          ...DOCUMENT,
          template: replacement,
          sections: [{ content: [paragraph('a0000001', 'Replacement')] }],
        },
        { schema: documentSchema },
      ),
    );
    const previous = reload(shared);
    expect(session.document.get()).toBeNull();
    finish.resolve(undefined);

    expect(await session.ready).toBe(true);
    expect(textOf(stateOf(session))).toBe('Replacement');
    expect(session.document.get()).toMatchObject({
      pin: replacement,
      template: { id: replacement.id, page: { size: 'US Letter' } },
    });
    session.update((state) => state.apply(state.tr.insertText('New ')));
    expect(readContent(documentSchema, shared.get('content'))?.textContent).toBe('New Replacement');
    expect(readContent(documentSchema, previous.get('content'))?.textContent).toBe('IntroOneTwo');
    session.close();
    shared.destroy();
  });

  it('DOCE-SESSION-3.11 DOCE-SESSION-1.5 reloads content under the replacement room’s pin and follows it', async () => {
    const old = { formatVersion: 1 as const, id: 'memo', page: { size: 'A4' as const } };
    const next = { formatVersion: 1 as const, id: 'letter', page: { size: 'US Letter' as const } };
    const original = { ...DOCUMENT, template: { id: old.id, revision: 'rev-1' } };
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: original }] });
    const { adapter, reload } = replaceable(rooms);
    const host = createMemoryHost({ templates: [old, next] });
    const templates = host.templates;
    if (!templates) throw new Error('The host has no templates.');
    const load = templates.load.bind(templates);
    const held: (() => void)[] = [];
    templates.load = async (...args) => {
      if (args[0] === next.id)
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return load(...args);
    };
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    expect((await templates.save(old.id, { template: old, baseRevision: 'rev-1' })).ok).toBe(true);
    expect(session.document.get()?.templateUpdate).not.toBeNull();

    const template = { id: next.id, revision: 'rev-1' };
    const update = encodeRoomDocument(
      {
        ...DOCUMENT,
        template,
        sections: [{ content: [paragraph('a0000001', 'Replacement')] }],
      },
      { schema: documentSchema },
    );
    const shared = new Doc();
    applyUpdate(shared, update);
    reload(shared);
    expect(plainText(stateOf(session).doc)).not.toContain('Replacement');
    expect(session.document.get()?.editingMode).toBe('read');
    held.shift()?.();
    await vi.waitFor(() => expect(session.lastReload.get()?.reason).toBe('conflict'));
    expect(plainText(stateOf(session).doc)).toBe('Replacement');
    expect(session.document.get()).toMatchObject({
      pin: template,
      template: { id: next.id, page: next.page },
      templateUpdate: null,
      editingMode: 'edit',
    });
    const saved = await templates.save(next.id, { template: next, baseRevision: 'rev-1' });
    if (!saved.ok) throw new Error('The template could not be saved.');
    expect(session.document.get()?.templateUpdate).toEqual({
      revision: saved.value.revision,
      sequence: saved.value.sequence,
    });
    session.close();
    shared.destroy();
  });

  it.each(['suggest', 'read', 'suggest offline from a draft'] as const)(
    'DOCE-SESSION-3.11 applies the latest grant to refused typing after the replacement template loads (%s)',
    async (mode) => {
      const original = content('Intro');
      const room = createSessionRooms({ documents: [{ id: 'doc', content: original }] });
      rooms = room;
      const { adapter, reload } = replaceable(room);
      const pin = { id: 'letter', revision: 'rev-1' };
      const host = createMemoryHost({ templates: [{ formatVersion: 1, id: pin.id }] });
      const load = host.templates.load;
      const finish = deferred<void>();
      host.templates.load = async (...args) => {
        await finish.promise;
        return load(...args);
      };
      const open = () => {
        const session = createDocumentSession({
          host: { ...host, collaboration: adapter },
          documentId: 'doc',
          mode: 'room',
        });
        sessions.push(session);
        return session;
      };
      const offline = mode === 'suggest offline from a draft';
      if (offline) {
        const initial = open();
        expect(await initial.ready).toBe(true);
        initial.close();
        const kept = await host.drafts.get('doc', 'room');
        expect(kept.ok && kept.value?.mode).toBe('room');
      }
      const session = open();
      expect(await session.ready).toBe(true);
      const provider = room.providerOf('ada');
      if (!provider) throw new Error('The room did not open.');
      await vi.waitFor(() => expect(provider.getState().synced).toBe(true));
      const replacement = new Doc();
      applyUpdate(
        replacement,
        encodeRoomDocument({ ...original, template: pin }, { schema: documentSchema }),
      );
      try {
        const refused = refusedTyping(provider.doc, () => {
          session.update((state) => {
            const change = state.tr.insertText('Restored ', positionOf(state.doc, 'Intro'));
            const typed =
              mode === 'read' ? suggestTransaction(change, state, { author: 'reader' }) : change;
            if (!typed) throw new Error('The editor refused the typing.');
            return state.apply(typed);
          });
        });
        reload(replacement, refused);
        host.memory.setCapabilities(
          mode === 'read' ? READ_ONLY_CAPABILITIES : { ...FULL_CAPABILITIES, edit: false },
        );
        if (offline) provider.disconnect();
        expect(session.document.get()?.editingMode).toBe('read');
        finish.resolve();
        await vi.waitFor(() => expect(session.lastReload.get()?.reason).toBe('conflict'));
        expect(session.document.get()?.editingMode).toBe(mode === 'read' ? 'read' : 'suggest');
        expect(textOf(stateOf(session))).toBe(mode === 'read' ? 'Intro' : 'Restored Intro');
        const stored = readContent(documentSchema, createRoomScope(replacement).content);
        if (!stored) throw new Error('The replacement room has no document.');
        expect(listSuggestions(stored)).toMatchObject(
          mode === 'read' ? [] : [{ author: 'reader', inserted: 'Restored ' }],
        );
        if (offline) expect(session.connection.get()?.phase).toBe('offline');
      } finally {
        finish.resolve();
        session.close();
        replacement.destroy();
      }
    },
  );

  it('DOCE-SESSION-3.11 does not repeat typing refused again during its replay write', async () => {
    const original = content('Intro');
    const room = createSessionRooms({ documents: [{ id: 'doc', content: original }] });
    rooms = room;
    const { adapter, reload } = replaceable(room);
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const provider = room.providerOf('ada');
    if (!provider) throw new Error('The room did not open.');
    const refused = refusedTyping(provider.doc, () => {
      session.update((state) =>
        state.apply(state.tr.insertText('Local ', positionOf(state.doc, 'Intro'))),
      );
    });
    const first = new Doc();
    const second = new Doc();
    const update = encodeRoomDocument(original, { schema: documentSchema });
    applyUpdate(first, update);
    applyUpdate(second, update);
    const refuseReplay = ({ insertSet }: Transaction) => {
      if (insertSet.isEmpty()) return;
      first.off('afterTransaction', refuseReplay);
      reload(second, insertSet);
    };
    const notices: RoomReloadNotice[] = [];
    followReloads(session, (notice) => notices.push(notice));
    try {
      first.on('afterTransaction', refuseReplay);
      reload(first, refused);
      expect(readContent(documentSchema, createRoomScope(first).content)?.textContent).toBe(
        'Local Intro',
      );
      expect(readContent(documentSchema, createRoomScope(second).content)?.textContent).toBe(
        'Intro',
      );
      expect(textOf(stateOf(session))).toBe('Intro');
      expect(notices).toHaveLength(1);
    } finally {
      session.close();
      first.destroy();
      second.destroy();
    }
  });

  it('DOCE-SESSION-3.11 keeps the replacement when an unbound write triggers a synchronous reload', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: content('Intro') }] });
    const { adapter, reload } = replaceable(rooms);
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const provider = rooms.providerOf('ada');
    if (!provider) throw new Error('The room did not open.');
    const shared = new Doc();
    applyUpdate(shared, encodeRoomDocument(content('Replacement'), { schema: documentSchema }));
    provider.doc.once('update', () => reload(shared));
    try {
      session.update((state) =>
        state.apply(state.tr.insertText('Refused ', positionOf(state.doc, 'Intro'))),
      );
      expect(session.lastReload.get()?.reason).toBe('conflict');
      expect(textOf(stateOf(session))).toBe('Replacement');
    } finally {
      session.close();
      shared.destroy();
    }
  });

  it('DOCE-SESSION-3.11 ignores a state from the old binding after reloading the same shared document', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: content('Intro') }] });
    const { adapter, reload } = replaceable(rooms);
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const shared = rooms.providerOf('ada')?.doc;
    if (!shared) throw new Error('The room did not open.');
    const old = stateOf(session);
    reload(shared);
    expect(session.lastReload.get()?.reason).toBe('conflict');
    session.update(old.apply(old.tr.insertText('Late ', positionOf(old.doc, 'Intro'))));
    expect(textOf(stateOf(session))).toBe('Intro');
    expect(readContent(documentSchema, createRoomScope(shared).content)?.textContent).toBe('Intro');
  });

  it.each(['failed', 'pending'] as const)(
    'DOCE-SESSION-3.11 retries a replacement room after a peer repins it with its first load %s',
    async (prior) => {
      rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
      const { adapter, reload } = replaceable(rooms);
      const valid: TemplatePin = { id: 'letter', revision: 'rev-1' };
      const host = createMemoryHost({ templates: [{ formatVersion: 1, id: valid.id }] });
      const load = host.templates.load.bind(host.templates);
      const stalled = deferred<Awaited<ReturnType<typeof load>>>();
      const missing = { ok: false, error: { kind: 'not-found' } } as const;
      const notice = vi.fn();
      host.templates.load = (...args) =>
        args[0] === 'missing' && prior === 'pending' ? stalled.promise : load(...args);
      const session = createDocumentSession({
        host: { ...host, collaboration: adapter },
        documentId: 'doc',
        mode: 'room',
      });
      sessions.push(session);
      followReloads(session, notice);
      expect(await session.ready).toBe(true);
      const shared = new Doc();
      applyUpdate(
        shared,
        encodeRoomDocument(
          {
            ...DOCUMENT,
            template: { id: 'missing', revision: 'rev-1' },
            sections: [{ content: [paragraph('a0000001', 'Replacement')] }],
          },
          { schema: documentSchema },
        ),
      );
      try {
        reload(shared);
        if (prior === 'failed') {
          await vi.waitFor(() => expect(session.status.get().save).toBe('error'));
        }
        expect(session.lastReload.get()).toBeNull();
        expect(session.document.get()?.editingMode).toBe('read');
        expect(textOf(stateOf(session))).toBe('Intro One Two');

        createRoomScope(shared).meta.setAttr('template', valid);
        await vi.waitFor(() => expect(session.lastReload.get()?.reason).toBe('conflict'));
        stalled.resolve(missing);
        await stalled.promise;
        await Promise.resolve();
        expect(session.document.get()).toMatchObject({ pin: valid, editingMode: 'edit' });
        expect(session.status.get().error).toBeNull();
        expect(textOf(stateOf(session))).toBe('Replacement');
        expect(notice).toHaveBeenCalledTimes(1);
      } finally {
        stalled.resolve(missing);
        session.close();
        shared.destroy();
      }
    },
  );

  it('DOCE-SESSION-3.11 keeps Select All confined to the replacement document’s bodies', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const { adapter, reload } = replaceable(rooms);
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const before = stateOf(session);
    expect(selectBody(before, (tr) => session.update(() => before.apply(tr)))).toBe(true);
    const shared = new Doc();
    const next = documentWithRegions('New first', 'New second');
    writeContent(createRoomScope(shared).content, next);
    try {
      reload(shared);
      const reloaded = stateOf(session);
      const cleared = reloaded.apply(reloaded.tr.deleteSelection()).doc;
      expect(cleared.childCount).toBe(2);
      expect(plainText(cleared.child(0))).toBe('Header 1Footer 1');
      expect(plainText(cleared.child(1))).toBe('Header 2Footer 2');
    } finally {
      session.close();
      shared.destroy();
    }
  });

  it.each([false, true])(
    'DOCE-SESSION-3.11 keeps the caret or backward selection in moved text on reload (range %s)',
    async (range) => {
      rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
      const { adapter, reload } = replaceable(rooms);
      const session = createDocumentSession({
        host: { ...createMemoryHost(), collaboration: adapter },
        documentId: 'doc',
        mode: 'room',
      });
      sessions.push(session);
      expect(await session.ready).toBe(true);
      session.update((state) => {
        const head = positionOf(state.doc, 'One') + 1;
        const anchor = range ? positionOf(state.doc, 'Two') + 2 : head;
        return state.apply(state.tr.setSelection(TextSelection.create(state.doc, anchor, head)));
      });
      const shared = new Doc();
      applyUpdate(
        shared,
        encodeRoomDocument(
          {
            ...DOCUMENT,
            sections: [
              {
                content: [
                  paragraph('a0000010', 'An unrelated paragraph before the selected text'),
                  paragraph('a0000004', 'Before One'),
                  paragraph('a0000006', 'Two'),
                ],
              },
            ],
          },
          { schema: documentSchema },
        ),
      );
      try {
        reload(shared);
        const { doc, selection } = stateOf(session);
        const head = positionOf(doc, 'One') + 1;
        const anchor = range ? positionOf(doc, 'Two') + 2 : head;
        expect([selection.anchor, selection.head]).toEqual([anchor, head]);
      } finally {
        session.close();
        shared.destroy();
      }
    },
  );

  it.each([
    { kind: 'caret', before: 'before KEEP CARET after', after: 'BEFORE KEEP CARET after addition' },
    { kind: 'backward range', before: 'old KEEP CARET xy end', after: 'longer KEEP CARET end' },
  ])(
    'DOCE-SESSION-3.11 keeps a $kind in text between separate edits on reload',
    async ({ kind, before, after }) => {
      rooms = createSessionRooms({ documents: [{ id: 'doc', content: content(before) }] });
      const { adapter, reload } = replaceable(rooms);
      const session = createDocumentSession({
        host: { ...createMemoryHost(), collaboration: adapter },
        documentId: 'doc',
        mode: 'room',
      });
      sessions.push(session);
      expect(await session.ready).toBe(true);
      const endpoints = (doc: EditorState['doc']) => {
        const head = positionOf(doc, 'KEEP') + 3;
        const anchor = kind === 'caret' ? head : positionOf(doc, 'CARET') + 3;
        return [anchor, head] as const;
      };
      session.update((state) =>
        state.apply(
          state.tr.setSelection(TextSelection.create(state.doc, ...endpoints(state.doc))),
        ),
      );
      const shared = new Doc();
      applyUpdate(shared, encodeRoomDocument(content(after), { schema: documentSchema }));
      try {
        reload(shared);
        const { doc, selection } = stateOf(session);
        expect(textOf(stateOf(session))).toBe(after);
        expect([selection.anchor, selection.head]).toEqual(endpoints(doc));
      } finally {
        session.close();
        shared.destroy();
      }
    },
  );

  it('DOCE-SESSION-3.11 keeps the caret in unique surviving text without an element id', async () => {
    const anonymous = { type: 'paragraph', content: [{ type: 'text', text: 'Anonymous' }] };
    const original = { ...DOCUMENT, sections: [{ content: [anonymous] }] };
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: original }] });
    const { adapter, reload } = replaceable(rooms);
    const session = createDocumentSession({
      host: { ...createMemoryHost(), collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const previous = new Doc();
    const shared = new Doc();
    const inserted = paragraph('a0000010', 'An unrelated paragraph before the selected text');
    // Write an older room directly, before the stored-file conversion assigned missing IDs.
    writeContent(createRoomScope(previous).content, readDocumentFile(original, documentSchema).doc);
    const replacement = { ...original, sections: [{ content: [inserted, anonymous] }] };
    writeContent(
      createRoomScope(shared).content,
      readDocumentFile(replacement, documentSchema).doc,
    );
    try {
      reload(previous);
      session.update((state) => {
        const caret = positionOf(state.doc, 'Anonymous') + 4;
        return state.apply(state.tr.setSelection(TextSelection.create(state.doc, caret)));
      });
      expect(stateOf(session).selection.$head.parent.attrs.dataId).toBeNull();
      reload(shared);
      const { doc, selection } = stateOf(session);
      expect(selection.head).toBe(positionOf(doc, 'Anonymous') + 4);
    } finally {
      session.close();
      previous.destroy();
      shared.destroy();
    }
  });

  it('DOCE-SESSION-3.11 keeps a newer reload locked when a reader starts it during publication', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const { adapter, reload } = replaceable(rooms);
    const pin = { id: 'letter', revision: 'rev-1' };
    const host = createMemoryHost({ templates: [{ formatVersion: 1, id: pin.id }] });
    const load = host.templates.load.bind(host.templates);
    const finish = deferred<void>();
    host.templates.load = async (...args) => {
      if (args[0] === pin.id) await finish.promise;
      return load(...args);
    };
    const notice = vi.fn();
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
    });
    sessions.push(session);
    followReloads(session, notice);
    expect(await session.ready).toBe(true);
    const first = new Doc();
    const second = new Doc();
    for (const [doc, text, template] of [
      [first, 'First replacement', null],
      [second, 'Second replacement', pin],
    ] as const) {
      const content = {
        ...DOCUMENT,
        template,
        sections: [{ content: [paragraph('a0000001', text)] }],
      };
      applyUpdate(doc, encodeRoomDocument(content, { schema: documentSchema }));
    }
    const stop = session.document.subscribe((shown) => {
      if (shown?.state.doc.textContent !== 'First replacement') return;
      stop();
      reload(second);
    });
    try {
      reload(first);
      expect(session.connection.get()?.gate).toEqual({ editable: false, locked: true });
      expect(session.document.get()?.editingMode).toBe('read');
      expect(session.lastReload.get()).toBeNull();
      expect(notice).not.toHaveBeenCalled();
      finish.resolve(undefined);
      await vi.waitFor(() => expect(session.lastReload.get()?.reason).toBe('conflict'));
      expect(textOf(stateOf(session))).toBe('Second replacement');
      expect(session.document.get()).toMatchObject({ pin, editingMode: 'edit' });
      expect(notice).toHaveBeenCalledTimes(1);
    } finally {
      stop();
      finish.resolve(undefined);
      session.close();
      first.destroy();
      second.destroy();
    }
  });

  it('DOCE-SESSION-1.4 DOCE-SESSION-3.11 keeps capability changes during replacement state creation', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const { adapter, reload } = replaceable(rooms);
    const host = createMemoryHost();
    const session = createDocumentSession({
      host: { ...host, collaboration: adapter },
      documentId: 'doc',
      mode: 'room',
      createState(doc, { room }) {
        if (doc.textContent === 'Replacement') host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
        return EditorState.create({ doc, plugins: room?.plugins ?? [] });
      },
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    expect(session.document.get()?.editingMode).toBe('edit');
    const shared = new Doc();
    const content = {
      ...DOCUMENT,
      sections: [{ content: [paragraph('a0000001', 'Replacement')] }],
    };
    applyUpdate(shared, encodeRoomDocument(content, { schema: documentSchema }));
    try {
      reload(shared);
      expect(session.document.get()?.editingMode).toBe('read');
      expect(textOf(stateOf(session))).toBe('Replacement');
    } finally {
      session.close();
      shared.destroy();
    }
  });

  it('DOCE-SESSION-3.11 DOCE-COLLAB-7.4 DOCE-COLLAB-7.5 shows the room’s content again, keeps the caret and the connection, and tells the host', async () => {
    const room = guardedRooms(CELL_DOCUMENT);
    const reloads: RoomReloadNotice[] = [];
    const ada = openAs('ada');
    const bob = openAs('bob', (reload) => reloads.push(reload));
    await Promise.all([ada.ready, bob.ready]);
    const adaView = mount(ada);
    const bobView = mount(bob);
    // Bob's caret sits after "In", in the paragraph before the list.
    let caret = -1;
    bobView.state.doc.descendants((node, pos) => {
      if (caret < 0 && node.isText && node.text === 'Intro') caret = pos + 2;
      return caret < 0;
    });
    bobView.dispatch(bobView.state.tr.setSelection(TextSelection.create(bobView.state.doc, caret)));

    room.providerOf('bob')?.disconnect();
    moveItem(adaView, 'One', 'after intro');
    await vi.waitFor(() => expect(roomText(room)?.replaceAll(/\s+/g, ' ')).toBe('Intro One Two'));
    moveItem(bobView, 'One', 'end');
    room.providerOf('bob')?.connect();

    await vi.waitFor(() => expect(reloads).toHaveLength(1));
    expect(reloads[0]?.reason).toBe('conflict');
    // What Bob had: Ada's move and his own, a copy of One each.
    expect(reloads[0]?.previous.textContent).toBe('IntroOneTwoOne');
    expect(bob.lastReload.get()).toBe(reloads[0]);
    expect(wordsOf(stateOf(bob))).toBe('Intro One Two');
    expect(stateOf(bob).selection.head).toBe(caret);
    expect(room.providerOf('bob')?.getState()).toMatchObject({
      status: 'connected',
      refusal: null,
      refusedChanges: 1,
    });
    expect(bob.connection.get()?.gate.editable).toBe(true);

    // Bob keeps writing, on the same connection, and Ada sees it.
    bobView.dispatch(bobView.state.tr.insertText('Then '));
    await vi.waitFor(() => expect(wordsOf(adaView.state)).toBe('InThen tro One Two'));
    expect(wordsOf(stateOf(bob))).toBe('InThen tro One Two');
  });

  it('DOCE-COLLAB-7.4 DOCE-COLLAB-7.5 answers a merge that does not fit as a conflict while the room holds another writer’s suggestion', async () => {
    const suggested = paragraph('a0000007', 'Later');
    const withSuggestion: DocumentFile = {
      ...CELL_DOCUMENT,
      sections: [
        {
          name: null,
          content: [
            ...(CELL_DOCUMENT.sections[0]?.content ?? []),
            {
              ...suggested,
              content: [
                { type: 'text', text: 'Later' },
                {
                  type: 'text',
                  text: ' on',
                  marks: [{ type: 'insertion', attrs: { id: 'b0000001', author: 'carol' } }],
                },
              ],
            },
          ],
        },
      ],
    };
    const room = guardedRooms(withSuggestion);
    const reloads: RoomReloadNotice[] = [];
    const ada = openAs('ada');
    const bob = openAs('bob', (reload) => reloads.push(reload));
    await Promise.all([ada.ready, bob.ready]);
    const adaView = mount(ada);
    const bobView = mount(bob);
    room.providerOf('bob')?.disconnect();
    moveItem(adaView, 'One', 'after intro');
    await vi.waitFor(() => expect(roomText(room)?.replaceAll(/\s+/g, ' ')).toContain('Intro One'));
    moveItem(bobView, 'One', 'end');
    room.providerOf('bob')?.connect();
    // Carol's suggestion keeps its text, so the writer is not cut off.
    await vi.waitFor(() => expect(reloads).toHaveLength(1));
    expect(reloads[0]?.reason).toBe('conflict');
    expect(room.providerOf('bob')?.getState()).toMatchObject({ refusal: null, refusedChanges: 1 });
  });

  it('DOCE-SESSION-3.11 DOCE-COLLAB-7.4 DOCE-COLLAB-7.5 sends offline changes one by one: the room keeps those that merge', async () => {
    const room = guardedRooms(CELL_DOCUMENT);
    const ada = openAs('ada');
    const bob = openAs('bob');
    await Promise.all([ada.ready, bob.ready]);
    const adaView = mount(ada);
    const bobView = mount(bob);

    room.providerOf('bob')?.disconnect();
    moveItem(adaView, 'One', 'after intro');
    bobView.dispatch(bobView.state.tr.insertText('First ', 3));
    await pause();
    moveItem(bobView, 'One', 'end');
    await pause();
    bobView.dispatch(bobView.state.tr.insertText('Third ', 3));
    expect(room.providerOf('bob')?.getUnconfirmedUpdates()).toHaveLength(3);
    room.providerOf('bob')?.connect();

    await vi.waitFor(() => expect(bob.lastReload.get()?.reason).toBe('conflict'));
    // The first and third changes reach the room; the second, which collides, does not.
    const kept = 'Third First IntroOneTwo';
    await vi.waitFor(() => expect(plainText(stateOf(bob).doc)).toBe(kept));
    await vi.waitFor(() => expect(plainText(adaView.state.doc)).toBe(kept));
    expect(roomText(room)?.replaceAll(/\s+/g, '')).toBe(kept.replaceAll(/\s+/g, ''));
  });
});
