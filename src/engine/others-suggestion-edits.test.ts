import { joinBackward, splitBlock } from 'prosemirror-commands';
import type { Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import {
  paragraph,
  positionOf,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import { keepOthersSuggestions } from './others-suggestion-edits.js';
import { listSuggestions } from './suggestion-decisions.js';
import { getSuggestionRefusal } from './suggestion-refusal.js';
import { markRemote } from './transaction-kind.js';

// Ada's suggested "NEW " before "desk", and Grace's suggested bold on "Reports".
function pending(): EditorState {
  const state = suggestingState([paragraph('Reports go to the desk.')]);
  const inserted = suggest(select(state, positionOf(state.doc, 'desk')), typing('NEW '), 'ada');
  const from = positionOf(inserted.doc, 'Reports');
  return suggest(select(inserted, from, from + 7), bold, 'grace');
}

const bold: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  dispatch?.(state.tr.addMark(from, to, schema.mark('strong')));
  return true;
};

const textOf = (state: EditorState) => state.doc.textContent;

const deleting: Command = (state, dispatch) => {
  dispatch?.(state.tr.deleteSelection());
  return true;
};

// Runs a command as Max, who may edit but not decide: the state after it, or with the refusal
// recorded in its place.
function edit(state: EditorState, command: Command, author = 'max'): EditorState {
  let next = state;
  command(state, (tr) => (next = state.apply(keepOthersSuggestions(tr, state, { author }))));
  return next;
}

describe('editing another writer’s pending suggestion without the right to decide', () => {
  it('DOCE-SUGGESTIONS-1.15 refuses typing inside it, deleting part of it and formatting across it', () => {
    const start = pending();
    const inside = positionOf(start.doc, 'NEW') + 1;
    const changes: [string, EditorState][] = [
      ['typing', select(start, inside)],
      ['deleting', select(start, inside, inside + 2)],
      ['bolding', select(start, inside - 3, inside + 2)],
      ['typing in suggested formatting', select(start, positionOf(start.doc, 'Reports') + 2)],
    ];
    for (const [name, state] of changes) {
      const command = name === 'deleting' ? deleting : name === 'bolding' ? bold : typing('X');
      const after = edit(state, command);
      expect(after.doc.eq(start.doc), name).toBe(true);
      expect(getSuggestionRefusal(after)?.reason, name).toBe('othersSuggestion');
    }
    expect(listSuggestions(start.doc).map((each) => each.author)).toEqual(['grace', 'ada']);
  });

  it('DOCE-SUGGESTIONS-1.15 makes typing beside it, the writer’s own suggestion and remote changes as they are', () => {
    const start = pending();
    const beside = edit(select(start, positionOf(start.doc, 'NEW')), typing('X'));
    expect(textOf(beside)).toBe('Reports go to the XNEW desk.');
    expect(getSuggestionRefusal(beside)).toBeNull();
    const own = edit(select(start, positionOf(start.doc, 'NEW') + 1), typing('X'), 'ada');
    expect(textOf(own)).toBe('Reports go to the NXEW desk.');
    let remote = start;
    typing('X')(select(start, positionOf(start.doc, 'NEW') + 1), (tr) => {
      remote = start.apply(keepOthersSuggestions(markRemote(tr), start, { author: 'max' }));
    });
    expect(textOf(remote)).toBe('Reports go to the NXEW desk.');
  });

  it('DOCE-SUGGESTIONS-1.15 refuses joining away another writer’s suggested break even when its text stays', () => {
    const start = suggestingState([paragraph('First')]);
    const split = suggest(select(start, positionOf(start.doc, 'First') + 5), splitBlock, 'ada');
    const typed = suggest(split, typing('Second'), 'ada');
    expect(listSuggestions(typed.doc)).toMatchObject([
      { author: 'ada', inserted: 'Second', breaks: ['insert'] },
    ]);

    const atBreak = select(typed, positionOf(typed.doc, 'Second'));
    const after = edit(atBreak, joinBackward);
    expect(after.doc.eq(typed.doc)).toBe(true);
    expect(getSuggestionRefusal(after)?.reason).toBe('othersSuggestion');

    const own = edit(atBreak, joinBackward, 'ada');
    expect(listSuggestions(own.doc)).toMatchObject([{ inserted: 'Second', breaks: [] }]);
    expect(getSuggestionRefusal(own)).toBeNull();
  });
});
