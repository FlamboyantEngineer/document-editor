// A writer who may only suggest types inside their own pending insertion while another reader
// rejects it; the room refuses the typing as a conflict, and the session writes it again as a new
// pending insertion of theirs once it reloads (DOCE-SESSION-3.11, DOCE-SUGGESTIONS-2.11).
import type * as Y from '@y/y';
import { EditorState, type Transaction } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createSessionRooms, type SessionRooms } from '../../test/session-rooms.js';
import { readContent } from '../collab/delta.js';
import { openRoomChangeGuard } from '../collab/room-change-guard.js';
import {
  acceptSuggestion,
  listSuggestions,
  rejectSuggestion,
} from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { FULL_CAPABILITIES } from '../host/capabilities.js';
import { createMemoryHost } from '../host/memory-host.js';
import type { DocumentFile } from '../model/format/document-format.js';
import { readDocumentFile } from '../model/format/document-format-convert.js';
import { createDocumentSession, type DocumentSession } from './document-session.js';
import { withRefusedTyping } from './room-refused-typing.js';

const TEXT = 'The system shall report each fault within one second.';

const DOCUMENT: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: TEXT }] },
      ],
    },
  ],
};

const EDITOR = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER = { edit: false, suggest: true, comment: true, decide: false };

let rooms: SessionRooms | null = null;
const sessions: DocumentSession[] = [];
const views: EditorView[] = [];

afterEach(async () => {
  for (const view of views.splice(0)) view.destroy();
  for (const session of sessions.splice(0)) session.close();
  await rooms?.close();
  rooms = null;
});

// A guarded room in which Grace may only suggest. The room guard answers what she types inside her
// insertion while another writer rejects it as a conflict (DOCE-COLLAB-7.4). `asConflict` turns
// each of her refusals into a conflict too, as the guard does beside an acceptance once that rule
// lands, so the session's part is tested now.
function guardedRoom(asConflict = false) {
  rooms = createSessionRooms({
    documents: [{ id: 'doc', content: DOCUMENT }],
    rules: {
      openGuard: (shadow) => {
        const guard = openRoomChangeGuard(shadow as Y.Doc, {
          schema: documentSchema,
          permissions: (actor) => (actor.id === 'grace' ? SUGGESTER : EDITOR),
        });
        if (!asConflict) return guard;
        return {
          ...guard,
          check: (change) => {
            const answer = guard.check(change);
            return answer === false && change.actor.id === 'grace' ? 'conflict' : answer;
          },
        };
      },
    },
  });
  return rooms;
}

function openAs(person: string) {
  const capabilities = person === 'grace' ? { ...FULL_CAPABILITIES, edit: false } : undefined;
  const host = createMemoryHost({ person: { id: person, name: person }, capabilities });
  const session = createDocumentSession({
    host: { ...host, collaboration: rooms?.adapter(person) },
    documentId: 'doc',
    mode: 'room',
  });
  sessions.push(session);
  return session;
}

// An editor on the session's state; a suggesting writer's changes go through suggest mode.
function mount(session: DocumentSession, suggesting: string | null = null) {
  const shown = session.document.get();
  if (!shown) throw new Error('The session has no document.');
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: shown.state,
    dispatchTransaction: (tr: Transaction) => {
      const made = suggesting ? suggestTransaction(tr, view.state, { author: suggesting }) : tr;
      if (!made) return;
      const next = view.state.apply(made);
      view.updateState(next);
      session.update(next);
    },
  });
  views.push(view);
  session.document.subscribe((each) => {
    if (each && each.state !== view.state) view.updateState(each.state);
  });
  return view;
}

const at = (view: EditorView, value: string) => {
  let found = -1;
  view.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
};

const roomDoc = (room: SessionRooms) => {
  const doc = room.providerOf('ada')?.doc;
  return doc ? readContent(documentSchema, doc.get('content')) : null;
};

const readOf = (doc: EditorView['state']['doc'] | null) => ({
  text: doc?.textContent,
  suggestions: doc
    ? listSuggestions(doc).map(({ author, inserted }) => ({ author, inserted }))
    : [],
});

describe('typing in an insertion the room refused', () => {
  // Grace suggests "promptly "; offline, Ada decides it while Grace types inside it; Grace comes
  // back and the room refuses her typing as a conflict.
  async function typedWhileDecided(decide: typeof rejectSuggestion, typed: string) {
    const room = guardedRoom(decide === acceptSuggestion);
    const ada = openAs('ada');
    const grace = openAs('grace');
    await Promise.all([ada.ready, grace.ready]);
    const adaView = mount(ada);
    const graceView = mount(grace, 'grace');

    graceView.dispatch(graceView.state.tr.insertText('promptly ', at(graceView, 'within')));
    await vi.waitFor(() => expect(roomDoc(room)?.textContent).toContain('promptly within'));
    await vi.waitFor(() => expect(listSuggestions(adaView.state.doc)).toHaveLength(1));

    room.providerOf('grace')?.disconnect();
    const id = listSuggestions(adaView.state.doc)[0]?.id ?? '';
    decide(id)(adaView.state, adaView.dispatch, adaView);
    await vi.waitFor(() => expect(listSuggestions(roomDoc(room) ?? adaView.state.doc)).toEqual([]));
    graceView.dispatch(
      graceView.state.tr.insertText(typed, at(graceView, 'promptly') + 'prompt'.length),
    );
    room.providerOf('grace')?.connect();
    await vi.waitFor(() => expect(grace.reloads.get()?.reason).toBe('conflict'));
    return { room, adaView, graceView };
  }

  async function expectEverywhere(
    { room, adaView, graceView }: Awaited<ReturnType<typeof typedWhileDecided>>,
    expected: ReturnType<typeof readOf>,
  ) {
    await vi.waitFor(() => expect(readOf(roomDoc(room))).toEqual(expected));
    await vi.waitFor(() => expect(readOf(adaView.state.doc)).toEqual(expected));
    expect(readOf(graceView.state.doc)).toEqual(expected);
    expect(room.providerOf('grace')?.getState()).toMatchObject({
      refusal: null,
      refusedChanges: 1,
    });
  }

  it('DOCE-SESSION-3.11 DOCE-SUGGESTIONS-2.11 writes typing refused beside a rejection again as the writer’s pending insertion', async () => {
    const opened = await typedWhileDecided(rejectSuggestion, 'LY ');
    await expectEverywhere(opened, {
      text: 'The system shall report each fault LY within one second.',
      suggestions: [{ author: 'grace', inserted: 'LY ' }],
    });
  });

  it('DOCE-SESSION-3.11 DOCE-SUGGESTIONS-2.11 writes typing refused beside an acceptance again as the writer’s pending insertion', async () => {
    const opened = await typedWhileDecided(acceptSuggestion, 'MID ');
    await expectEverywhere(opened, {
      text: 'The system shall report each fault promptMID ly within one second.',
      suggestions: [{ author: 'grace', inserted: 'MID ' }],
    });
  });

  it('DOCE-SESSION-3.11 writes an insertion it wrote again after a refusal once only', () => {
    const doc = readDocumentFile(DOCUMENT, documentSchema).doc;
    const state = EditorState.create({ doc });
    const within = TEXT.indexOf('within') + 1;
    const typed = suggestTransaction(state.tr.insertText('LY ', within + 1), state, {
      author: 'grace',
    });
    if (!typed) throw new Error('Suggest mode refused the typing.');
    const reading = { before: state.apply(typed).doc, without: doc };
    const owner = { author: 'grace', suggestsOnly: true, restored: new Set<string>() };
    const first = withRefusedTyping(state, reading, owner);
    expect(readOf(first.state.doc).suggestions).toEqual([{ author: 'grace', inserted: 'LY ' }]);
    expect(first.added).toHaveLength(1);
    for (const id of first.added) owner.restored.add(id);
    // Refused again, the insertion written again is not written a second time.
    const again = { before: first.state.doc, without: doc };
    expect(withRefusedTyping(state, again, owner)).toEqual({ state, added: [] });
  });
});
