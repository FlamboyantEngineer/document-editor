import type { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import { stringOrNull } from '../engine/attr-values.js';
import { ELEMENT_ID_PATTERN } from '../engine/element-ids.js';
import type { EditorHost, SavedState } from '../host/adapters.js';
import { FULL_CAPABILITIES, READ_ONLY_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { LifecycleEvent } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';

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

const hostWith = (content: DocumentFile = DOCUMENT) =>
  createMemoryHost({ documents: [{ id: 'doc', content }] });

const open = (host: EditorHost, autosaveDelay = 1000) =>
  createDocumentSession({ host, documentId: 'doc', mode: 'store', autosaveDelay });

const shown = (session: DocumentSession) => {
  const document = session.document.get();
  if (!document) throw new Error('The session has no document.');
  return document;
};

// The position after the first character of the document's text.
const afterFirst = (state: EditorState) => {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText) at = pos + 1;
    return at < 0;
  });
  return at;
};

const typeText = (session: DocumentSession, text: string) =>
  session.update((state: EditorState) => state.apply(state.tr.insertText(text, afterFirst(state))));

// The element id of the document's first paragraph.
const paragraphId = (state: EditorState) => {
  let id: string | null = null;
  state.doc.descendants((node) => {
    if (node.type.name === 'paragraph' && id === null) id = stringOrNull(node.attrs.dataId);
    return id === null;
  });
  return id;
};

const storedText = async (host: EditorHost) => {
  const loaded = await host.documents.load('doc');
  return loaded.ok ? JSON.stringify(loaded.value.content) : '';
};

afterEach(() => {
  vi.useRealTimers();
});

describe('createDocumentSession in store mode', () => {
  it('DOCE-SESSION-1.1 opens a document by id with its template and capabilities', async () => {
    const session = open(hostWith());
    expect(session.status.get().load).toBe('loading');
    expect(await session.ready).toBe(true);
    const document = shown(session);
    const { doc } = document.state;
    expect(doc.textBetween(0, doc.content.size)).toBe('Hello');
    expect(document.template.id).toBeTruthy();
    expect(document.capabilities).toEqual(FULL_CAPABILITIES);
    expect(document.editingMode).toBe('edit');
    expect(session.status.get()).toEqual({
      load: 'ready',
      save: 'idle',
      error: null,
      dirty: false,
      draft: null,
    });
  });

  it('DOCE-HOST-1.2 opens read-only when the host cannot say what the reader may do', async () => {
    const host = hostWith();
    const refused = { ok: false, error: { kind: 'unavailable', message: 'Offline' } } as const;
    host.permissions.capabilities = () => Promise.resolve(refused);
    const session = open(host);
    expect(await session.ready).toBe(true);
    expect(shown(session).capabilities).toEqual(READ_ONLY_CAPABILITIES);
    expect(shown(session).editingMode).toBe('read');
  });

  it('DOCE-SESSION-1.2 reports a document it cannot load', async () => {
    const session = createDocumentSession({
      host: createMemoryHost(),
      documentId: 'missing',
      mode: 'store',
    });
    expect(await session.ready).toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: { kind: 'not-found' } });
    expect(session.document.get()).toBeNull();
  });

  it('DOCE-SESSION-1.2 reports a stored document it cannot read as unreadable, once', async () => {
    const host = hostWith({ formatVersion: 1, sections: [] });
    const load = vi.spyOn(host.documents, 'load');
    const session = open(host);
    expect(await session.ready).toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: { kind: 'unreadable' } });
    expect(session.status.get().error?.message).toContain('document');
    expect(session.document.get()).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('DOCE-SESSION-1.2 opens a stored document with a node it cannot read, leaving the node out', async () => {
    const damaged: DocumentFile = {
      formatVersion: 1,
      sections: [
        { name: null, content: [...(DOCUMENT.sections[0]?.content ?? []), { type: 'table' }] },
      ],
    };
    const session = open(hostWith(damaged));
    expect(await session.ready).toBe(true);
    const { doc } = shown(session).state;
    expect(doc.textBetween(0, doc.content.size)).toBe('Hello');
  });

  it('DOCE-SESSION-1.3 stops loading when closed before it opens', async () => {
    const host = hostWith();
    const read = vi.spyOn(host.documents, 'load');
    const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
    session.close();
    expect(await session.ready).toBe(false);
    expect(session.document.get()).toBeNull();
    expect(read.mock.calls.every(([, options]) => options?.signal?.aborted === true)).toBe(true);
  });

  it('DOCE-SESSION-1.4 follows the capabilities the host changes', async () => {
    const host = hostWith();
    const listeners: ((capabilities: typeof FULL_CAPABILITIES) => void)[] = [];
    host.permissions.subscribe = (_id, listener) => {
      listeners.push(listener);
      return () => undefined;
    };
    const session = open(host);
    await session.ready;
    for (const listener of listeners) listener(READ_ONLY_CAPABILITIES);
    expect(shown(session).editingMode).toBe('read');
  });

  it('DOCE-SESSION-1.4 DOCE-SESSION-7.1 opens on a newer save and revoked permissions after a delayed template', async () => {
    const host = createMemoryHost({
      documents: [
        { id: 'doc', content: { ...DOCUMENT, template: { id: 'memo', revision: 'rev-1' } } },
      ],
      templates: [{ formatVersion: 1, id: 'memo' }],
    });
    const templates = host.templates;
    if (!templates) throw new Error('The host has no templates.');
    const load = templates.load.bind(templates);
    const held: (() => void)[] = [];
    templates.load = async (...args) => {
      if (args[0] === 'memo')
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return load(...args);
    };
    const session = open(host);
    await vi.waitFor(() => expect(held).toHaveLength(1));

    const newer = structuredClone(DOCUMENT);
    const paragraph = newer.sections[0]?.content[0];
    if (!paragraph) throw new Error('The document has no paragraph.');
    paragraph.content = [{ type: 'text', text: 'Newer save' }];
    expect(
      await host.documents.save('doc', { content: newer, baseRevision: 'rev-1' }),
    ).toMatchObject({ ok: true });
    // Keep the capability lookup stale to verify the subscription event wins.
    host.permissions.capabilities = () => Promise.resolve({ ok: true, value: FULL_CAPABILITIES });
    host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    held.shift()?.();

    expect(await session.ready).toBe(true);
    const doc = shown(session).state.doc;
    expect(doc.textBetween(0, doc.content.size)).toBe('Newer save');
    expect(shown(session).editingMode).toBe('read');
    expect(shown(session).capabilities).toEqual(READ_ONLY_CAPABILITIES);
    session.close();
  });

  it('DOCE-SESSION-1.5 tells of a newer template and pins another', async () => {
    const host = createMemoryHost({
      documents: [
        { id: 'doc', content: { ...DOCUMENT, template: { id: 'memo', revision: 'rev-1' } } },
      ],
      templates: [
        { formatVersion: 1, id: 'memo' },
        { formatVersion: 1, id: 'memo', page: { size: 'US Letter' } },
      ],
    });
    let onSaved: ((state: SavedState) => void) | null = null;
    const templates = host.templates;
    if (!templates) throw new Error('The host has no templates.');
    templates.subscribe = (_id, listener) => {
      onSaved = listener;
      return () => undefined;
    };
    const session = open(host);
    await session.ready;
    expect(shown(session).pin).toEqual({ id: 'memo', revision: 'rev-1' });
    expect(shown(session).templateUpdate).toBeNull();
    (onSaved as ((state: SavedState) => void) | null)?.({ revision: 'rev-2', sequence: 2 });
    expect(shown(session).templateUpdate).toEqual({ revision: 'rev-2', sequence: 2 });
    expect(await session.setTemplate({ id: 'memo', revision: 'rev-2' })).toEqual({
      ok: true,
      value: null,
    });
    expect(shown(session).template.page?.size).toBe('US Letter');
    expect(session.hasUnsavedChanges()).toBe(true);
  });
});

describe('template changes in quick succession', () => {
  it('DOCE-SESSION-1.5 denies a pending and subsequent template change after edit permission is revoked', async () => {
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      templates: [{ formatVersion: 1, id: 'memo' }],
    });
    const load = host.templates.load.bind(host.templates);
    const asked = deferred<void>();
    const finish = deferred<void>();
    let memoReads = 0;
    host.templates.load = async (...args) => {
      if (args[0] === 'memo') {
        memoReads += 1;
        asked.resolve(undefined);
        await finish.promise;
      }
      return load(...args);
    };
    const session = open(host);
    await session.ready;
    const pin = { id: 'memo', revision: 'rev-1' };
    const change = session.setTemplate(pin);
    await asked.promise;
    host.memory.setCapabilities(READ_ONLY_CAPABILITIES);
    finish.resolve(undefined);

    expect(await change).toMatchObject({ ok: false, error: { kind: 'denied' } });
    expect(await session.setTemplate(pin)).toMatchObject({ ok: false, error: { kind: 'denied' } });
    expect(memoReads).toBe(1);
    expect(shown(session).pin).toBeNull();
    expect(session.hasUnsavedChanges()).toBe(false);
    session.close();
  });

  it('DOCE-SESSION-1.5 shows the template asked for last, whichever load ends last', async () => {
    const host = createMemoryHost({
      documents: [
        { id: 'doc', content: { ...DOCUMENT, template: { id: 'memo', revision: 'rev-1' } } },
      ],
      templates: [
        { formatVersion: 1, id: 'memo' },
        { formatVersion: 1, id: 'memo', page: { size: 'US Letter' } },
      ],
    });
    const templates = host.templates;
    if (!templates) throw new Error('The host has no templates.');
    const load = templates.load.bind(templates);
    const held: (() => void)[] = [];
    templates.load = async (...args) => {
      const loaded = await load(...args);
      // The first revision asked for answers only once the test lets it.
      if (args[1]?.revision === 'rev-1')
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return loaded;
    };
    const session = open(host);
    const ready = session.ready;
    await vi.waitFor(() => expect(held).toHaveLength(1));
    held.shift()?.();
    await ready;
    const older = session.setTemplate({ id: 'memo', revision: 'rev-1' });
    await vi.waitFor(() => expect(held).toHaveLength(1));
    const newer = await session.setTemplate({ id: 'memo', revision: 'rev-2' });
    held.shift()?.();
    expect(newer).toEqual({ ok: true, value: null });
    expect(await older).toMatchObject({ ok: false, error: { kind: 'conflict' } });
    expect(shown(session).pin).toEqual({ id: 'memo', revision: 'rev-2' });
    expect(shown(session).template.page?.size).toBe('US Letter');
  });
});

describe('store-mode saving', () => {
  it('DOCE-SESSION-2.1 saves nothing for a document changed back to what is stored', async () => {
    const host = hostWith();
    const save = vi.spyOn(host.documents, 'save');
    const session = open(host);
    await session.ready;
    const before = shown(session).state;
    typeText(session, 'Oh ');
    expect(session.hasUnsavedChanges()).toBe(true);
    session.update(() => before);
    await session.save();
    expect(save).not.toHaveBeenCalled();
    expect(session.hasUnsavedChanges()).toBe(false);
    expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false, error: null });
  });

  it('DOCE-SESSION-2.1 leaves a document clean after a change of ids or authorship alone', async () => {
    const host = hostWith();
    const save = vi.spyOn(host.documents, 'save');
    const session = open(host);
    await session.ready;
    session.update((state) => {
      const text = afterFirst(state) - 1;
      const paragraph = text - 1;
      const contributor = state.schema.marks.contributor?.create({ dataAuthor: 'ada' });
      if (!contributor) throw new Error('The schema has no contributor mark.');
      return state.apply(
        state.tr
          .setNodeAttribute(paragraph, 'dataId', 'b0000002')
          .setNodeAttribute(paragraph, 'dataAuthor', 'ada')
          .addMark(text, text + 2, contributor),
      );
    });
    const { doc } = shown(session).state;
    expect(doc.nodeAt(afterFirst(shown(session).state) - 2)?.attrs.dataId).toBe('b0000002');
    // Measured when the save comes, not on the change: until then the status may read dirty.
    expect(await session.flush()).toBe(true);
    expect(session.hasUnsavedChanges()).toBe(false);
    expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false });
    expect(save).not.toHaveBeenCalled();
    typeText(session, 'Oh ');
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(session.status.get()).toMatchObject({ save: 'dirty', dirty: true });
  });

  it('DOCE-SESSION-1.7 DOCE-EDITING-1.4 opens a stored document missing ids with ids of its own, clean, and saves them with the first edit', async () => {
    const host = hostWith({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }],
        },
      ],
    });
    const save = vi.spyOn(host.documents, 'save');
    const session = open(host);
    await session.ready;
    const opened = paragraphId(shown(session).state);
    expect(opened).toMatch(ELEMENT_ID_PATTERN);
    expect(session.status.get()).toMatchObject({ save: 'idle', dirty: false });
    expect(await session.flush()).toBe(true);
    expect(save).not.toHaveBeenCalled();
    session.update((state) => state.apply(state.tr.insertText('!', 6)));
    await session.save();
    expect(save).toHaveBeenCalledOnce();
    expect(await storedText(host)).toContain(opened);
    session.close();

    const again = open(host);
    await again.ready;
    expect(paragraphId(shown(again).state)).toBe(opened);
    again.close();
  });

  it('DOCE-SESSION-2.2 saves against the revision it was edited from', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    typeText(session, 'Oh ');
    const saving = session.save();
    expect(session.status.get().save).toBe('saving');
    await saving;
    expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false });
    expect(await storedText(host)).toContain('HOh ello');
    typeText(session, 'Ah ');
    await session.save();
    expect(session.status.get().error).toBeNull();
    expect(await storedText(host)).toContain('HAh Oh ello');
  });

  it('DOCE-SESSION-2.2 queues a save requested while publishing the saving status', async () => {
    const host = hostWith();
    const session = open(host, 60_000);
    expect(await session.ready).toBe(true);
    const finish = deferred<void>();
    const save = host.documents.save;
    const revisions: string[] = [];
    host.documents.save = async (id, request) => {
      revisions.push(request.baseRevision);
      await finish.promise;
      return save(id, request);
    };
    const second = deferred<boolean>();
    const stop = session.status.subscribe((status) => {
      if (status.save !== 'saving') return;
      stop();
      typeText(session, 'New ');
      void session.save().then(second.resolve);
    });
    try {
      typeText(session, 'First ');
      const first = session.save();
      expect(revisions).toEqual(['rev-1']);
      finish.resolve();
      await first;
      expect(await second.promise).toBe(true);
      expect(revisions).toEqual(['rev-1', 'rev-2']);
      expect(await storedText(host)).toContain('HNew First ello');
      expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false });
    } finally {
      stop();
      finish.resolve();
      session.close();
    }
  });

  it.each(['body', 'template'] as const)(
    'DOCE-SESSION-2.2 saves a %s change from its document notification',
    async (change) => {
      const pin = { id: 'letter' };
      const host = createMemoryHost({
        documents: [{ id: 'doc', content: DOCUMENT }],
        templates: [{ formatVersion: 1, id: pin.id }],
      });
      const session = open(host, 60_000);
      expect(await session.ready).toBe(true);
      const saved = deferred<boolean>();
      const stop = session.document.subscribe(() => {
        stop();
        void session.save().then(saved.resolve);
      });
      try {
        if (change === 'body') typeText(session, 'New ');
        else expect((await session.setTemplate(pin)).ok).toBe(true);
        expect(await saved.promise).toBe(true);
        const loaded = await host.documents.load('doc');
        expect(loaded.ok).toBe(true);
        if (change === 'body') expect(JSON.stringify(loaded)).toContain('HNew ello');
        else expect(loaded).toMatchObject({ value: { content: { template: pin } } });
      } finally {
        stop();
        session.close();
      }
    },
  );

  it('DOCE-SESSION-2.6 commits what the editor holds back before it saves, until released', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    let held = 'Oh ';
    const release = session.holdPendingEdits(() => {
      if (held) typeText(session, held);
      held = '';
    });
    await session.save();
    expect(await storedText(host)).toContain('HOh ello');
    expect(session.hasUnsavedChanges()).toBe(false);
    release();
    held = 'Ah ';
    typeText(session, 'Uh ');
    expect(await session.flush()).toBe(true);
    expect(await storedText(host)).toContain('HUh Oh ello');
  });

  it('DOCE-SESSION-2.1 persists a direction-only edit and a return to the template direction', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    session.update((state) => state.apply(state.tr.setDocAttribute('direction', 'rtl')));
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(await session.flush()).toBe(true);
    session.close();

    const again = open(host);
    await again.ready;
    expect(shown(again).state.doc.attrs.direction).toBe('rtl');
    again.update((state) => state.apply(state.tr.setDocAttribute('direction', null)));
    expect(await again.flush()).toBe(true);
    const stored = await host.documents.load('doc');
    expect(stored.ok && stored.value.content.direction).toBeUndefined();
    again.close();
  });

  it('DOCE-SESSION-2.6 flushes a held field even when the document starts clean', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    const release = session.holdPendingEdits(() => {
      release();
      typeText(session, 'Field');
    });
    expect(await session.flush()).toBe(true);
    expect(await storedText(host)).toContain('HFieldello');
    session.close();
  });

  it('DOCE-SESSION-2.4 checks the content of a queued flush when its turn to save comes', async () => {
    const host = hostWith();
    const session = open(host, 60_000);
    await session.ready;
    const finish = deferred<void>();
    const save = host.documents.save;
    vi.spyOn(host.documents, 'save').mockImplementationOnce(async (...args) => {
      await finish.promise;
      return save(...args);
    });
    typeText(session, 'X');
    const saving = session.save();
    const flushing = session.flush();
    session.update((state) => {
      const from = afterFirst(state) - 1;
      return state.apply(state.tr.delete(from, from + 'HXello'.length));
    });
    finish.resolve();
    await saving;
    expect(await flushing).toBe(false);
    expect(await storedText(host)).toContain('HXello');
    session.close();
  });

  it('DOCE-SESSION-2.2 reports a failed save and keeps the change to retry', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    host.memory.failNext('documents.save', { kind: 'unavailable' });
    typeText(session, 'Oh ');
    await session.save();
    expect(session.status.get()).toMatchObject({ save: 'error', error: { kind: 'unavailable' } });
    expect(session.hasUnsavedChanges()).toBe(true);
    await session.save();
    expect(session.status.get()).toMatchObject({ save: 'saved', error: null });
  });

  it('DOCE-SESSION-2.2 reports a rejected save and permits a retry against its original revision', async () => {
    const host = hostWith();
    const session = open(host);
    await session.ready;
    const save = vi.spyOn(host.documents, 'save').mockRejectedValueOnce(new Error('offline'));
    typeText(session, 'Oh ');
    try {
      await expect(session.flush()).resolves.toBe(false);
      expect(session.status.get()).toMatchObject({
        save: 'error',
        dirty: true,
        error: { kind: 'unavailable', message: 'offline' },
      });
      expect(await session.flush()).toBe(true);
      expect(save.mock.calls.map(([, { baseRevision }]) => baseRevision)).toEqual([
        'rev-1',
        'rev-1',
      ]);
      expect(await storedText(host)).toContain('HOh ello');
    } finally {
      session.close();
    }
  });

  it('DOCE-SESSION-1.2 shows nothing of a document the host refuses to load', async () => {
    const host = hostWith();
    const versions = vi.spyOn(host.versions ?? { list: () => undefined }, 'list');
    host.memory.failNext('documents.load', { kind: 'denied' });
    const session = open(host);
    expect(await session.ready).toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: { kind: 'denied' } });
    expect(session.document.get()).toBeNull();
    expect(versions).not.toHaveBeenCalled();
  });

  it('DOCE-SESSION-2.2 keeps editing while the host refuses every save, leaving the store as it was', async () => {
    const host = hostWith();
    const stored = await storedText(host);
    const session = open(host);
    await session.ready;
    host.memory.failNext('documents.save', { kind: 'denied' }, 3);
    typeText(session, 'Oh ');
    await session.save();
    expect(session.status.get()).toMatchObject({ save: 'error', error: { kind: 'denied' } });
    typeText(session, 'Ah ');
    await session.save();
    const document = shown(session);
    expect(document.capabilities.edit).toBe(true);
    expect(document.editingMode).toBe('edit');
    const { doc } = document.state;
    expect(doc.textBetween(0, doc.content.size)).toBe('HAh Oh ello');
    expect(session.hasUnsavedChanges()).toBe(true);
    expect(await storedText(host)).toBe(stored);
  });

  it('DOCE-SESSION-2.3 saves by itself after a pause in the changes', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const session = open(host, 500);
    await session.ready;
    typeText(session, 'Oh ');
    await vi.advanceTimersByTimeAsync(400);
    typeText(session, 'Ah ');
    await vi.advanceTimersByTimeAsync(400);
    expect(session.status.get().save).toBe('dirty');
    await vi.advanceTimersByTimeAsync(100);
    expect(session.status.get().save).toBe('saved');
    expect(await storedText(host)).toContain('HAh Oh ello');
  });

  it('DOCE-SESSION-2.4 never empties a stored document by itself', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const session = open(host, 100);
    await session.ready;
    session.update((state) =>
      state.apply(state.tr.delete(afterFirst(state) - 1, afterFirst(state) + 4)),
    );
    await vi.advanceTimersByTimeAsync(200);
    expect(await session.flush()).toBe(false);
    expect(await storedText(host)).toContain('Hello');
    await session.save();
    expect(await storedText(host)).not.toContain('Hello');
  });

  it('DOCE-SESSION-2.5 flushes what is unsaved at once', async () => {
    const host = hostWith();
    const session = open(host, 60_000);
    await session.ready;
    typeText(session, 'Oh ');
    expect(await session.flush()).toBe(true);
    expect(await storedText(host)).toContain('HOh ello');
  });
});

describe('unsaved-changes guard', () => {
  it('DOCE-SESSION-5.1 says whether changes are unsaved until they are kept', async () => {
    const session = open(hostWith(), 60_000);
    await session.ready;
    expect(session.hasUnsavedChanges()).toBe(false);
    typeText(session, 'Oh ');
    expect(session.hasUnsavedChanges()).toBe(true);
    await session.save();
    expect(session.hasUnsavedChanges()).toBe(false);
  });

  it('DOCE-SESSION-5.2 keeps its changes when the page is hidden or left', async () => {
    const host = hostWith();
    const events: ((event: LifecycleEvent) => void)[] = [];
    host.lifecycle = {
      subscribe: (listener) => {
        events.push(listener);
        return () => undefined;
      },
    };
    const session = open(host, 60_000);
    await session.ready;
    typeText(session, 'Oh ');
    for (const listener of events) listener('hidden');
    await vi.waitFor(async () => expect(await storedText(host)).toContain('HOh ello'));
    const commit = vi.fn();
    session.holdPendingEdits(commit);
    session.close();
    const committed = commit.mock.calls.length;
    typeText(session, 'Ah ');
    for (const listener of events) listener('leaving');
    expect(commit).toHaveBeenCalledTimes(committed);
    expect(await storedText(host)).not.toContain('Ah ');
  });
});
