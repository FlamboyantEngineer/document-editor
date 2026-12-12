import { type EditorState, Plugin } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { deferred } from '../../test/deferred.js';
import type { DocumentVersion, EditorHost } from '../host/adapters.js';
import { FULL_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import type { TemplateFile } from '../model/format/template-format.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { groupVersions } from './version-groups.js';
import { createDocumentVersions, type DocumentVersions } from './versions.js';

const paragraph = (text: string): DocumentFile => ({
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

const TEMPLATE: TemplateFile = {
  formatVersion: BASE_TEMPLATE.formatVersion,
  id: 'report',
  name: 'Report',
};

const version = (sequence: number, label: string | null = null): DocumentVersion => ({
  revision: `rev-${String(sequence)}`,
  sequence,
  savedAt: '2026-01-01T00:00:00.000Z',
  author: null,
  label,
});

const textOf = (state: EditorState) => state.doc.textContent;

const settle = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

async function openWithVersions(host: EditorHost = hostWith()) {
  const session = createDocumentSession({
    host,
    documentId: 'doc',
    mode: 'store',
    autosaveDelay: 0,
  });
  await session.ready;
  const versions = createDocumentVersions<string>({ host, session });
  await settle();
  return { host, session, versions };
}

function hostWith() {
  return createMemoryHost({ documents: [{ id: 'doc', content: paragraph('First') }] });
}

// Types after the first character of the document's text.
function typeText(session: DocumentSession, text: string) {
  session.update((state: EditorState) => {
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at < 0 && node.isText) at = pos + 1;
      return at < 0;
    });
    return state.apply(state.tr.insertText(text, at));
  });
}

const labels = (versions: DocumentVersions<string>) =>
  versions.list.get().versions.map(({ label }) => label);

describe('groupVersions', () => {
  it('DOCE-VERSIONS-4.2 folds automatic versions under the named version after them', () => {
    const groups = groupVersions([
      version(6),
      version(5, 'Final'),
      version(4),
      version(3),
      version(2, 'Draft'),
      version(1),
    ]);
    expect(
      groups.map((group) => [group.version.revision, group.folded.map((each) => each.revision)]),
    ).toEqual([
      ['rev-6', []],
      ['rev-5', ['rev-4', 'rev-3']],
      ['rev-2', ['rev-1']],
    ]);
    expect(groupVersions([version(2), version(1)]).map((group) => group.folded)).toEqual([[], []]);
  });
});

describe('createDocumentVersions', () => {
  it('DOCE-VERSIONS-4.1 lists the versions and follows their changes until closed', async () => {
    const { host, versions } = await openWithVersions();
    expect(versions.list.get()).toMatchObject({
      status: 'ready',
      versions: [{ revision: 'rev-1' }],
    });
    await host.documents.save('doc', { content: paragraph('Second'), baseRevision: 'rev-1' });
    await settle();
    expect(versions.list.get().versions.map(({ revision }) => revision)).toEqual([
      'rev-2',
      'rev-1',
    ]);
    versions.close();
    await host.documents.save('doc', { content: paragraph('Third'), baseRevision: 'rev-2' });
    await settle();
    expect(versions.list.get().versions).toHaveLength(2);
  });

  it('DOCE-VERSIONS-5.1 releases a suspended session when a comparison snapshot rejects', async () => {
    const { host, session, versions } = await openWithVersions();
    if (!host.versions?.loadSnapshot) throw new Error('Missing snapshots.');
    await host.documents.save('doc', { content: paragraph('Second'), baseRevision: 'rev-1' });
    await versions.refreshVersions();
    const load = host.versions.loadSnapshot.bind(host.versions);
    vi.spyOn(host.versions, 'loadSnapshot').mockImplementation((...args) =>
      args[1] === 'rev-1' ? Promise.reject(new Error('Snapshot offline')) : load(...args),
    );
    const resume = vi.spyOn(session, 'resume');
    await expect(
      versions.viewVersion('rev-2', { compareWith: 'rev-1', returnTo: 'edit' }),
    ).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unavailable', message: 'Snapshot offline' },
    });
    expect(resume).toHaveBeenCalledOnce();
    expect(versions.view.get()).toBeNull();
    await expect(versions.viewVersion('rev-2', { returnTo: 'edit' })).resolves.toMatchObject({
      ok: true,
    });
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-5.1 cancels a pending snapshot on close and releases its own suspension once', async () => {
    const { host, session, versions } = await openWithVersions();
    if (!host.versions?.loadSnapshot) throw new Error('Missing snapshots.');
    const result = await host.versions.loadSnapshot('doc', 'rev-1');
    const held = deferred<typeof result>();
    const started = deferred<void>();
    let signal: AbortSignal | undefined;
    vi.spyOn(host.versions, 'loadSnapshot').mockImplementationOnce((_doc, _revision, supplied) => {
      signal = supplied?.signal;
      started.resolve();
      return held.promise;
    });
    const resume = vi.spyOn(session, 'resume');
    const opening = versions.viewVersion('rev-1', { returnTo: 'edit' });
    await started.promise;
    versions.close();
    versions.close();
    held.resolve(result);
    await opening;
    expect(versions.view.get()).toBeNull();
    expect(signal?.aborted).toBe(true);
    expect(resume).toHaveBeenCalledOnce();
    session.close();
  });

  it('DOCE-VERSIONS-4.5 leaves live edits alone when the fallback restore cannot flush', async () => {
    const memory = hostWith();
    if (!memory.versions) throw new Error('Missing versions.');
    const { restore: _, ...store } = memory.versions;
    const { session, versions } = await openWithVersions({ ...memory, versions: store });
    typeText(session, 'X');
    vi.spyOn(session, 'flush').mockResolvedValueOnce(false);
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({ ok: false });
    expect(session.document.get()?.state.doc.textContent).toBe('FXirst');
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.5 reports an unsaved fallback restore after a concurrent save merges cleanly', async () => {
    const memory = hostWith();
    const { load, save } = memory.documents;
    await save('doc', { content: paragraph('Current'), baseRevision: 'rev-1' });
    // Without a document subscription, the session first sees the new metadata at save time.
    const { session, versions } = await openWithVersions({ ...memory, documents: { load, save } });
    try {
      await save('doc', {
        content: { ...paragraph('Current'), language: 'en' },
        baseRevision: 'rev-2',
      });
      await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({
        ok: false,
        error: { kind: 'unavailable' },
      });
      expect(session.document.get()?.state.doc.textContent).toBe('First');
      expect(session.hasUnsavedChanges()).toBe(true);
      expect(await session.save()).toBe(true);
      expect(await load('doc')).toMatchObject({
        value: { content: { ...paragraph('First'), language: 'en' } },
      });
    } finally {
      versions.close();
      session.close();
    }
  });

  it('DOCE-VERSIONS-4.5 reports a filtered fallback restore and preserves the saved document', async () => {
    const memory = hostWith();
    if (!memory.versions) throw new Error('Missing versions.');
    const { restore: _, ...store } = memory.versions;
    const { session, versions } = await openWithVersions({ ...memory, versions: store });
    typeText(session, 'X');
    await session.save();
    session.update((state) =>
      state.reconfigure({
        plugins: [
          ...state.plugins,
          new Plugin({ filterTransaction: (change) => !change.docChanged }),
        ],
      }),
    );
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({ ok: false });
    const stored = await memory.documents.load('doc');
    expect(stored.ok && stored.value.revision).toBe('rev-2');
    expect(session.document.get()?.state.doc.textContent).toBe('FXirst');
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.3 reports a rejected preparation hook before creating a version', async () => {
    const { host, session, versions } = await openWithVersions();
    versions.close();
    const history = createDocumentVersions({
      host,
      session,
      beforeVersion: () => Promise.reject(new Error('Draft hook failed')),
    });
    await expect(history.saveVersion('Final')).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unavailable', message: 'Draft hook failed' },
    });
    expect(history.list.get().versions).toHaveLength(1);
    history.close();
    session.close();
  });

  it.each(['create', 'rename', 'restore'] as const)(
    'DOCE-VERSIONS-4.1 reports a rejected %s operation as unavailable',
    async (operation) => {
      const { host, session, versions } = await openWithVersions();
      if (!host.versions) throw new Error('Missing versions.');
      vi.spyOn(host.versions, operation).mockRejectedValueOnce(new Error('History offline'));
      const result =
        operation === 'create'
          ? versions.saveVersion('Final')
          : operation === 'rename'
            ? versions.renameVersion('rev-1', 'First')
            : versions.restoreVersion('rev-1');
      await expect(result).resolves.toMatchObject({
        ok: false,
        error: { kind: 'unavailable', message: 'History offline' },
      });
      versions.close();
      session.close();
    },
  );

  it('DOCE-VERSIONS-4.5 invokes the restore service on its adapter', async () => {
    const { host, session, versions } = await openWithVersions();
    const store = host.versions;
    const restore = store?.restore;
    if (!store || !restore) throw new Error('Missing versions.');
    vi.spyOn(store, 'restore').mockImplementation(function (this: typeof store, ...args) {
      expect(this).toBe(store);
      return restore.call(this, ...args);
    });
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({ ok: true });
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.1 keeps a newer listing when an older request finishes last', async () => {
    const { host, versions } = await openWithVersions();
    const store = host.versions;
    if (!store) throw new Error('The host should keep versions.');
    const earlier = await store.list('doc');
    const pending = deferred<typeof earlier>();
    vi.spyOn(store, 'list').mockReturnValueOnce(pending.promise);
    const refresh = versions.refreshVersions();
    await host.documents.save('doc', { content: paragraph('Second'), baseRevision: 'rev-1' });
    await vi.waitFor(() => expect(versions.list.get().versions[0]?.revision).toBe('rev-2'));
    pending.resolve(earlier);
    await refresh;
    expect(versions.list.get().versions.map(({ revision }) => revision)).toEqual([
      'rev-2',
      'rev-1',
    ]);
    versions.close();
  });

  it('DOCE-VERSIONS-4.1 retains its last history after a rejected listing and recovers', async () => {
    const { host, versions, session } = await openWithVersions();
    if (!host.versions) throw new Error('Missing versions.');
    const previous = versions.list.get().versions;
    vi.spyOn(host.versions, 'list').mockRejectedValueOnce(new Error('offline'));
    await expect(versions.refreshVersions()).resolves.toBeUndefined();
    expect(versions.list.get()).toMatchObject({
      status: 'failed',
      versions: previous,
      error: { kind: 'unavailable', message: 'offline' },
    });
    await versions.refreshVersions();
    expect(versions.list.get()).toMatchObject({ status: 'ready', versions: previous, error: null });
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.7 waits for history access, clears a revoked view and lists again on a new grant', async () => {
    const host = hostWith();
    if (!host.versions) throw new Error('Missing versions.');
    const list = vi.spyOn(host.versions, 'list');
    const noHistory = { ...FULL_CAPABILITIES, history: false };
    host.memory.setCapabilities(noHistory);
    const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
    const versions = createDocumentVersions({ host, session });
    try {
      expect(versions.list.get().status).toBe('loading');
      expect(await session.ready).toBe(true);
      expect(list).not.toHaveBeenCalled();
      expect(versions.list.get()).toMatchObject({ status: 'failed', error: { kind: 'denied' } });

      host.memory.setCapabilities(FULL_CAPABILITIES);
      await vi.waitFor(() => expect(versions.list.get().versions).toHaveLength(1));
      expect((await versions.viewVersion('rev-1', { returnTo: null })).ok).toBe(true);
      host.memory.setCapabilities(noHistory);
      expect(versions.view.get()).toBeNull();
      expect(versions.list.get()).toMatchObject({
        status: 'failed',
        versions: [],
        groups: [],
        error: { kind: 'denied' },
      });
      await host.documents.save('doc', { content: paragraph('Next'), baseRevision: 'rev-1' });
      host.memory.setCapabilities(FULL_CAPABILITIES);
      await vi.waitFor(() => expect(versions.list.get().versions).toHaveLength(2));
      expect(versions.view.get()).toBeNull();
    } finally {
      versions.close();
      session.close();
    }
  });

  it.each(['list', 'view'] as const)(
    'DOCE-VERSIONS-4.7 rechecks history before showing a pending %s',
    async (operation) => {
      const host = hostWith();
      const { session, versions } = await openWithVersions(host);
      const store = host.versions;
      if (!store?.loadSnapshot) throw new Error('Missing snapshots.');
      const held = deferred<void>();
      const started = deferred<void>();
      const finish = async <T>(value: Promise<T>) => {
        started.resolve();
        await held.promise;
        return value;
      };
      const list = store.list.bind(store);
      const load = store.loadSnapshot.bind(store);
      vi.spyOn(store, 'list').mockImplementation((...args) => finish(list(...args)));
      vi.spyOn(store, 'loadSnapshot').mockImplementation((...args) => finish(load(...args)));
      const pending =
        operation === 'list'
          ? versions.refreshVersions()
          : versions.viewVersion('rev-1', { returnTo: 'edit' });
      await started.promise;
      host.memory.setCapabilities({ ...FULL_CAPABILITIES, history: false });
      held.resolve();
      const result = await pending;
      if (operation === 'list')
        expect(versions.list.get()).toMatchObject({ status: 'failed', error: { kind: 'denied' } });
      else {
        expect(result).toMatchObject({ ok: false, error: { kind: 'denied' } });
        expect(versions.view.get()).toBeNull();
      }
      versions.close();
      session.close();
    },
  );

  it('DOCE-VERSIONS-4.7 rechecks the save grant after the version hook', async () => {
    const host = hostWith();
    const { session } = await openWithVersions(host);
    const held = deferred<void>();
    const started = deferred<void>();
    const beforeVersion = async (version: { content: DocumentFile; label: string | null }) => {
      started.resolve();
      await held.promise;
      return version;
    };
    const versions = createDocumentVersions({ host, session, beforeVersion });
    if (!host.versions?.create) throw new Error('Missing versions.');
    const write = vi.spyOn(host.versions, 'create');
    const saving = versions.saveVersion('Final');
    await started.promise;
    host.memory.setCapabilities({ ...FULL_CAPABILITIES, saveVersion: false });
    held.resolve();
    expect(await saving).toMatchObject({ error: { kind: 'denied' } });
    expect(write).not.toHaveBeenCalled();
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.7 rechecks the edit grant after flushing a restore', async () => {
    const host = hostWith();
    const { session, versions } = await openWithVersions(host);
    if (!host.versions?.restore) throw new Error('Missing versions.');
    const restore = vi.spyOn(host.versions, 'restore');
    const started = deferred<void>();
    const held = deferred<boolean>();
    vi.spyOn(session, 'flush').mockImplementationOnce(() => {
      started.resolve();
      return held.promise;
    });
    const restoring = versions.restoreVersion('rev-1');
    await started.promise;
    host.memory.setCapabilities({ ...FULL_CAPABILITIES, edit: false });
    held.resolve(true);
    expect(await restoring).toMatchObject({ error: { kind: 'denied' } });
    expect(restore).not.toHaveBeenCalled();
    versions.close();
    session.close();
  });

  it('DOCE-VERSIONS-4.1 reports a list that fails', async () => {
    const host = hostWith();
    host.memory.failNext('versions.list', { kind: 'unavailable', message: 'Offline' });
    const { versions } = await openWithVersions(host);
    expect(versions.list.get()).toMatchObject({ status: 'failed', error: { message: 'Offline' } });
  });

  it('DOCE-VERSIONS-4.3 keeps the changes, then names the saved state as a version', async () => {
    const { host, session, versions } = await openWithVersions();
    typeText(session, 'X');
    const saved = await versions.saveVersion('Reviewed');
    expect(saved).toMatchObject({ ok: true, value: { revision: 'rev-2', label: 'Reviewed' } });
    expect(labels(versions)).toEqual(['Reviewed', null]);
    // The session still saves against the latest revision.
    typeText(session, 'Y');
    await session.save();
    expect(session.status.get().error).toBeNull();
    const loaded = await host.documents.load('doc');
    expect(loaded.ok && loaded.value.revision).toBe('rev-3');
  });

  it('DOCE-VERSIONS-4.3 lets the hook change or cancel a version', async () => {
    const host = hostWith();
    const session = createDocumentSession({ host, documentId: 'doc', mode: 'store' });
    await session.ready;
    const beforeVersion = vi.fn((made: { content: DocumentFile; label: string | null }) =>
      made.label === 'Skip' ? null : { ...made, label: `${made.label ?? ''} (checked)` },
    );
    const versions = createDocumentVersions({ host, session, beforeVersion });
    await expect(versions.saveVersion('Skip')).resolves.toMatchObject({ ok: false });
    await expect(versions.saveVersion('Final')).resolves.toMatchObject({
      value: { label: 'Final (checked)' },
    });
    expect(beforeVersion).toHaveBeenCalledTimes(2);
  });

  it('DOCE-VERSIONS-4.4 renames a version', async () => {
    const { versions } = await openWithVersions();
    await versions.renameVersion('rev-1', 'Start');
    expect(labels(versions)).toEqual(['Start']);
    await versions.renameVersion('rev-1', null);
    expect(labels(versions)).toEqual([null]);
  });

  it('DOCE-VERSIONS-4.5 restores through the host, and the session takes the new state in', async () => {
    const host = createMemoryHost({
      templates: [TEMPLATE],
      documents: [{ id: 'doc', content: { ...paragraph('First'), template: { id: 'report' } } }],
    });
    const { session, versions } = await openWithVersions(host);
    typeText(session, 'X');
    await session.setTemplate(null);
    await session.save();
    typeText(session, 'Y');
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({ ok: true });
    await vi.waitFor(() => {
      const shown = session.document.get();
      expect(shown && textOf(shown.state)).toBe('First');
      expect(shown?.pin).toEqual({ id: 'report' });
    });
    // The reader's unsaved change was kept before the restore, which supersedes it.
    const stored = await host.versions?.list('doc');
    expect(stored?.ok && stored.value.map(({ revision }) => revision)).toEqual([
      'rev-4',
      'rev-3',
      'rev-2',
      'rev-1',
    ]);
    typeText(session, 'Z');
    await session.save();
    expect(session.status.get().error).toBeNull();
  });

  it('DOCE-VERSIONS-4.5 restores as an edit, with its template, without a host restore', async () => {
    const memory = createMemoryHost({
      templates: [TEMPLATE],
      documents: [
        {
          id: 'doc',
          content: {
            ...paragraph('First'),
            template: { id: 'report' },
            language: 'fr',
            direction: 'rtl',
            values: { title: 'Premier' },
          },
        },
      ],
    });
    if (!memory.versions) throw new Error('The in-memory host keeps versions.');
    const { restore: _, ...versionStore } = memory.versions;
    const host = { ...memory, versions: versionStore };
    const { session, versions } = await openWithVersions(host);
    typeText(session, 'X');
    await session.setTemplate(null);
    session.update((state) =>
      state.apply(
        state.tr
          .setDocAttribute('language', 'en')
          .setDocAttribute('direction', null)
          .setDocAttribute('values', null),
      ),
    );
    await session.save();
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({ ok: true });
    const shown = session.document.get();
    expect(shown && textOf(shown.state)).toBe('First');
    expect(shown?.pin).toEqual({ id: 'report' });
    const loaded = await host.documents.load('doc');
    expect(loaded.ok && loaded.value.content).toMatchObject({
      template: { id: 'report' },
      language: 'fr',
      direction: 'rtl',
      values: { title: 'Premier' },
    });
  });

  it('DOCE-VERSIONS-4.7 refuses what the session’s capabilities do not allow', async () => {
    const host = hostWith();
    host.memory.setCapabilities({ ...FULL_CAPABILITIES, saveVersion: false, edit: false });
    const { versions } = await openWithVersions(host);
    await expect(versions.saveVersion('Final')).resolves.toMatchObject({
      error: { kind: 'denied' },
    });
    await expect(versions.renameVersion('rev-1', 'Start')).resolves.toMatchObject({
      error: { kind: 'denied' },
    });
    await expect(versions.restoreVersion('rev-1')).resolves.toMatchObject({
      error: { kind: 'denied' },
    });
    host.memory.setCapabilities({ ...FULL_CAPABILITIES, history: false });
    await settle();
    await versions.refreshVersions();
    expect(versions.list.get()).toMatchObject({ status: 'failed', error: { kind: 'denied' } });
    await expect(versions.viewVersion('rev-1', { returnTo: 'x' })).resolves.toMatchObject({
      error: { kind: 'denied' },
    });
  });

  it('DOCE-VERSIONS-5.1 shows a version with the template it pins, read-only, until return', async () => {
    const host = createMemoryHost({
      templates: [TEMPLATE],
      documents: [{ id: 'doc', content: { ...paragraph('First'), template: { id: 'report' } } }],
    });
    const { session, versions } = await openWithVersions(host);
    await session.setTemplate(null);
    typeText(session, 'X');
    await session.save();
    await versions.refreshVersions();
    const shown = await versions.viewVersion('rev-1', { returnTo: 'suggesting, markup all' });
    expect(shown.ok).toBe(true);
    const view = versions.view.get();
    expect(view && textOf(view.version.state)).toBe('First');
    expect(view?.version.pin).toEqual({ id: 'report' });
    expect(view?.version.template.id).toBe('report');
    versions.updateView((state) => state.apply(state.tr.setMeta('look', true)));
    expect(versions.view.get()?.version.state).not.toBe(view?.version.state);
    expect(versions.returnFromView()).toBe('suggesting, markup all');
    expect(versions.view.get()).toBeNull();
    expect(versions.returnFromView()).toBeNull();
  });

  it('DOCE-VERSIONS-5.1 shows only the version picked last, and none read after a return', async () => {
    const { host, session, versions } = await openWithVersions();
    typeText(session, 'X');
    await session.save();
    typeText(session, 'Y');
    await session.save();
    await versions.refreshVersions();
    const store = host.versions;
    if (!store) throw new Error('no versions');
    const load = store.loadSnapshot?.bind(store);
    if (!load) throw new Error('No snapshots.');
    const held: (() => void)[] = [];
    vi.spyOn(store, 'loadSnapshot').mockImplementation(
      (...args) =>
        new Promise((resolve) => {
          held.push(() => void load(...args).then(resolve));
        }),
    );
    const first = versions.viewVersion('rev-1', { returnTo: 'edit' });
    const second = versions.viewVersion('rev-2', { returnTo: 'edit' });
    // Each view first keeps what the live document has unsaved, then reads its version.
    await vi.waitFor(() => expect(held).toHaveLength(2));
    held[1]?.();
    await second;
    held[0]?.();
    await first;
    expect(String(versions.view.get()?.version.state.doc.textContent)).toBe('FXirst');
    // Picked, then gone back from before it was read: it does not show.
    versions.returnFromView();
    const late = versions.viewVersion('rev-1', { returnTo: 'edit' });
    expect(versions.returnFromView()).toBeNull();
    await vi.waitFor(() => expect(held).toHaveLength(3));
    held[2]?.();
    await late;
    expect(versions.view.get()).toBeNull();
  });

  it('DOCE-VERSIONS-5.2 DOCE-VERSIONS-5.3 compares two versions and keeps the first return', async () => {
    const { host, versions } = await openWithVersions();
    await host.documents.save('doc', { content: paragraph('Second'), baseRevision: 'rev-1' });
    await settle();
    await versions.viewVersion('rev-1', { returnTo: 'before' });
    await versions.viewVersion('rev-2', { returnTo: 'during', compareWith: 'rev-1' });
    const view = versions.view.get();
    expect(view && textOf(view.version.state)).toBe('Second');
    expect(view?.previous && textOf(view.previous.state)).toBe('First');
    expect(versions.returnFromView()).toBe('before');
    await expect(versions.viewVersion('rev-9', { returnTo: 'x' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'not-found' },
    });
  });
});
