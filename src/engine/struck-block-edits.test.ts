import { deleteSelection, splitBlock } from 'prosemirror-commands';
import type { Command, EditorState } from 'prosemirror-state';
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
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { keepStruckBlocks, suggestionRefusalOf } from './suggestion-refusal.js';
import { markRemote } from './transaction-kind.js';

// Ada suggests splitting "Reports go to the desk." before " the desk".
function adaSplits(): EditorState {
  const state = suggestingState([paragraph('Reports go to the desk.')]);
  return suggest(select(state, positionOf(state.doc, ' the desk')), splitBlock, 'ada');
}

// Runs a command as a writer who is not suggesting: the state after it, or with the refusal
// recorded in its place.
function edit(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => (next = state.apply(keepStruckBlocks(tr, state))));
  return next;
}

// The struck original is the first block, the halves the two after it.
const inOriginal = (state: EditorState, value: string) =>
  select(state, positionOf(state.doc, value, 0));

describe('editing a pending split without suggesting', () => {
  it('DOCE-SUGGESTIONS-1.8 refuses typing in the struck original, which accepting the split would lose', () => {
    const split = adaSplits();
    const typed = edit(inOriginal(split, 'go'), typing('XX'));
    expect(typed.doc.eq(split.doc)).toBe(true);
    expect(suggestionRefusalOf(typed)?.reason).toBe('struck');
    // Nothing the writer typed is lost whichever way the split is decided.
    expect(blocksOf(run(typed, acceptAllSuggestions).doc)).toEqual([
      '-:Reports go to',
      '-: the desk.',
    ]);
    expect(blocksOf(run(typed, rejectAllSuggestions).doc)).toEqual(['-:Reports go to the desk.']);
  });

  it('DOCE-SUGGESTIONS-1.8 refuses deleting inside the struck original', () => {
    const split = adaSplits();
    const from = positionOf(split.doc, 'go');
    const deleted = edit(select(split, from, from + 2), deleteSelection);
    expect(deleted.doc.eq(split.doc)).toBe(true);
    expect(suggestionRefusalOf(deleted)?.reason).toBe('struck');
  });

  it('DOCE-SUGGESTIONS-1.8 keeps typing in a half of the split, which accepting it keeps', () => {
    const split = adaSplits();
    const typed = edit(select(split, positionOf(split.doc, 'go', 1)), typing('XX'));
    expect(suggestionRefusalOf(typed)).toBeNull();
    expect(blocksOf(run(typed, acceptAllSuggestions).doc)).toEqual([
      '-:Reports XXgo to',
      '-: the desk.',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.8 lets a remote change and a decision edit the struck original', () => {
    const split = adaSplits();
    const at = positionOf(split.doc, 'go');
    const remote = markRemote(split.tr.insertText('XX', at));
    expect(keepStruckBlocks(remote, split)).toBe(remote);
    let decided = split;
    acceptAllSuggestions(split, (tr) => (decided = split.apply(keepStruckBlocks(tr, split))));
    expect(blocksOf(decided.doc)).toEqual(['-:Reports go to', '-: the desk.']);
  });
});
