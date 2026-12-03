// A block's type changed while it holds another writer's pending suggestion, in a guarded room: on
// the tree layout the change writes the block's text, and the suggestion, anew in a block of the new
// type, which the guard reads as the suggestion staying where it was (DOCE-SUGGESTIONS-4.2,
// DOCE-COLLAB-7.2).
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const READER: WriterRights = { edit: false, suggest: false, comment: true, decide: true };

const content = [
  {
    type: 'paragraph',
    attrs: { id: 'a0000001' },
    content: [{ type: 'text', text: 'The reading room opens' }],
  },
];

function headed() {
  const opened = guardedWriters(content, { lin: SUGGESTER, grace: SUGGESTER, ada: READER });
  const { lin, grace } = opened.writers;
  opened.sync();
  lin.select(textAt(lin.state.doc, 'room'));
  lin.type('LL ');
  opened.sync();
  // Grace's typing rule makes the paragraph that holds lin's insertion a heading.
  grace.select(textAt(grace.state.doc, 'The'));
  grace.typeWithRules('# ');
  opened.sync();
  return opened;
}

describe('a block’s type changed around another writer’s suggestion, in a guarded room', () => {
  it('DOCE-SUGGESTIONS-4.2 DOCE-COLLAB-7.2 admits a suggester’s typing rule that makes the block a heading', () => {
    const { refused, room } = headed();
    expect(refused).toEqual([]);
    const shared = room();
    expect(shared?.firstChild?.firstChild?.child(1).firstChild?.type.name).toBe('heading');
    expect(shared?.textContent).toBe('The reading LL room opens');
    expect(
      shared &&
        listSuggestions(shared)
          .map(({ author }) => author)
          .sort(),
    ).toEqual(['grace', 'lin']);
  });

  it.each(['ada', 'grace'] as const)(
    'DOCE-SUGGESTIONS-4.2 DOCE-COLLAB-7.2 admits %s taking the heading back, the insertion kept',
    (name) => {
      const { writers, sync, refused, room } = headed();
      const heading = listSuggestions(writers[name].state.doc).find(
        ({ author }) => author === 'grace',
      );
      writers[name].run(rejectSuggestion(heading?.id ?? ''));
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared?.firstChild?.firstChild?.child(1).firstChild?.type.name).toBe('paragraph');
      expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['lin']);
    },
  );
});
