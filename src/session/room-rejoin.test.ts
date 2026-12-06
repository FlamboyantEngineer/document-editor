// A room session after the room cut the reader off for a change outside their rights: the status
// says so, nothing reconnects by itself, and saving opens the room again (DOCE-SESSION-3.12).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { readContent } from '../collab/delta.js';
import { createRoomChangeGuard } from '../collab/room-change-guard.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import {
  createDocumentSession,
  type DocumentSession,
  type RoomReloadNotice,
} from './document-session.js';

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'Intro' }],
        },
      ],
    },
  ],
};

// A writer who may only suggest: plain text from them is outside their rights.
const SUGGEST_ONLY = { edit: false, suggest: true, comment: true, decide: false };

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];

afterEach(async () => {
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

function openRefusable(notices: RoomReloadNotice[]) {
  const opened = createSessionRooms({
    documents: [{ id: 'doc', content: DOCUMENT }],
    rules: {
      openGuard: (shadow) =>
        createRoomChangeGuard(shadow, {
          schema: documentSchema,
          permissions: () => SUGGEST_ONLY,
        }),
    },
  });
  rooms = opened;
  const host = createMemoryHost({ person: { id: 'grace', name: 'grace' } });
  const session = createDocumentSession({
    host: { ...host, collaboration: opened.adapter('grace') },
    documentId: 'doc',
    mode: 'room',
  });
  sessions.push(session);
  session.lastReload.subscribe((notice) => {
    if (notice) notices.push(notice);
  });
  return { rooms: opened, session };
}

const shownText = (session: DocumentSession) => session.document.get()?.state.doc.textContent;

const roomText = (opened: SessionRooms) => {
  const doc = opened.providerOf('grace')?.doc;
  return (doc && readContent(documentSchema, doc.get('content'))?.textContent) ?? null;
};

// Sends plain text, which the room refuses from a writer who may only suggest.
async function refusedWrite(session: DocumentSession) {
  expect(await session.ready).toBe(true);
  session.update((state) => state.apply(state.tr.insertText('Plain ', 4)));
  await vi.waitFor(() => expect(session.status.get().save).toBe('error'));
}

describe('DOCE-SESSION-3.12 a room session after a refusal for the reader’s rights', () => {
  it('says why, and stays off the room until the reader asks to open it again', async () => {
    const { rooms: opened, session } = openRefusable([]);
    await refusedWrite(session);
    expect(session.status.get().error).toMatchObject({
      kind: 'denied',
      message: 'unauthorized-write',
    });
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    // Nothing reconnects by itself, so a writer the room keeps refusing cannot loop.
    expect(opened.providers).toHaveLength(1);
    expect(opened.providers[0]?.getState().refusal).toBe('unauthorized-write');
  });

  it('opens the room again on save, showing what the room holds, with the refused text in the notice', async () => {
    const notices: RoomReloadNotice[] = [];
    const { rooms: opened, session } = openRefusable(notices);
    await refusedWrite(session);
    expect(shownText(session)).toBe('Plain Intro');
    // Nothing is left to save once the room is open again; the refused text is in the notice.
    expect(await session.save()).toBe(true);
    expect(opened.providers).toHaveLength(2);
    expect(session.status.get()).toMatchObject({ load: 'ready', error: null });
    expect(shownText(session)).toBe('Intro');
    expect(roomText(opened)).toBe('Intro');
    expect(session.connection.get()?.gate.editable).toBe(true);
    // What the reader typed is not lost silently: the notice holds their document as it was.
    expect(notices).toHaveLength(1);
    expect(notices[0]?.reason).toBe('unauthorized-write');
    expect(notices[0]?.previous.textContent).toBe('Plain Intro');
    expect(session.lastReload.get()?.previous.textContent).toBe('Plain Intro');
  });
});
