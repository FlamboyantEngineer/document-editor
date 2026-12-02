// A suggest-only writer whose pending insertion another writer decides, in a guarded room: the
// writer only receives the decision and sends nothing back (DOCE-SUGGESTIONS-2.11).
import { toggleMark } from 'prosemirror-commands';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { acceptSuggestion, listSuggestions } from '../engine/suggestion-decisions.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const TEXT = 'The system shall report each fault within one second.';

describe('an insertion decided by another writer', () => {
  it('DOCE-SUGGESTIONS-2.11 leaves an accepted insertion in two runs accepted for its suggest-only writer', () => {
    const opened = guardedWriters(
      [{ type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: TEXT }] }],
      { ada: EDITOR, grace: SUGGESTER },
    );
    const { ada, grace } = opened.writers;
    opened.sync();
    grace.select(textAt(grace.state.doc, 'within'));
    grace.type('promptly ');
    opened.sync();
    // Ada bolds part of Grace's insertion, so it reaches every reader in two runs.
    const at = textAt(ada.state.doc, 'ptly');
    ada.select(at, at + 'ptly'.length);
    const strong = ada.state.schema.marks.strong;
    if (!strong) throw new Error('No strong mark');
    ada.run(toggleMark(strong));
    opened.sync();
    const id = listSuggestions(ada.state.doc)[0]?.id ?? '';
    ada.run(acceptSuggestion(id));
    opened.sync();
    expect(opened.refused).toEqual([]);
    expect(listSuggestions(grace.state.doc)).toEqual([]);
    expect(grace.state.doc.eq(ada.state.doc)).toBe(true);
    expect(opened.room()?.eq(ada.state.doc)).toBe(true);
    expect(opened.room()?.textContent).toBe(
      'The system shall report each fault promptly within one second.',
    );
  });
});
