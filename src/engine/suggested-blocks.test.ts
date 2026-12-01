import { deleteSelection, joinBackward, joinForward, splitBlock } from 'prosemirror-commands';
import type { EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  blocksOf,
  paragraph,
  positionOf,
  run,
  select,
  suggest,
  suggestingState,
  typing,
} from '../../test/suggesting.js';
import {
  acceptAllSuggestions,
  acceptSuggestion,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
} from './suggestion-decisions.js';
import { suggestionRefusalOf } from './suggestion-refusal.js';

const at = (state: EditorState, value: string, offset = 0, nth = 0) =>
  select(state, positionOf(state.doc, value, nth) + offset);

// Grace suggests replacing "every" with "each".
function graceReplaces(): EditorState {
  const state = suggestingState([paragraph('The log keeps every report for ninety days.')]);
  const from = positionOf(state.doc, 'every');
  return suggest(select(state, from, from + 'every'.length), typing('each'), 'grace');
}

// Ada splits "first half second half third" before " second".
function adaSplits(): EditorState {
  const state = suggestingState([paragraph('first half second half third'), paragraph('other')]);
  return suggest(at(state, ' second'), splitBlock, 'ada');
}

const decided = (state: EditorState) => ({
  accepted: blocksOf(run(state, acceptAllSuggestions).doc),
  rejected: blocksOf(run(state, rejectAllSuggestions).doc),
});

describe('a suggested split of a paragraph holding a pending suggestion', () => {
  it('DOCE-SUGGESTIONS-1.4 keeps another writer’s suggestion pending in the halves, whichever way the split goes', () => {
    const state = graceReplaces();
    const split = suggest(at(state, ' ninety'), splitBlock, 'ada');
    expect(suggestionRefusalOf(split)).toBeNull();
    const byAuthor = (name: string) =>
      listSuggestions(split.doc).find((each) => each.author === name);
    const [grace, ada] = [byAuthor('grace'), byAuthor('ada')];
    expect(grace).toMatchObject({ author: 'grace', inserted: 'each', deleted: 'every' });
    expect(ada?.author).toBe('ada');
    const graceId = grace?.id ?? '';
    const adaId = ada?.id ?? '';
    const accepted = run(split, acceptSuggestion(adaId));
    expect(blocksOf(accepted.doc)).toEqual([
      '-:The log keeps everyeach report for',
      '-: ninety days.',
    ]);
    expect(listSuggestions(accepted.doc)).toMatchObject([{ id: graceId, inserted: 'each' }]);
    expect(blocksOf(run(accepted, acceptSuggestion(graceId)).doc)).toEqual([
      '-:The log keeps each report for',
      '-: ninety days.',
    ]);
    const rejected = run(split, rejectSuggestion(adaId));
    expect(rejected.doc.eq(state.doc)).toBe(true);
    const graceFirst = run(split, rejectSuggestion(graceId));
    expect(blocksOf(run(graceFirst, acceptSuggestion(adaId)).doc)).toEqual([
      '-:The log keeps every report for',
      '-: ninety days.',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.4 keeps a pending deletion in the halves, the writer’s own too', () => {
    const state = suggestingState([paragraph('The log keeps every report for ninety days.')]);
    const from = positionOf(state.doc, 'every ');
    const deleted = suggest(select(state, from, from + 'every '.length), deleteSelection, 'ada');
    const split = suggest(at(deleted, ' ninety'), splitBlock, 'ada');
    expect(listSuggestions(split.doc).map((each) => each.deleted)).toEqual([
      'The log keeps every report for ninety days.',
      'every ',
    ]);
    expect(blocksOf(run(split, acceptAllSuggestions).doc)).toEqual([
      '-:The log keeps report for',
      '-: ninety days.',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.4 still splits a paragraph that holds only the writer’s own insertion', () => {
    const state = suggestingState([paragraph('The log keeps every report for ninety days.')]);
    const typed = suggest(at(state, 'every'), typing('nearly '), 'ada');
    const after = suggest(at(typed, ' ninety'), splitBlock, 'ada');
    expect(suggestionRefusalOf(after)).toBeNull();
    expect(blocksOf(after.doc).map((block) => block.split(':')[0])).toEqual([
      'deletion',
      'insertion',
      'insertion',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.5 still splits at the end of a paragraph holding another writer’s suggestion', () => {
    const state = graceReplaces();
    const after = suggest(at(state, 'days.', 'days.'.length), splitBlock, 'ada');
    expect(suggestionRefusalOf(after)).toBeNull();
    expect(listSuggestions(after.doc).map((each) => each.author)).toEqual(['grace', 'ada']);
  });
});

describe('a split or typing in a suggested block', () => {
  it('DOCE-SUGGESTIONS-1.4 splits the writer’s own inserted half outright, one suggestion decided once', () => {
    const state = suggest(at(adaSplits(), ' third', 0, 1), splitBlock, 'ada');
    expect(blocksOf(state.doc)).toEqual([
      'deletion:first half second half third',
      'insertion:first half',
      'insertion: second half',
      'insertion: third',
      '-:other',
    ]);
    expect(listSuggestions(state.doc)).toHaveLength(1);
    expect(decided(state)).toEqual({
      accepted: ['-:first half', '-: second half', '-: third', '-:other'],
      rejected: ['-:first half second half third', '-:other'],
    });
    expect(
      state.selection.$from.parent.textBetween(0, state.selection.$from.parent.content.size),
    ).toBe(' third');
    expect(state.selection.$from.parentOffset).toBe(0);
  });

  it('DOCE-SUGGESTIONS-1.4 refuses to split another writer’s inserted half', () => {
    const state = adaSplits();
    const after = suggest(at(state, ' third', 0, 1), splitBlock, 'bob');
    expect(after.doc.eq(state.doc)).toBe(true);
    expect(suggestionRefusalOf(after)?.reason).toBe('pending');
  });

  it('DOCE-SUGGESTIONS-1.4 refuses to split a block suggested for deletion, at its end too', () => {
    const state = adaSplits();
    const struck = positionOf(state.doc, 'first half second');
    for (const pos of [struck + 4, struck + 'first half second half third'.length]) {
      const after = suggest(select(state, pos), splitBlock, 'ada');
      expect(after.doc.eq(state.doc)).toBe(true);
      expect(suggestionRefusalOf(after)?.reason).toBe('pending');
    }
  });

  it('DOCE-SUGGESTIONS-1.5 refuses text typed in a block suggested for deletion, where the caret may rest', () => {
    const state = adaSplits();
    const resting = select(state, positionOf(state.doc, 'first half second') + 2);
    expect(resting.selection.$from.parent.attrs.suggestionSplitKind).toBe('deletion');
    const after = suggest(resting, typing('XX'), 'ada');
    expect(after.doc.eq(state.doc)).toBe(true);
    expect(suggestionRefusalOf(after)?.reason).toBe('pending');
  });
});

describe('joining a writer’s own suggested block', () => {
  it('DOCE-SUGGESTIONS-1.9 joins a third paragraph into the writer’s joined paragraph, one suggestion', () => {
    let state = suggestingState([
      paragraph('first para'),
      paragraph('second para'),
      paragraph('third'),
    ]);
    state = suggest(at(state, 'second'), joinBackward, 'ada');
    state = suggest(at(state, 'third'), joinBackward, 'ada');
    expect(suggestionRefusalOf(state)).toBeNull();
    expect(blocksOf(state.doc)).toEqual([
      'deletion:first para',
      'deletion:second para',
      'deletion:third',
      'insertion:first parasecond parathird',
    ]);
    expect(listSuggestions(state.doc)).toHaveLength(1);
    expect(
      state.selection.$from.parent.textBetween(0, state.selection.$from.parent.content.size),
    ).toBe('first parasecond parathird');
    expect(state.selection.$from.parentOffset).toBe('first parasecond para'.length);
    expect(decided(state)).toEqual({
      accepted: ['-:first parasecond parathird'],
      rejected: ['-:first para', '-:second para', '-:third'],
    });
  });

  it('DOCE-SUGGESTIONS-1.9 joins the writer’s new paragraph with the next one by Delete at its end', () => {
    let state = suggestingState([paragraph('one'), paragraph('two')]);
    state = suggest(at(state, 'one', 3), splitBlock, 'ada');
    state = suggest(state, typing('new '), 'ada');
    state = suggest(state, joinForward, 'ada');
    expect(blocksOf(state.doc)).toEqual(['-:one', 'deletion:two', 'insertion:new two']);
    expect(listSuggestions(state.doc)).toHaveLength(1);
    expect(decided(state)).toEqual({
      accepted: ['-:one', '-:new two'],
      rejected: ['-:one', '-:two'],
    });
  });
});

describe('a paragraph typed while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.4 makes the new paragraph and its text one suggestion', () => {
    let state = suggestingState([paragraph('Reports go to the archive.')]);
    state = suggest(at(state, 'archive.', 'archive.'.length), splitBlock, 'ada');
    state = suggest(state, typing('New line one'), 'ada');
    state = suggest(state, splitBlock, 'ada');
    state = suggest(state, typing('New line two'), 'ada');
    const [only, ...rest] = listSuggestions(state.doc);
    expect(rest).toEqual([]);
    expect(only?.inserted).toBe('New line one\nNew line two');
    expect(decided(state).rejected).toEqual(['-:Reports go to the archive.']);
  });
});
