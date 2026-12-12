// A draft the host cannot keep is told: in the session's status and once through the host's
// feedback (DOCE-SESSION-6.11).
import type { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import type { EditorHost } from '../host/adapters.js';
import { createMemoryHost, type MemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { createRoomSession } from './room-session.js';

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

// The host's feedback, recording what it was told.
function withFeedback(host: MemoryHost) {
  const told: string[] = [];
  const feedback: EditorHost['feedback'] = { notify: ({ text }) => told.push(text) };
  return { host: { ...host, feedback }, told };
}

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];
const views: EditorView[] = [];

afterEach(async () => {
  vi.useRealTimers();
  for (const view of views.splice(0)) view.destroy();
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

describe('drafts the host cannot keep', () => {
  it('DOCE-SESSION-6.11 tells a store-mode draft the host refuses, once, and a kept one after', async () => {
    vi.useFakeTimers();
    const memory = createMemoryHost({ documents: [{ id: 'doc', content: DOCUMENT }] });
    memory.memory.failNext('drafts.put', { kind: 'unavailable', message: 'quota' }, 2);
    const { host, told } = withFeedback(memory);
    const session = createDocumentSession({
      host,
      documentId: 'doc',
      mode: 'store',
      autosaveDelay: 60_000,
      draftDelay: 10,
      labels: { draftNotKept: 'No draft kept.' },
    });
    sessions.push(session);
    await session.ready;
    expect(session.status.get().draft).toBeNull();
    typeText(session, 'a');
    await vi.advanceTimersByTimeAsync(10);
    expect(session.status.get()).toMatchObject({ save: 'dirty', draft: 'failed' });
    typeText(session, 'b');
    await vi.advanceTimersByTimeAsync(10);
    expect(session.status.get().draft).toBe('failed');
    expect(told).toEqual(['No draft kept.']);
    typeText(session, 'c');
    await vi.advanceTimersByTimeAsync(10);
    expect(session.status.get().draft).toBe('kept');
    expect(await session.flush()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.status.get()).toMatchObject({ save: 'saved', draft: null });
    expect(told).toEqual(['No draft kept.']);
  });

  it('DOCE-SESSION-6.11 tells a room draft the host refuses', async () => {
    rooms = createSessionRooms({ documents: [{ id: 'doc', content: DOCUMENT }] });
    const memory = createMemoryHost({ person: { id: 'ada', name: 'Ada' } });
    memory.memory.failNext('drafts.put', { kind: 'unavailable' }, 100);
    const { host, told } = withFeedback(memory);
    const session = createRoomSession({
      host: { ...host, collaboration: rooms.adapter('ada') },
      documentId: 'doc',
    });
    sessions.push(session);
    expect(await session.ready).toBe(true);
    const shown = session.document.get();
    if (!shown) throw new Error('The session has no document.');
    const view: EditorView = new EditorView(document.createElement('div'), {
      state: shown.state,
      dispatchTransaction: (tr) => {
        const next = view.state.apply(tr);
        view.updateState(next);
        session.update(next);
      },
    });
    views.push(view);
    view.dispatch(view.state.tr.insertText('x', afterFirst(view.state)));
    memory.memory.emitLifecycle('hidden');
    await vi.waitFor(() => expect(session.status.get().draft).toBe('failed'), 5000);
    expect(told).toHaveLength(1);
  });
});
