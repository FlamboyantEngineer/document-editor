// A writer types into their own pending insertion while another reader rejects it, at the same
// moment, through a shared room (DOCE-SUGGESTIONS-2.11).

import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import {
  paragraph,
  positionOf,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { acceptSuggestion, listSuggestions, rejectSuggestion } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const TEXT = 'The system shall report each fault within one second.';

// Grace's pending insertion of "promptly " before "within".
function pending(): Node {
  const state = suggestingState([paragraph(TEXT)]);
  return suggest(select(state, positionOf(state.doc, 'within')), typing('promptly '), 'grace').doc;
}

// Grace types inside her insertion, as suggest mode records it.
function typeInside(grace: HeadlessEditor, value: string): void {
  const at = positionOf(grace.state.doc, 'promptly') + 'prompt'.length;
  const tr = suggestTransaction(grace.state.tr.insertText(value, at), grace.state, {
    author: 'grace',
  });
  if (!tr) throw new Error('Suggest mode refused the typing.');
  grace.dispatch(tr);
}

// What each reader's document suggests, and its text.
const readOf = (doc: Node | null) => ({
  text: doc?.textContent,
  suggestions: doc
    ? listSuggestions(doc).map(({ author, inserted }) => ({ author, inserted }))
    : [],
});

describe('typing inside an insertion as it is decided', () => {
  it('DOCE-SUGGESTIONS-2.11 keeps text typed inside a rejected insertion as the writer’s pending insertion', () => {
    const start = pending();
    const id = listSuggestions(start)[0]?.id ?? '';
    const room = editingRoom(start, ['ada', 'grace']);
    const [ada, grace] = room.readers as [HeadlessEditor, HeadlessEditor];
    runOn(ada, rejectSuggestion(id));
    typeInside(grace, 'LY ');
    room.settle();
    const shared = room.shared();
    expect(readOf(shared)).toEqual({
      text: 'The system shall report each fault LY within one second.',
      suggestions: [{ author: 'grace', inserted: 'LY ' }],
    });
    for (const reader of room.readers) expect(reader.state.doc.eq(shared as Node)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.11 leaves an accepted insertion with the text typed inside it accepted', () => {
    const start = pending();
    const id = listSuggestions(start)[0]?.id ?? '';
    const room = editingRoom(start, ['ada', 'grace']);
    const [ada, grace] = room.readers as [HeadlessEditor, HeadlessEditor];
    runOn(ada, acceptSuggestion(id));
    typeInside(grace, 'LY ');
    room.settle();
    expect(readOf(room.shared())).toEqual({
      text: 'The system shall report each fault promptLY ly within one second.',
      suggestions: [],
    });
  });
});
