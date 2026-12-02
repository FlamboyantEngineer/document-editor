import { splitBlock } from 'prosemirror-commands';
import { Fragment, Slice } from 'prosemirror-model';
import type { Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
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
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { suggestionRefusalOf } from './suggestion-refusal.js';

// Pastes paragraphs, as the clipboard gives them: open at both ends by one level.
const pasting =
  (...texts: string[]): Command =>
  (state, dispatch) => {
    const blocks = texts.map((text) =>
      documentSchema.node('paragraph', null, text ? documentSchema.text(text) : undefined),
    );
    dispatch?.(state.tr.replaceSelection(new Slice(Fragment.from(blocks), 1, 1)));
    return true;
  };

const at = (state: EditorState, value: string, offset = 0) =>
  select(state, positionOf(state.doc, value) + offset);

const decided = (state: EditorState) => ({
  accepted: blocksOf(run(state, acceptAllSuggestions).doc),
  rejected: blocksOf(run(state, rejectAllSuggestions).doc),
});

const original = () =>
  suggestingState([paragraph('first half second half'), paragraph('next line')]);

describe('pasting paragraphs while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.12 suggests a paste inside a paragraph as a split with the pasted paragraphs between its halves', () => {
    const state = original();
    const pasted = suggest(at(state, ' second'), pasting('one', 'two', 'three'), 'ada');
    expect(suggestionRefusalOf(pasted)).toBeNull();
    expect(blocksOf(pasted.doc)).toEqual([
      'deletion:first half second half',
      'insertion:first halfone',
      'insertion:two',
      'insertion:three second half',
      '-:next line',
    ]);
    expect(listSuggestions(pasted.doc)).toHaveLength(1);
    expect(decided(pasted)).toEqual({
      accepted: ['-:first halfone', '-:two', '-:three second half', '-:next line'],
      rejected: ['-:first half second half', '-:next line'],
    });
    expect(run(pasted, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
    expect(pasted.selection.from).toBe(positionOf(pasted.doc, 'three') + 'three'.length);
  });

  it('DOCE-SUGGESTIONS-1.12 joins the pasted text to a paragraph’s end and adds the other paragraphs after it', () => {
    const state = original();
    const end = positionOf(state.doc, 'first half second half') + 'first half second half'.length;
    const pasted = suggest(select(state, end), pasting('one', 'two'), 'ada');
    expect(blocksOf(pasted.doc)).toEqual([
      '-:first half second halfone',
      'insertion:two',
      '-:next line',
    ]);
    expect(decided(pasted)).toEqual({
      accepted: ['-:first half second halfone', '-:two', '-:next line'],
      rejected: ['-:first half second half', '-:next line'],
    });
    expect(pasted.selection.from).toBe(positionOf(pasted.doc, 'two') + 'two'.length);
  });

  it('DOCE-SUGGESTIONS-1.12 joins the pasted text to a paragraph’s start and adds the other paragraphs before it', () => {
    const state = original();
    const pasted = suggest(at(state, 'next line'), pasting('one', 'two'), 'ada');
    expect(blocksOf(pasted.doc)).toEqual([
      '-:first half second half',
      'insertion:one',
      '-:twonext line',
    ]);
    expect(decided(pasted)).toEqual({
      accepted: ['-:first half second half', '-:one', '-:twonext line'],
      rejected: ['-:first half second half', '-:next line'],
    });
  });

  it('DOCE-SUGGESTIONS-1.12 suggests pasting over a selection across paragraphs', () => {
    const state = original();
    const from = positionOf(state.doc, ' second');
    const to = positionOf(state.doc, ' line');
    const pasted = suggest(select(state, from, to), pasting('one', 'two'), 'ada');
    expect(suggestionRefusalOf(pasted)).toBeNull();
    expect(decided(pasted)).toEqual({
      accepted: ['-:first halfone', '-:two line'],
      rejected: ['-:first half second half', '-:next line'],
    });
  });

  it('DOCE-SUGGESTIONS-1.12 pastes into the writer’s own suggested paragraph outright, in its suggestion', () => {
    const state = original();
    const end = positionOf(state.doc, 'next line') + 'next line'.length;
    const split = suggest(select(state, end), splitBlock, 'ada');
    const added = suggest(split, typing('added'), 'ada');
    const pasted = suggest(at(added, 'added', 2), pasting('one', 'two'), 'ada');
    expect(suggestionRefusalOf(pasted)).toBeNull();
    expect(listSuggestions(pasted.doc)).toHaveLength(1);
    expect(decided(pasted)).toEqual({
      accepted: ['-:first half second half', '-:next line', '-:adone', '-:twoded'],
      rejected: ['-:first half second half', '-:next line'],
    });
  });

  it('DOCE-SUGGESTIONS-1.12 keeps another writer’s suggestion in the text the paste keeps', () => {
    const state = original();
    const last = positionOf(state.doc, 'second half') + 7;
    const replaced = suggest(select(state, last, last + 4), typing('part'), 'grace');
    const pasted = suggest(at(replaced, ' second'), pasting('one', 'two'), 'ada');
    expect(suggestionRefusalOf(pasted)).toBeNull();
    expect(
      listSuggestions(pasted.doc)
        .map((each) => each.author)
        .sort(),
    ).toEqual(['ada', 'grace']);
    const accepted = run(pasted, acceptAllSuggestions);
    expect(blocksOf(accepted.doc)).toEqual(['-:first halfone', '-:two second part', '-:next line']);
  });

  it('DOCE-SUGGESTIONS-1.12 refuses a paste over another writer’s suggestion', () => {
    const state = original();
    const from = positionOf(state.doc, 'second');
    const replaced = suggest(select(state, from, from + 6), typing('other'), 'grace');
    const start = positionOf(replaced.doc, 'half');
    const pasted = suggest(
      select(replaced, start, positionOf(replaced.doc, 'next line') - 2),
      pasting('one', 'two'),
      'ada',
    );
    expect(suggestionRefusalOf(pasted)?.reason).toBe('pending');
    expect(pasted.doc.eq(replaced.doc)).toBe(true);
  });
});

describe('why a paste of paragraphs is refused while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.12 names a pasted block no suggestion can insert', () => {
    const node = documentSchema.node.bind(documentSchema);
    const line = (value: string) => node('paragraph', null, documentSchema.text(value));
    const list = node('bullet_list', null, node('list_item', null, line('item')));
    const slice = new Slice(Fragment.from([line('one'), list, line('two')]), 1, 1);
    const state = at(original(), ' second');
    const pasted = suggest(state, (s, d) => (d?.(s.tr.replaceSelection(slice)), true), 'ada');
    expect(suggestionRefusalOf(pasted)?.reason).toBe('block');
  });
});
