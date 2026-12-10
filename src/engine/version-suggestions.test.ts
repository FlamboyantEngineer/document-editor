import { joinBackward, splitBlock, toggleMark } from 'prosemirror-commands';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { insertFootnote } from './footnotes.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';
import { type CompareSuggestions, compareVersions } from './version-compare.js';

// A schema part or node the test needs.
function required<Value>(value: Value | null | undefined): Value {
  if (value === null || value === undefined) throw new Error('missing');
  return value;
}

const paragraph = (id: string, value: string): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: value }],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

function positionOf(doc: ProseMirrorNode, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

// The state after a command run as a suggestion, its text selected first.
function suggested(doc: ProseMirrorNode, command: Command, [from, to]: [number, number]) {
  let state = EditorState.create({ doc });
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  let ids = 0;
  command(state, (tr) => {
    const rewritten = suggestTransaction(tr, state, {
      author: 'writer',
      newId: () => `s${String((ids += 1)).padStart(7, '0')}`,
    });
    if (rewritten) state = state.apply(rewritten);
  });
  return state;
}

const decided = (state: EditorState, command: Command) => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next.doc;
};

const brief = (older: ProseMirrorNode, newer: ProseMirrorNode, suggestions: CompareSuggestions) =>
  compareVersions(older, newer, { suggestions }).map(({ kind, id, text }) => [kind, id, text]);

// Comparing a pending suggestion read one way gives what comparing the document decided that way
// gives.
function expectReadAsDecided(older: ProseMirrorNode, state: EditorState) {
  expect(brief(older, state.doc, 'rejected')).toEqual(
    brief(older, decided(state, rejectAllSuggestions), 'rejected'),
  );
  expect(brief(older, state.doc, 'accepted')).toEqual(
    brief(older, decided(state, acceptAllSuggestions), 'accepted'),
  );
}

describe('pending suggestions in a comparison', () => {
  it('DOCE-VERSIONS-1.4 reads a pending formatting suggestion as rejected, like other suggestions', () => {
    const older = read(paragraph('a0000001', 'alpha beta gamma'));
    const from = positionOf(older, 'beta');
    const state = suggested(older, toggleMark(required(documentSchema.marks.strong)), [
      from,
      from + 4,
    ]);
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expect(brief(older, state.doc, 'accepted')).toEqual([
      ['formatting', 'a0000001', 'alpha beta gamma'],
    ]);
    expectReadAsDecided(older, state);
  });

  it('DOCE-VERSIONS-1.4 reads a pending change of a block kind as rejected, and as made when accepted', () => {
    const older = read(paragraph('a0000001', 'alpha beta gamma'));
    const pos = positionOf(older, 'alpha') - 1;
    const block = required(older.nodeAt(pos));
    const heading: Command = (state, dispatch) => {
      const type = required(documentSchema.nodes.heading);
      dispatch?.(state.tr.setNodeMarkup(pos, type, { ...block.attrs, level: 2 }));
      return true;
    };
    const state = suggested(older, heading, [pos + 1, pos + 1]);
    expect(state.doc.nodeAt(pos)?.type.name).toBe('heading');
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expect(brief(older, state.doc, 'accepted')).toEqual([
      ['modification', 'a0000001', 'alpha beta gamma'],
    ]);
    expectReadAsDecided(older, state);
  });

  it('DOCE-VERSIONS-1.6 reads a pending split accepted as accepting it does', () => {
    const older = read(paragraph('a0000001', 'alpha beta gamma'), paragraph('a0000002', 'second'));
    const at = positionOf(older, 'beta');
    const state = suggested(older, splitBlock, [at, at]);
    expect(brief(older, state.doc, 'accepted')).toEqual([
      ['modification', 'a0000001', 'alpha '],
      ['insertion', null, 'beta gamma'],
    ]);
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expectReadAsDecided(older, state);
  });

  it('DOCE-VERSIONS-1.6 reads a pending join accepted as accepting it does', () => {
    const older = read(paragraph('a0000001', 'alpha'), paragraph('a0000002', 'second'));
    const at = positionOf(older, 'second');
    const state = suggested(older, joinBackward, [at, at]);
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expect(brief(older, state.doc, 'accepted')).not.toEqual([]);
    expectReadAsDecided(older, state);
  });

  it('DOCE-VERSIONS-1.6 shows no change for a pending footnote read rejected, either way compared', () => {
    const older = read(paragraph('a0000001', 'alpha beta gamma'));
    const at = positionOf(older, ' beta');
    const state = suggested(older, insertFootnote({ newId: () => 'f0000001' }), [at, at]);
    expect(state.doc.eq(older)).toBe(false);
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expect(brief(state.doc, older, 'rejected')).toEqual([]);
  });

  it('DOCE-VERSIONS-1.6 shows no change for a pending split of a paragraph holding math read rejected', () => {
    const older = read({
      type: 'paragraph',
      attrs: { id: 'a0000001' },
      content: [
        { type: 'text', text: 'alpha ' },
        { type: 'math', attrs: { source: 'x^2' } },
        { type: 'text', text: ' beta gamma' },
      ],
    });
    const at = positionOf(older, 'pha');
    const state = suggested(older, splitBlock, [at, at]);
    expect(state.doc.eq(older)).toBe(false);
    expect(brief(older, state.doc, 'rejected')).toEqual([]);
    expect(brief(state.doc, older, 'rejected')).toEqual([]);
    expectReadAsDecided(older, state);
  });
});
