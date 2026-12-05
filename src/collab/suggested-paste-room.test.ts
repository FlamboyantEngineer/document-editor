// Paragraphs pasted while suggesting, through a guarded room: the paste splits the block as a
// suggested break does and copies no text, so the room admits it beside and inside another
// writer's pending suggestions, each word once (DOCE-SUGGESTIONS-1.12, DOCE-COLLAB-7.2).
import { Fragment, Slice } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions, rejectAllSuggestions } from '../engine/suggestion-decisions.js';
import type { StoredNode } from '../model/index.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const content: StoredNode[] = [
  { type: 'paragraph', content: [{ type: 'text', text: 'one two three four' }] },
  { type: 'paragraph', content: [{ type: 'text', text: 'five six' }] },
];

// Pastes paragraphs over the selection, as the clipboard gives them: open at both ends by one level.
const pasting =
  (...texts: string[]): Command =>
  (state, dispatch) => {
    const blocks = texts.map((text) =>
      documentSchema.node('paragraph', null, documentSchema.text(text)),
    );
    dispatch?.(state.tr.replaceSelection(new Slice(Fragment.from(blocks), 1, 1)));
    return true;
  };

const writersOf = () =>
  guardedWriters(content, {
    lin: SUGGESTER,
    grace: SUGGESTER,
    ada: { edit: true, suggest: true, comment: true, decide: true },
  });

describe('paragraphs pasted while suggesting, in a guarded room', () => {
  it('DOCE-SUGGESTIONS-1.12 DOCE-COLLAB-7.2 admits a paste inside another writer’s pending insertion, each word once', () => {
    const { writers, sync, refused, room } = writersOf();
    const { lin, grace, ada } = writers;
    sync();
    lin.select(textAt(lin.state.doc, 'three'));
    lin.type('LINWORD ');
    sync();
    grace.select(textAt(grace.state.doc, 'LINWORD') + 'LIN'.length);
    grace.run(pasting('PA', 'STE'));
    sync();
    expect(refused).toEqual([]);
    const shared = room();
    expect(shared?.textBetween(0, shared.content.size, '|')).toBe(
      'one two LINPA|STEWORD three four|five six',
    );
    expect(
      shared &&
        listSuggestions(shared)
          .map(({ author }) => author)
          .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['grace', 'lin']);
    ada.run(rejectAllSuggestions);
    sync();
    expect(refused).toEqual([]);
    const back = room();
    expect(back?.textBetween(0, back.content.size, '|')).toBe('one two three four|five six');
  });

  it('DOCE-SUGGESTIONS-1.12 DOCE-COLLAB-7.2 admits a paste over a selection across paragraphs', () => {
    const { writers, sync, refused, room } = writersOf();
    const { grace, ada } = writers;
    sync();
    grace.select(textAt(grace.state.doc, ' three'), textAt(grace.state.doc, ' six'));
    grace.run(pasting('PA', 'STE'));
    sync();
    expect(refused).toEqual([]);
    expect(ada.state.doc.eq(grace.state.doc)).toBe(true);
    ada.run(rejectAllSuggestions);
    sync();
    expect(refused).toEqual([]);
    const back = room();
    expect(back?.textBetween(0, back.content.size, '|')).toBe('one two three four|five six');
  });
});
