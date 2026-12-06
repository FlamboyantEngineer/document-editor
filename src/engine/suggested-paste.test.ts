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
import { createElementIds } from './element-ids.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { getSuggestionRefusal } from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';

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

// The marks on the text node that holds a text, with their writers.
const textMarks = (state: EditorState, value: string) => {
  let marks: string[] = [];
  state.doc.descendants((node) => {
    if (node.isText && node.text?.includes(value))
      marks = node.marks.map(({ type, attrs }) => `${type.name}=${String(attrs.dataAuthor ?? '')}`);
    return true;
  });
  return marks;
};

const original = () =>
  suggestingState([paragraph('first half second half'), paragraph('next line')]);

describe('pasting paragraphs while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.12 suggests a paste inside a paragraph as a break with the pasted paragraphs between its halves, copying no text', () => {
    const state = original();
    const pasted = suggest(at(state, ' second'), pasting('one', 'two', 'three'), 'ada');
    expect(getSuggestionRefusal(pasted)).toBeNull();
    expect(blocksOf(pasted.doc)).toEqual([
      '-:first halfone',
      'insertion:two',
      '¶+:three second half',
      '-:next line',
    ]);
    // The first half keeps its element; the text after the paste moved, unmarked.
    expect(pasted.doc.firstChild?.attrs.dataId).toBe(state.doc.firstChild?.attrs.dataId);
    expect(textMarks(pasted, ' second half')).toEqual([]);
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

  it('DOCE-SUGGESTIONS-1.12 suggests pasting over a selection across paragraphs as a deletion and a paste where it ends', () => {
    const state = original();
    const from = positionOf(state.doc, ' second');
    const to = positionOf(state.doc, ' line');
    const pasted = suggest(select(state, from, to), pasting('one', 'two'), 'ada');
    expect(getSuggestionRefusal(pasted)).toBeNull();
    expect(blocksOf(pasted.doc)).toEqual(['-:first half second half', '¶-:nextone', '¶+:two line']);
    expect(decided(pasted)).toEqual({
      accepted: ['-:first halfone', '-:two line'],
      rejected: ['-:first half second half', '-:next line'],
    });
    expect(run(pasted, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.12 pastes into the writer’s own suggested paragraph outright, in its suggestion', () => {
    const state = original();
    const end = positionOf(state.doc, 'next line') + 'next line'.length;
    const split = suggest(select(state, end), splitBlock, 'ada');
    const added = suggest(split, typing('added'), 'ada');
    const pasted = suggest(at(added, 'added', 2), pasting('one', 'two'), 'ada');
    expect(getSuggestionRefusal(pasted)).toBeNull();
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
    expect(getSuggestionRefusal(pasted)).toBeNull();
    expect(
      listSuggestions(pasted.doc)
        .map((each) => each.author)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['ada', 'grace']);
    const accepted = run(pasted, acceptAllSuggestions);
    expect(blocksOf(accepted.doc)).toEqual(['-:first halfone', '-:two second part', '-:next line']);
  });

  it('DOCE-SUGGESTIONS-1.12 suggests a paste over another writer’s suggestion as typing over it is', () => {
    const state = original();
    const from = positionOf(state.doc, 'second');
    const replaced = suggest(select(state, from, from + 6), typing('other'), 'grace');
    const start = positionOf(replaced.doc, 'half');
    const pasted = suggest(
      select(replaced, start, positionOf(replaced.doc, ' half', 1)),
      pasting('one', 'two'),
      'ada',
    );
    expect(getSuggestionRefusal(pasted)).toBeNull();
    expect(decided(pasted)).toEqual({
      accepted: ['-:first one', '-:two half', '-:next line'],
      rejected: ['-:first half second half', '-:next line'],
    });
  });

  it('DOCE-SUGGESTIONS-1.12 suggests a paste in a paragraph that starts with another writer’s struck text', () => {
    const state = suggestingState([
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Struck',
            marks: [{ type: 'deletion', attrs: { id: 'g1', author: 'grace' } }],
          },
          { type: 'text', text: ' rest of it' },
        ],
      },
    ]);
    const pasted = suggest(at(state, ' of it'), pasting('one', 'two'), 'ada');
    expect(getSuggestionRefusal(pasted)).toBeNull();
    expect(blocksOf(pasted.doc)).toEqual(['-:Struck restone', '¶+:two of it']);
    expect(decided(pasted)).toEqual({
      accepted: ['-: restone', '-:two of it'],
      rejected: ['-:Struck rest of it'],
    });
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
    expect(getSuggestionRefusal(pasted)?.reason).toBe('block');
  });

  it('DOCE-SUGGESTIONS-1.12 names pasted paragraphs a caption cannot hold as blocks, not a change of structure', () => {
    const state = suggestingState([
      {
        type: 'figure',
        attrs: { src: 'sample.png', width: 10, height: 10 },
        content: [{ type: 'caption', content: [{ type: 'text', text: 'Valve caption' }] }],
      },
    ]);
    const pasted = suggest(at(state, ' caption'), pasting('one', 'two'), 'ada');
    expect(getSuggestionRefusal(pasted)?.reason).toBe('block');
  });
});

describe('who wrote the text a paste moves', () => {
  it('DOCE-SUGGESTIONS-1.12 moves the text after the paste into its new block with its writers, as a split does', () => {
    const contributor = {
      type: 'contributor',
      attrs: { author: 'assistant', aiSession: 'session-1' },
    };
    const insertion = { type: 'insertion', attrs: { id: 'b0000001', author: 'assistant' } };
    const state = suggestingState(
      [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Faults are logged' },
            { type: 'text', text: ' with their time', marks: [contributor, insertion] },
          ],
        },
      ],
      [createElementIds({ author: () => 'ada' })],
    );
    // As the editor applies it, with the plugins that mark what the writer inserted as theirs.
    const caret = at(state, ' are logged');
    let pasted = caret;
    void pasting('one', 'two')(caret, (tr) => {
      const suggested = suggestTransaction(tr, caret, { author: 'ada', newId: () => 'c0000001' });
      if (suggested) pasted = caret.applyTransaction(suggested).state;
    });
    expect(textMarks(pasted, ' with their time')).toEqual([
      'contributor=assistant',
      'insertion=assistant',
    ]);
  });
});
