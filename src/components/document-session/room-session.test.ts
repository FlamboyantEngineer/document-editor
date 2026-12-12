import { renderHook } from '@testing-library/react';
import { Doc, encodeStateAsUpdate } from '@y/y';
import { expect, it } from 'vitest';
import { documentSchema as schema } from '../../../test/document-markup.js';
import { expectPresent } from '../../../test/narrowing.js';
import { positionOf } from '../../../test/projection-fixtures.js';
import { createSessionRooms } from '../../../test/session-rooms.js';
import { writeRoomDocument } from '../../collab/convert.js';
import { readContent } from '../../collab/delta.js';
import { createRoomScope } from '../../collab/room-scope.js';
import { createMemoryHost } from '../../host/memory-host.js';
import { useRoomSession } from './room-session.js';

function twoFields() {
  const doc = new Doc();
  for (const key of ['Title', 'Summary']) {
    const content = [{ type: 'paragraph', content: [{ type: 'text', text: key }] }];
    writeRoomDocument(
      doc,
      { formatVersion: 1, sections: [{ name: null, content }] },
      { schema, scope: createRoomScope(doc, key) },
    );
  }
  const seed = encodeStateAsUpdate(doc);
  doc.destroy();
  return seed;
}

it('DOCE-SESSION-1.6 DOCE-COLLAB-7.1 switches fields in one room without exposing or editing the previous field', async () => {
  const rooms = createSessionRooms({ documents: [{ id: 'doc', seed: twoFields() }] });
  const host = { ...createMemoryHost(), collaboration: rooms.adapter('ada'), drafts: undefined };
  const seen: string[] = [];
  const { result, rerender, unmount } = renderHook(
    (fieldKey: string) => {
      const session = useRoomSession({ host, documentId: 'doc', fieldKey });
      const text = session?.document.get()?.state.doc.textContent;
      if (text && text !== fieldKey) seen.push(text);
      return session;
    },
    { initialProps: 'Title' },
  );
  try {
    const first = expectPresent(result.current);
    expect(await first.ready).toBe(true);
    expect(first.document.get()?.state.doc.textContent).toBe('Title');
    rerender('Summary');
    const next = expectPresent(result.current);
    expect(await next.ready).toBe(true);
    expect(next.document.get()?.state.doc.textContent).toBe('Summary');
    expect(seen).toEqual([]);
    next.update((state) =>
      state.apply(state.tr.insertText('New ', positionOf(state.doc, 'Summary'))),
    );
    const doc = expectPresent(rooms.providerOf('ada')?.doc);
    const text = (key: string) =>
      readContent(schema, createRoomScope(doc, key).content)?.textContent;
    expect(text('Title')).toBe('Title');
    expect(text('Summary')).toBe('New Summary');
  } finally {
    unmount();
    await rooms.close();
  }
});
