import type { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import type { EditorHost } from '../host/adapters.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { LifecycleEvent } from '../host/session-adapters.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';

// A document of one paragraph saying `text`.
const documentSaying = (text: string): DocumentFile => ({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
      ],
    },
  ],
});

const DOCUMENT = documentSaying('Hello');

const hostWith = () => createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });

// A session that saves only when asked, within the test.
const open = (host: EditorHost) =>
  createDocumentSession({
    host,
    documentId: 'doc',
    mode: 'store',
    autosaveDelay: 60_000,
    draftDelay: 100,
  });

const text = (session: DocumentSession) => {
  const doc = session.document.get()?.state.doc;
  return doc ? doc.textBetween(0, doc.content.size) : '';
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

const typeText = (session: DocumentSession, typed: string) =>
  session.update((state: EditorState) =>
    state.apply(state.tr.insertText(typed, afterFirst(state))),
  );

const keptDraft = async (host: EditorHost) => {
  const read = await host.drafts?.get('doc', 'store');
  return read?.ok ? read.value : null;
};

const storedJson = async (host: EditorHost) => {
  const loaded = await host.documents.load('doc');
  return loaded.ok ? JSON.stringify(loaded.value.content) : '';
};

// A session edited and then lost before it saved, as in a crash.
async function crashAfterTyping(host: EditorHost, typed: string) {
  const session = open(host);
  await session.ready;
  typeText(session, typed);
  await vi.advanceTimersByTimeAsync(150);
}

afterEach(() => {
  vi.useRealTimers();
});

// The newer save changed nothing the draft did: only a base tells the two apart.
async function restoreOverNewerSave(host: EditorHost, opened: EditorHost = host) {
  await crashAfterTyping(host, 'Oh ');
  const added = structuredClone(DOCUMENT);
  added.sections[0]?.content.push({
    type: 'paragraph',
    attrs: { id: 'a0000002' },
    content: [{ type: 'text', text: 'Bye' }],
  });
  await host.documents.save('doc', { content: added, baseRevision: 'rev-1' });
  const session = open(opened);
  await session.ready;
  expect(await session.restoreDraft()).toBe(true);
  await session.save();
  return session;
}

describe('store-mode drafts', () => {
  it('DOCE-SESSION-6.1 keeps unsaved content as a draft shortly after a change', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const session = open(host);
    await session.ready;
    typeText(session, 'Oh ');
    await vi.advanceTimersByTimeAsync(50);
    expect(await keptDraft(host)).toBeNull();
    await vi.advanceTimersByTimeAsync(100);
    expect(await keptDraft(host)).toMatchObject({ mode: 'store', baseRevision: 'rev-1' });
    expect(JSON.stringify(await keptDraft(host))).toContain('HOh ello');
  });

  it('DOCE-SESSION-6.1 keeps and restores a template pin changed without typing', async () => {
    vi.useFakeTimers();
    const pin = { id: 'letter', revision: 'rev-1' };
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      templates: [{ formatVersion: 1, id: pin.id, page: { size: 'US Letter' } }],
    });
    const session = open(host);
    await session.ready;
    expect(await session.setTemplate(pin)).toEqual({ ok: true, value: null });
    await vi.advanceTimersByTimeAsync(100);
    expect(await keptDraft(host)).toMatchObject({ mode: 'store', content: { template: pin } });

    session.close();
    const reopened = open(host);
    await reopened.ready;
    expect(await reopened.restoreDraft()).toBe(true);
    expect(reopened.document.get()?.pin).toEqual(pin);
    expect(text(reopened)).toBe('Hello');
    reopened.close();
  });

  it('DOCE-SESSION-6.5 keeps the stored pin when a pending restore is discarded', async () => {
    const pin = { id: 'letter' };
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      templates: [{ formatVersion: 1, id: pin.id }],
    });
    const templates = host.templates;
    if (!templates || !host.drafts) throw new Error('Missing adapters.');
    await host.drafts.put('doc', {
      mode: 'store',
      baseRevision: 'rev-1',
      savedAt: '2026-01-01',
      content: { ...DOCUMENT, template: pin },
    });
    const session = open(host);
    await session.ready;
    const loaded = await templates.load(pin.id);
    const held = deferred<typeof loaded>();
    vi.spyOn(templates, 'load').mockReturnValueOnce(held.promise);
    const restoring = session.restoreDraft();
    session.discardDraft();
    held.resolve(loaded);
    expect(await restoring).toBe(false);
    expect(session.document.get()?.pin).toBeNull();
    expect(session.hasUnsavedChanges()).toBe(false);
    session.close();
  });

  it('DOCE-SESSION-6.1 DOCE-SESSION-6.5 backs up current edits after discarding an older offer', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await host.drafts?.put('doc', {
      mode: 'store',
      baseRevision: 'rev-1',
      savedAt: '2026-01-01',
      content: documentSaying('Earlier draft'),
    });
    const session = open(host);
    try {
      expect(await session.ready).toBe(true);
      typeText(session, 'current ');
      await vi.advanceTimersByTimeAsync(100);
      expect(await keptDraft(host)).toMatchObject({ content: documentSaying('Earlier draft') });

      session.discardDraft();
      await vi.advanceTimersByTimeAsync(100);
      expect(session.draft.get()).toBeNull();
      const draft = await keptDraft(host);
      expect(draft).toMatchObject({ mode: 'store', baseRevision: 'rev-1' });
      expect(JSON.stringify(draft)).toContain('Hcurrent ello');
    } finally {
      session.close();
    }
  });

  it.each(['saved', 'local', 'local and saved'] as const)(
    'DOCE-SESSION-6.4 protects a %s edit made while the draft template loads',
    async (change) => {
      const pin = { id: 'letter' };
      const body = (text: string) => ({
        ...DOCUMENT,
        sections: [
          {
            content: [
              { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
            ],
          },
        ],
      });
      const host = createMemoryHost({
        documents: [{ id: 'doc', content: DOCUMENT }],
        templates: [{ formatVersion: 1, id: pin.id }],
      });
      const templates = host.templates;
      if (!templates || !host.drafts) throw new Error('Missing adapters.');
      await host.drafts.put('doc', {
        mode: 'store',
        baseRevision: 'rev-1',
        savedAt: '2026-01-01',
        content: { ...body('Draft'), template: pin },
      });
      const session = open(host);
      await session.ready;
      const loaded = await templates.load(pin.id);
      const held = deferred<typeof loaded>();
      vi.spyOn(templates, 'load').mockReturnValueOnce(held.promise);
      const restoring = session.restoreDraft();
      if (change === 'saved') {
        await host.documents.save('doc', { content: body('Remote'), baseRevision: 'rev-1' });
        await vi.waitFor(() => expect(text(session)).toBe('Remote'));
      } else {
        typeText(session, ' local');
        if (change === 'local and saved') expect(await session.save()).toBe(true);
      }
      held.resolve(loaded);
      if (change === 'saved') {
        expect(await restoring).toBe(true);
        expect(await session.flush()).toBe(false);
        expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
        expect(await storedJson(host)).toContain('Remote');
      } else {
        expect(await restoring).toBe(false);
        expect(session.document.get()?.pin).toBeNull();
        expect(text(session)).toContain(' local');
        expect(session.draft.get()).not.toBeNull();
        if (change === 'local and saved') expect(await storedJson(host)).toContain(' local');
      }
      session.close();
    },
  );

  it('DOCE-SESSION-6.2 publishes the draft body and pin together', async () => {
    const pin = { id: 'letter' };
    const host = createMemoryHost({
      documents: [{ id: 'doc', content: DOCUMENT }],
      templates: [{ formatVersion: 1, id: pin.id }],
    });
    const content = {
      ...DOCUMENT,
      template: pin,
      sections: [{ content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft' }] }] }],
    };
    await host.drafts?.put('doc', {
      mode: 'store',
      baseRevision: 'rev-1',
      savedAt: '2026-01-01',
      content,
    });
    const session = open(host);
    await session.ready;
    const updates: string[] = [];
    session.document.subscribe((shown) => {
      if (shown?.pin) updates.push(shown.state.doc.textContent);
    });
    expect(await session.restoreDraft()).toBe(true);
    expect(updates).toEqual(['Draft']);
    session.close();
  });

  it('DOCE-SESSION-1.3 leaves an outdated draft untouched when its history arrives after close', async () => {
    const host = hostWith();
    const versions = host.versions;
    if (!versions || !host.drafts) throw new Error('Missing adapters.');
    const content = {
      ...DOCUMENT,
      sections: [{ content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Draft' }] }] }],
    };
    await host.drafts.put('doc', {
      mode: 'store',
      baseRevision: 'old',
      savedAt: '2026-01-01',
      content,
    });
    const session = open(host);
    await session.ready;
    const held = deferred<Awaited<ReturnType<typeof versions.load>>>();
    vi.spyOn(versions, 'load').mockReturnValueOnce(held.promise);
    const restoring = session.restoreDraft();
    session.close();
    held.resolve({ ok: true, value: DOCUMENT });
    expect(await restoring).toBe(false);
    expect(text(session)).toBe('Hello');
    expect(await keptDraft(host)).toMatchObject({ baseRevision: 'old' });
  });

  it('DOCE-SESSION-6.1 DOCE-SESSION-6.6 keeps the latest draft when a prior write is slow', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const adapter = host.drafts;
    if (!adapter) throw new Error('The host has no drafts.');
    const put = adapter.put.bind(adapter);
    const held: (() => void)[] = [];
    const writes = vi.spyOn(adapter, 'put').mockImplementation(async (...args) => {
      if (held.length === 0)
        await new Promise<void>((resolve) => {
          held.push(resolve);
        });
      return put(...args);
    });
    const session = open(host);
    await session.ready;
    typeText(session, 'First ');
    await vi.advanceTimersByTimeAsync(100);
    expect(held).toHaveLength(1);
    typeText(session, 'Second ');
    host.memory.failNext('documents.save', { kind: 'unavailable' });
    host.memory.emitLifecycle('hidden');
    session.close();
    expect(writes).toHaveBeenCalledTimes(1);

    const reopened = open(host);
    held[0]?.();
    expect(await reopened.ready).toBe(true);
    expect(await reopened.restoreDraft()).toBe(true);
    expect(text(reopened)).toBe('HSecond First ello');
    reopened.close();
  });

  it('DOCE-SESSION-6.1 orders a lifecycle backup requested inside an earlier draft write', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const adapter = host.drafts;
    if (!adapter) throw new Error('The host has no drafts.');
    const session = open(host);
    expect(await session.ready).toBe(true);
    const slow = deferred<void>();
    const put = adapter.put.bind(adapter);
    const writes = vi.spyOn(adapter, 'put').mockImplementationOnce(async (...args) => {
      typeText(session, 'Latest ');
      host.memory.failNext('documents.save', { kind: 'denied' });
      host.memory.emitLifecycle('hidden');
      await slow.promise;
      return put(...args);
    });
    try {
      typeText(session, 'First ');
      await vi.advanceTimersByTimeAsync(100);
      expect(writes).toHaveBeenCalledTimes(1);
      slow.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(writes).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(await keptDraft(host))).toContain('HLatest First ello');
    } finally {
      slow.resolve();
      session.close();
    }
  });

  it('DOCE-SESSION-6.1 clears a pending draft after the document is saved', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const adapter = host.drafts;
    if (!adapter) throw new Error('The host has no drafts.');
    const put = adapter.put.bind(adapter);
    const held: (() => void)[] = [];
    vi.spyOn(adapter, 'put').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => {
        held.push(resolve);
      });
      return put(...args);
    });
    const clear = vi.spyOn(adapter, 'clear');
    const session = open(host);
    await session.ready;
    typeText(session, 'Draft ');
    await vi.advanceTimersByTimeAsync(100);
    expect(held).toHaveLength(1);
    await session.save();
    expect(clear).not.toHaveBeenCalled();
    session.close();

    const reopened = open(host);
    held[0]?.();
    expect(await reopened.ready).toBe(true);
    expect(clear).toHaveBeenCalledWith('doc', 'store');
    expect(reopened.draft.get()).toBeNull();
    expect(await keptDraft(host)).toBeNull();
    expect(text(reopened)).toBe('HDraft ello');
    reopened.close();
  });

  it('DOCE-SESSION-6.1 removes the draft once a save leaves nothing unsaved', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const session = open(host);
    await session.ready;
    typeText(session, 'Oh ');
    await vi.advanceTimersByTimeAsync(150);
    expect(await keptDraft(host)).not.toBeNull();
    await session.save();
    expect(await keptDraft(host)).toBeNull();
  });

  it('DOCE-SESSION-6.2 offers the draft after a crash and restores it as a change to save', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await crashAfterTyping(host, 'Oh ');
    const session = open(host);
    await session.ready;
    expect(text(session)).toBe('Hello');
    expect(session.draft.get()).toMatchObject({ outdated: false });
    expect(await session.restoreDraft()).toBe(true);
    expect(text(session)).toBe('HOh ello');
    expect(session.draft.get()).toBeNull();
    expect(session.status.get()).toMatchObject({ save: 'dirty', dirty: true });
    await session.save();
    expect(session.status.get().save).toBe('saved');
    expect(await keptDraft(host)).toBeNull();
  });

  it('DOCE-SESSION-6.2 keeps an offered draft while the reader edits before choosing', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await crashAfterTyping(host, 'Oh ');
    const session = open(host);
    await session.ready;
    typeText(session, 'Ah ');
    await vi.advanceTimersByTimeAsync(150);
    expect(JSON.stringify(await keptDraft(host))).toContain('HOh ello');
  });

  it('DOCE-SESSION-6.3 offers no draft the store already holds', async () => {
    const host = hostWith();
    await host.drafts?.put('doc', {
      mode: 'store',
      content: DOCUMENT,
      baseRevision: 'rev-1',
      savedAt: '2026-01-01T00:00:00.000Z',
    });
    const session = open(host);
    await session.ready;
    expect(session.draft.get()).toBeNull();
    expect(await keptDraft(host)).toBeNull();
  });

  it('DOCE-SESSION-6.4 merges a draft from an older revision into the newer save', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await crashAfterTyping(host, 'Oh ');
    const added: DocumentFile = {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            ...(DOCUMENT.sections[0]?.content ?? []),
            {
              type: 'paragraph',
              attrs: { id: 'a0000002' },
              content: [{ type: 'text', text: 'Bye' }],
            },
          ],
        },
      ],
    };
    await host.documents.save('doc', { content: added, baseRevision: 'rev-1' });
    const session = open(host);
    await session.ready;
    expect(session.draft.get()).toMatchObject({ outdated: true });
    expect(await session.restoreDraft()).toBe(true);
    expect(text(session)).toContain('Bye');
    expect(await session.save()).toBe(true);
    expect(session.conflicts.get()).toEqual([]);
    expect(session.hasUnsavedChanges()).toBe(false);
    const stored = await storedJson(host);
    expect(stored).toContain('HOh ello');
    expect(stored).toContain('Bye');
  });

  it('DOCE-SESSION-6.4 leaves a block both changed for the reader to settle', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await crashAfterTyping(host, 'Oh ');
    const changed = documentSaying('Hello there');
    await host.documents.save('doc', { content: changed, baseRevision: 'rev-1' });
    const session = open(host);
    await session.ready;
    await session.restoreDraft();
    await session.save();
    expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
    expect(await storedJson(host)).not.toContain('HOh ello');
  });

  it('DOCE-SESSION-6.4 asks before a draft overwrites a newer save when the host keeps no versions', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    const { versions: _versions, ...withoutVersions } = host;
    const session = await restoreOverNewerSave(host, withoutVersions);
    expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
    expect(await session.flush()).toBe(false);
    expect(await storedJson(host)).toContain('Bye');
    await session.resolveConflict('a0000001', 'mine');
    expect(await session.flush()).toBe(true);
    const stored = await storedJson(host);
    expect(stored).toContain('HOh ello');
    expect(stored).toContain('Bye');
  });

  it('DOCE-SESSION-6.4 asks before a draft overwrites a newer save when its revision does not load', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    host.memory.failNext('versions.load', { kind: 'unavailable' });
    const session = await restoreOverNewerSave(host);
    expect(session.conflicts.get()).toMatchObject([{ id: 'a0000001' }]);
    const stored = await storedJson(host);
    expect(stored).toContain('Bye');
    expect(stored).not.toContain('HOh ello');
  });

  it('DOCE-SESSION-6.5 discards the offered draft', async () => {
    vi.useFakeTimers();
    const host = hostWith();
    await crashAfterTyping(host, 'Oh ');
    const session = open(host);
    await session.ready;
    session.discardDraft();
    expect(session.draft.get()).toBeNull();
    expect(text(session)).toBe('Hello');
    expect(await keptDraft(host)).toBeNull();
    expect(await session.restoreDraft()).toBe(false);
  });

  it('DOCE-SESSION-6.6 keeps the draft at once when the page is hidden or left', async () => {
    const host = hostWith();
    const listeners: ((event: LifecycleEvent) => void)[] = [];
    host.lifecycle = {
      subscribe: (listener) => {
        listeners.push(listener);
        return () => undefined;
      },
    };
    host.memory.failNext('documents.save', { kind: 'unavailable' });
    const session = createDocumentSession({
      host,
      documentId: 'doc',
      mode: 'store',
      autosaveDelay: 60_000,
      draftDelay: 60_000,
    });
    await session.ready;
    typeText(session, 'Oh ');
    for (const listener of listeners) listener('leaving');
    expect(JSON.stringify(await keptDraft(host))).toContain('HOh ello');
    await vi.waitFor(() => expect(session.status.get().save).toBe('error'));
    expect(await keptDraft(host)).not.toBeNull();
  });
});
