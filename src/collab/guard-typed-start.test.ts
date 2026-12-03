// Text a suggester types at the start of a block that begins with another writer's pending format
// change, which the typed text takes, through a guarded room (DOCE-COLLAB-7.2).
import { toggleMark } from 'prosemirror-commands';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const bold: Command = (state, dispatch) => {
  const strong = documentSchema.marks.strong;
  return strong ? toggleMark(strong)(state, dispatch) : false;
};

describe('typing at the start of a block that begins with another writer’s format change', () => {
  for (const type of ['heading', 'paragraph'] as const) {
    it(`DOCE-COLLAB-7.2 admits a suggester’s text at the start of a ${type}`, () => {
      const { writers, sync, refused, room } = guardedWriters(
        [
          {
            type,
            attrs: type === 'heading' ? { id: 'a0000001', level: 1 } : { id: 'a0000001' },
            content: [{ type: 'text', text: 'Scope of work' }],
          },
        ],
        { ada: SUGGESTER, grace: SUGGESTER },
      );
      const { ada, grace } = writers;
      sync();
      const from = textAt(ada.state.doc, 'Scope');
      ada.select(from, from + 'Scope'.length);
      ada.run(bold);
      sync();
      // Letter by letter, each sent alone, as the room takes typing.
      grace.select(textAt(grace.state.doc, 'Scope'));
      for (const letter of 'NEW ') {
        grace.type(letter);
        sync();
      }
      expect(refused).toEqual([]);
      const shared = room();
      expect(shared?.textContent).toBe('NEW Scope of work');
      expect(listSuggestions(shared ?? grace.state.doc).map(({ author }) => author)).toEqual(
        expect.arrayContaining(['ada', 'grace']),
      );
      expect(ada.state.doc.eq(shared ?? ada.state.doc)).toBe(true);
    });
  }
});
