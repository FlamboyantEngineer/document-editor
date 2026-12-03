// A suggested join of two blocks that another writer's pending format change spans, through a
// guarded room: the join is the one change of the change's blocks a writer who may only suggest may
// make, so the room admits it and the format change stays the other writer's to decide
// (DOCE-SUGGESTIONS-1.4, DOCE-COLLAB-7.2).
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';
import type { StoredNode } from '../model/index.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

const KEYS = {
  'Backspace at the start of the second block': { text: 'Second', key: 'Backspace', at: 0 },
  'Delete at the end of the first block': { text: 'First', key: 'Delete', at: 16 },
};

describe('a suggested join inside another writer’s pending format change over two blocks', () => {
  for (const [name, { text, key, at }] of Object.entries(KEYS)) {
    it(`DOCE-SUGGESTIONS-1.4 DOCE-COLLAB-7.2 admits the join, made with ${name}`, () => {
      const { writers, sync, refused, room } = guardedWriters(
        [paragraph('First block one.Second block two')],
        { ada: EDITOR, lin: SUGGESTER, grace: SUGGESTER },
      );
      const { ada, lin, grace } = writers;
      sync();
      // Lin suggests bold over the middle of the paragraph, which Ada then splits inside it, so
      // one format change spans the two blocks.
      lin.select(textAt(lin.state.doc, 'one'), textAt(lin.state.doc, 'block two'));
      lin.key('Mod-b');
      sync();
      ada.select(textAt(ada.state.doc, 'Second'));
      ada.key('Enter');
      sync();
      grace.select(textAt(grace.state.doc, text) + at);
      grace.key(key);
      sync();
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual([
        'lin',
        'grace',
      ]);
      for (const writer of [ada, lin, grace])
        expect(shared && writer.state.doc.eq(shared)).toBe(true);
    });
  }
});
