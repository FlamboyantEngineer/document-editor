// Saves the host could not take are tried again by themselves (DOCE-SESSION-2.2).
import type { EditorState } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryHost, type MemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: 'Hi' }] },
      ],
    },
  ],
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

// A host whose next `count` saves are refused as `kind`, with a count of the saves asked for.
function refusingHost(kind: 'unavailable' | 'denied', count: number) {
  const host = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
  const save = vi.spyOn(host.documents, 'save');
  host.memory.failNext('documents.save', { kind }, count);
  return { host, save };
}

async function openTyped(host: MemoryHost) {
  const session = createDocumentSession({
    host,
    documentId: 'doc',
    mode: 'store',
    autosaveDelay: 1000,
  });
  await session.ready;
  typeText(session, '!');
  await vi.advanceTimersByTimeAsync(1000);
  return session;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a save the host could not take', () => {
  it('DOCE-SESSION-2.2 is tried again after a pause that doubles up to a minute', async () => {
    const { host, save } = refusingHost('unavailable', 7);
    const session = await openTyped(host);
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.status.get()).toMatchObject({ save: 'error', error: { kind: 'unavailable' } });
    const calls: number[] = [];
    for (const pause of [2000, 4000, 8000, 16_000, 32_000, 60_000]) {
      await vi.advanceTimersByTimeAsync(pause - 1);
      calls.push(save.mock.calls.length);
      await vi.advanceTimersByTimeAsync(1);
      calls.push(save.mock.calls.length);
    }
    expect(calls).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).toHaveBeenCalledTimes(8);
    expect(session.status.get()).toMatchObject({ save: 'saved', error: null, dirty: false });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(save).toHaveBeenCalledTimes(8);
    session.close();
  });

  it('DOCE-SESSION-2.2 is tried again at once when the page shows again', async () => {
    const { host, save } = refusingHost('unavailable', 1);
    const session = await openTyped(host);
    host.memory.emitLifecycle('visible');
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false });
    session.close();
  });

  it('DOCE-SESSION-2.2 starts its pause over after a new edit', async () => {
    const { host, save } = refusingHost('unavailable', 3);
    const session = await openTyped(host);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(2);
    typeText(session, '?');
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(4);
    expect(session.status.get()).toMatchObject({ save: 'saved', dirty: false });
    session.close();
  });

  it('DOCE-SESSION-2.2 waits for the writer when the host refuses it as denied', async () => {
    const { host, save } = refusingHost('denied', 1);
    const session = await openTyped(host);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(session.status.get()).toMatchObject({
      save: 'error',
      error: { kind: 'denied' },
      dirty: true,
    });
    session.close();
  });

  it('DOCE-SESSION-1.3 stops retrying once closed', async () => {
    const { host, save } = refusingHost('unavailable', 1);
    const session = await openTyped(host);
    session.close();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
