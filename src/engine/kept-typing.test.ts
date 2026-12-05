// A writer types into their own pending insertion while another reader rejects it, at the same
// moment, through a shared room (DOCE-SUGGESTIONS-2.11).

import type { Node } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  paragraph,
  positionOf,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { createKeptTyping } from './kept-typing.js';
import { acceptSuggestion, listSuggestions, rejectSuggestion } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';
import { markRemote } from './transaction-kind.js';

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
    const ada = expectPresent(room.readers[0]);
    const grace = expectPresent(room.readers[1]);
    runOn(ada, rejectSuggestion(id));
    typeInside(grace, 'LY ');
    room.settle();
    const shared = room.shared();
    expect(readOf(shared)).toEqual({
      text: 'The system shall report each fault LY within one second.',
      suggestions: [{ author: 'grace', inserted: 'LY ' }],
    });
    for (const reader of room.readers)
      expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.11 leaves an accepted insertion with the text typed inside it accepted', () => {
    const start = pending();
    const id = listSuggestions(start)[0]?.id ?? '';
    const room = editingRoom(start, ['ada', 'grace']);
    const ada = expectPresent(room.readers[0]);
    const grace = expectPresent(room.readers[1]);
    runOn(ada, acceptSuggestion(id));
    typeInside(grace, 'LY ');
    room.settle();
    expect(readOf(room.shared())).toEqual({
      text: 'The system shall report each fault promptLY ly within one second.',
      suggestions: [],
    });
  });
});

// Lin, an editor, puts plain text at `at` in Lin's document.
function plainAt(lin: HeadlessEditor, at: number, value: string): void {
  lin.dispatch(lin.state.tr.insert(at, lin.state.schema.text(value)));
}
const deleteSelection: Command = (each, dispatch) => {
  dispatch?.(each.tr.deleteSelection());
  return true;
};

// Grace's pending insertion of "promptly " and Lin's pending deletion of "one ".
function twoSuggestions(): Node {
  const plain = suggestingState([paragraph(TEXT)]);
  const inserted = suggest(
    select(plain, positionOf(plain.doc, 'within')),
    typing('promptly '),
    'grace',
  );
  const from = positionOf(inserted.doc, 'one ');
  return suggest(select(inserted, from, from + 'one '.length), deleteSelection, 'lin').doc;
}

describe('a decision the writer only receives', () => {
  it('DOCE-SUGGESTIONS-2.11 leaves an insertion accepted while another writer types inside it accepted', () => {
    const start = pending();
    const id = listSuggestions(start)[0]?.id ?? '';
    const room = editingRoom(start, ['ada', 'grace', 'lin']);
    const ada = expectPresent(room.readers[0]);
    const lin = expectPresent(room.readers[2]);
    runOn(ada, acceptSuggestion(id));
    const at = positionOf(lin.state.doc, 'promptly') + 'prom'.length;
    lin.dispatch(lin.state.tr.insertText('XX', at));
    room.settle();
    const shared = room.shared();
    expect(readOf(shared)).toEqual({
      text: 'The system shall report each fault promXXptly within one second.',
      suggestions: [],
    });
    for (const reader of room.readers)
      expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.11 leaves the same words an editor types plain as a rejection lands plain', () => {
    const start = pending();
    const id = listSuggestions(start)[0]?.id ?? '';
    const room = editingRoom(start, ['ada', 'grace', 'lin']);
    const ada = expectPresent(room.readers[0]);
    const lin = expectPresent(room.readers[2]);
    runOn(ada, rejectSuggestion(id));
    plainAt(lin, positionOf(lin.state.doc, 'within'), 'promptly ');
    room.settle();
    const shared = room.shared();
    expect(readOf(shared)).toEqual({
      text: 'The system shall report each fault promptly within one second.',
      suggestions: [],
    });
    for (const reader of room.readers)
      expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
  });

  it('DOCE-SUGGESTIONS-2.11 leaves the writer’s insertion pending when a neighbouring suggestion is decided', () => {
    const start = twoSuggestions();
    const lins = listSuggestions(start).find((each) => each.author === 'lin');
    for (const decide of [acceptSuggestion, rejectSuggestion]) {
      const room = editingRoom(start, ['ada', 'grace', 'lin']);
      const ada = expectPresent(room.readers[0]);
      runOn(ada, decide(lins?.id ?? ''));
      room.settle();
      const shared = room.shared();
      expect(readOf(shared).suggestions).toEqual([{ author: 'grace', inserted: 'promptly ' }]);
      for (const reader of room.readers)
        expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
    }
  });

  it('DOCE-SUGGESTIONS-2.11 reads an acceptance that arrives in several runs with other text between them as an acceptance', () => {
    const plain = suggestingState([paragraph(TEXT)], [createKeptTyping({ author: () => 'grace' })]);
    const grace = suggest(
      select(plain, positionOf(plain.doc, 'within')),
      typing('promptly '),
      'grace',
    );
    const from = positionOf(grace.doc, 'promptly');
    const { schema } = grace;
    const strong = schema.marks.strong?.create();
    const runs = [
      schema.text('prom'),
      schema.text('XX', strong ? [strong] : []),
      schema.text('ptly '),
    ];
    const after = grace.apply(
      markRemote(grace.tr.replaceWith(from, from + 'promptly '.length, runs)),
    );
    expect(readOf(after.doc)).toEqual({
      text: 'The system shall report each fault promXXptly within one second.',
      suggestions: [],
    });
  });
});
