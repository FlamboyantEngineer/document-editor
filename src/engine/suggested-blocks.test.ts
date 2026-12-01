import { deleteSelection, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { listSuggestions } from './suggestion-decisions.js';
import {
  createSuggestionRefusal,
  markSuggestionRefused,
  suggestionRefusalOf,
} from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});

function stateOf(...content: StoredNode[]): EditorState {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content }] },
    documentSchema,
  ).doc;
  return EditorState.create({ doc, plugins: [createSuggestionRefusal()] });
}

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

function select(state: EditorState, from: number, to = from) {
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}

let ids = 0;

// Runs a command in suggest mode by `author`: the state after it, a refusal recorded in its place.
function suggest(state: EditorState, command: Command, author: string): EditorState {
  let next = state;
  command(state, (tr) => {
    const rewritten = suggestTransaction(tr, state, {
      author,
      newId: () => (ids += 1).toString(16).padStart(8, '0'),
    });
    next = state.apply(rewritten ?? markSuggestionRefused(state, tr));
  });
  return next;
}

const typing =
  (text: string): Command =>
  (state, dispatch) => {
    dispatch?.(state.tr.insertText(text));
    return true;
  };

// Grace suggests replacing "every" with "each".
function graceReplaces(): EditorState {
  const state = stateOf(paragraph('The log keeps every report for ninety days.'));
  const at = positionOf(state.doc, 'every');
  return suggest(select(state, at, at + 'every'.length), typing('each'), 'grace');
}

describe('a suggested split of a paragraph holding a pending suggestion', () => {
  it('DOCE-SUGGESTIONS-1.4 refuses to split a paragraph that holds another writer’s suggestion', () => {
    const state = graceReplaces();
    const before = listSuggestions(state.doc);
    const after = suggest(select(state, positionOf(state.doc, ' ninety')), splitBlock, 'ada');
    expect(after.doc.eq(state.doc)).toBe(true);
    expect(listSuggestions(after.doc)).toEqual(before);
    expect(suggestionRefusalOf(after)?.reason).toBe('pending');
  });

  it('DOCE-SUGGESTIONS-1.4 refuses to split a paragraph that holds another writer’s deletion', () => {
    const state = stateOf(paragraph('The log keeps every report for ninety days.'));
    const at = positionOf(state.doc, 'every ');
    const deleted = suggest(select(state, at, at + 'every '.length), deleteSelection, 'grace');
    const after = suggest(select(deleted, positionOf(deleted.doc, ' ninety')), splitBlock, 'ada');
    expect(after.doc.eq(deleted.doc)).toBe(true);
    expect(suggestionRefusalOf(after)?.reason).toBe('pending');
  });

  it('DOCE-SUGGESTIONS-1.4 still splits a paragraph that holds only the writer’s own insertion', () => {
    const state = stateOf(paragraph('The log keeps every report for ninety days.'));
    const typed = suggest(select(state, positionOf(state.doc, 'every')), typing('nearly '), 'ada');
    const after = suggest(select(typed, positionOf(typed.doc, ' ninety')), splitBlock, 'ada');
    expect(suggestionRefusalOf(after)).toBeNull();
    const kinds: unknown[] = [];
    after.doc.descendants((node) => {
      if (node.isTextblock) kinds.push(node.attrs.suggestionSplitKind);
      return !node.isTextblock;
    });
    expect(kinds).toEqual(['deletion', 'insertion', 'insertion']);
  });

  it('DOCE-SUGGESTIONS-1.5 still splits at the end of a paragraph holding another writer’s suggestion', () => {
    const state = graceReplaces();
    const end = positionOf(state.doc, 'days.') + 'days.'.length;
    const after = suggest(select(state, end), splitBlock, 'ada');
    expect(suggestionRefusalOf(after)).toBeNull();
    expect(listSuggestions(after.doc).map((each) => each.author)).toEqual(['grace', 'ada']);
  });
});
