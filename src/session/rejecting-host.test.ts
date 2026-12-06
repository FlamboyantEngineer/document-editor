// A host whose adapters reject, as a fetch does when the network is down: the session reads each
// rejection as an unavailable host and never rejects itself (DOCE-SESSION-1.2, DOCE-SESSION-2.2).
import type { EditorState } from 'prosemirror-state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorHost } from '../host/adapters.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { createDocumentVersions } from './versions.js';

const paragraph = { type: 'paragraph', attrs: { id: 'a0000001' } };
const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    { name: null, content: [{ ...paragraph, content: [{ type: 'text', text: 'Hello' }] }] },
  ],
};

const NETWORK_DOWN = { kind: 'unavailable', message: 'network down' };
const networkDown = () => Promise.reject(new Error('network down'));

const open = (host: EditorHost) =>
  createDocumentSession({ host, documentId: 'doc', mode: 'store', autosaveDelay: 1000 });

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

// Counts the rejections nobody handled while `run` runs and a turn after it.
async function unhandledDuring(run: () => Promise<void>) {
  let unhandled = 0;
  const collect = () => {
    unhandled += 1;
  };
  process.on('unhandledRejection', collect);
  try {
    await run();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  } finally {
    process.off('unhandledRejection', collect);
  }
  return unhandled;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a session over a host whose adapters reject', () => {
  it('DOCE-SESSION-1.2 fails the load when the document store rejects', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    vi.spyOn(host.documents, 'load').mockImplementation(networkDown);
    const session = open(host);
    await expect(session.ready).resolves.toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: NETWORK_DOWN });
    expect(session.document.get()).toBeNull();
  });

  it('DOCE-SESSION-1.2 fails the load when the pinned template source rejects', async () => {
    const pinned = { ...DOCUMENT, template: { id: 'letter', revision: 'r1' } };
    const host = createMemoryHost({ documents: [{ id: 'doc', content: pinned }] });
    const templates = host.templates;
    if (!templates) throw new Error('The memory host keeps templates.');
    vi.spyOn(templates, 'load').mockImplementation(networkDown);
    const session = open(host);
    await expect(session.ready).resolves.toBe(false);
    expect(session.status.get()).toMatchObject({ load: 'failed', error: NETWORK_DOWN });
  });

  it('DOCE-SESSION-1.1 opens without a draft when the drafts adapter rejects', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const drafts = host.drafts;
    if (!drafts) throw new Error('The memory host keeps drafts.');
    vi.spyOn(drafts, 'get').mockImplementation(networkDown);
    const session = open(host);
    await expect(session.ready).resolves.toBe(true);
    expect(session.draft.get()).toBeNull();
    session.close();
  });

  it('DOCE-SESSION-2.2 keeps a conflicting save to retry when reloading the stored document rejects', async () => {
    vi.useFakeTimers();
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    vi.spyOn(host.documents, 'save').mockResolvedValue({ ok: false, error: { kind: 'conflict' } });
    vi.spyOn(host.documents, 'load').mockImplementation(networkDown);
    const unhandled = await unhandledDuring(async () => {
      typeText(session, 'Oh ');
      await vi.advanceTimersByTimeAsync(1500);
      vi.useRealTimers();
      await expect(session.save()).resolves.toBeUndefined();
      await expect(session.flush()).resolves.toBe(false);
    });
    expect(unhandled).toBe(0);
    expect(session.status.get()).toMatchObject({ save: 'error', dirty: true });
    expect(session.hasUnsavedChanges()).toBe(true);
    session.close();
  });

  it('DOCE-VERSIONS-4.1 reports a version whose baseline load rejects as unavailable', async () => {
    const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const session = open(host);
    await session.ready;
    const versions = createDocumentVersions({ host, session });
    vi.spyOn(host.documents, 'load').mockImplementation(networkDown);
    await expect(versions.saveVersion('Final')).resolves.toMatchObject({
      ok: false,
      error: NETWORK_DOWN,
    });
    versions.close();
    session.close();
  });
});
