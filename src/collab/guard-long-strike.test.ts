// A long strike, in a guarded room, over text where the writer has doubled letters here and there
// as their own suggested insertions: a run too long to align by cost is read keeping each letter
// under the insertion it had, so the strike withdraws the writer's letters and suggests deleting
// the rest, which is theirs to suggest (DOCE-COLLAB-6.6, DOCE-COLLAB-7.2).
import { expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const READER: WriterRights = { edit: false, suggest: false, comment: true, decide: true };

const sentence = 'The keepers logged the wind every hour and the weather each evening. ';
const content = Array.from({ length: 8 }, (_, index) => ({
  type: 'paragraph',
  content: [{ type: 'text', text: `${sentence.repeat(5)}End ${index}.` }],
}));

it('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 reads a long strike over the writer’s own doubled letters as withdrawing them', () => {
  const opened = guardedWriters(content, { grace: SUGGESTER, ada: READER });
  const { grace, ada } = opened.writers;
  opened.sync();
  const letters: number[] = [];
  grace.state.doc.descendants((node, pos) => {
    const text = node.text ?? '';
    for (let index = 0; index < text.length; index += 1)
      if (text[index] === 'e') letters.push(pos + index);
    return true;
  });
  // Grace doubles every third "e", each her own insertion beside the same letter.
  for (const at of letters.filter((_, index) => index % 3 === 1).reverse()) {
    grace.select(at);
    grace.type('e');
  }
  opened.sync();
  expect(opened.refused).toEqual([]);
  grace.select(textAt(grace.state.doc, 'The') + 1, textAt(grace.state.doc, 'End 7') + 2);
  grace.key('Backspace');
  opened.sync();
  expect(grace.refusal()).toBeNull();
  expect(opened.refused).toEqual([]);
  expect(ada.state.doc.eq(grace.state.doc)).toBe(true);
  // Her letters are withdrawn, and the rest is struck as her suggestion.
  const left = listSuggestions(ada.state.doc);
  expect(left.map((suggestion) => suggestion.inserted).join('')).toBe('');
  expect(left.map((suggestion) => suggestion.deleted).join('')).toContain('End 6.');
  // About 130 guarded insertions and a strike over 40 sentences: a second alone, but five on a CI
  // runner shared with the other test files, past the default timeout.
}, 20_000);
