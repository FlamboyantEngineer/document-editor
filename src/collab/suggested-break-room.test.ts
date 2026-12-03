// Suggested paragraph breaks through a guarded room: a writer who may only suggest presses Enter
// inside another writer's pending insertion or deletion, which the room admits, each word once
// (DOCE-SUGGESTIONS-1.4, DOCE-COLLAB-7.2).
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

const content = [
  {
    type: 'paragraph',
    attrs: { id: 'a0000001' },
    content: [{ type: 'text', text: 'one two three four' }],
  },
];

describe('a suggested break inside another writer’s suggestion, in a guarded room', () => {
  for (const kind of ['insertion', 'deletion'] as const) {
    it(`DOCE-SUGGESTIONS-1.4 DOCE-COLLAB-7.2 admits a suggester’s Enter inside another writer’s ${kind}`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
      });
      const { lin, grace } = writers;
      sync();
      if (kind === 'insertion') {
        lin.select(textAt(lin.state.doc, 'three'));
        lin.type('LL ');
      } else {
        const from = textAt(lin.state.doc, 'three');
        lin.select(from, from + 'three'.length);
        lin.key('Backspace');
      }
      sync();
      const inside = textAt(grace.state.doc, kind === 'insertion' ? 'LL' : 'three') + 1;
      grace.select(inside);
      grace.key('Enter');
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      if (!shared) throw new Error('The room is empty.');
      expect(shared.textBetween(0, shared.content.size, '|')).toBe(
        kind === 'insertion' ? 'one two L|L three four' : 'one two t|hree four',
      );
      expect(listSuggestions(shared).map(({ author }) => author)).toEqual(['lin', 'grace']);
      // Backspace takes her own break back out of lin's suggestion, which reads as before.
      grace.select(inside + 2);
      grace.key('Backspace');
      sync();
      expect(refused).toEqual([]);
      const back = room();
      expect(back?.textBetween(0, back.content.size, '|')).toBe(
        kind === 'insertion' ? 'one two LL three four' : 'one two three four',
      );
      expect(back && listSuggestions(back).map(({ author }) => author)).toEqual(['lin']);
    });

    it(`DOCE-SUGGESTIONS-2.2 DOCE-COLLAB-7.2 admits a reader’s decision on a break inside another writer’s ${kind}`, () => {
      const { writers, sync, refused, room } = guardedWriters(content, {
        lin: SUGGESTER,
        grace: SUGGESTER,
        ada: { edit: false, suggest: false, comment: true, decide: true },
      });
      const { lin, grace, ada } = writers;
      sync();
      if (kind === 'insertion') {
        lin.select(textAt(lin.state.doc, 'three'));
        lin.type('LL ');
      } else {
        const from = textAt(lin.state.doc, 'three');
        lin.select(from, from + 'three'.length);
        lin.key('Backspace');
      }
      sync();
      grace.select(textAt(grace.state.doc, kind === 'insertion' ? 'LL' : 'three') + 1);
      grace.key('Enter');
      sync();
      const split = listSuggestions(ada.state.doc).find(({ author }) => author === 'grace');
      ada.run(rejectSuggestion(split?.id ?? ''));
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['lin']);
    });
  }
});
