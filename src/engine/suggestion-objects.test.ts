import { splitBlock } from 'prosemirror-commands';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { listSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const text = (value: string, marks?: StoredNode['marks']): StoredNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };
const inserted = (id: string) => [{ type: 'insertion', attrs: { id, author: 'ada' } }];
const deleted = (id: string) => [{ type: 'deletion', attrs: { id, author: 'ada' } }];

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// Each suggestion as its id, its text and its objects.
const listed = (doc: ReturnType<typeof read>) =>
  listSuggestions(doc).map(({ id, inserted: added, deleted: removed, objects }) => ({
    id,
    text: `+${added}-${removed}`,
    objects: objects.map(({ change, type, text: shown }) => `${change} ${type} "${shown}"`),
  }));

describe('listSuggestions, objects without text', () => {
  it('DOCE-COMMENTS-2.48 names a footnote marker, a picture, an equation and a mention a suggestion adds or deletes, with the text each shows', () => {
    const doc = read({
      type: 'paragraph',
      content: [
        text('A note'),
        {
          type: 'footnote',
          attrs: { id: 'n1' },
          content: [text('The note text.')],
          marks: deleted('d1'),
        },
        text(' and '),
        {
          type: 'image',
          attrs: { src: 'a.png', alt: 'A chart', width: 10, height: 10 },
          marks: inserted('i1'),
        },
        { type: 'math', attrs: { source: 'x^2' }, marks: inserted('i2') },
        { type: 'mention', attrs: { id: 'grace', label: 'Grace' }, marks: inserted('i3') },
        { type: 'image', attrs: { src: 'b.png', width: 10, height: 10 }, marks: deleted('d2') },
      ],
    });
    expect(listed(doc)).toEqual([
      { id: 'd1', text: '+-', objects: ['delete footnote_reference "The note text."'] },
      { id: 'i1', text: '+-', objects: ['insert image "A chart"'] },
      { id: 'i2', text: '+-', objects: ['insert math_inline "x^2"'] },
      { id: 'i3', text: '+-', objects: ['insert mention "@Grace"'] },
      { id: 'd2', text: '+-', objects: ['delete image ""'] },
    ]);
  });

  it('DOCE-COMMENTS-2.48 names no object for a paragraph break a suggestion adds, and keeps text it adds or deletes as its text', () => {
    let state = EditorState.create({
      doc: read({ type: 'paragraph', content: [text('Hello there')] }),
    });
    let at = 0;
    state.doc.descendants((node, pos) => {
      if (node.isText) at = pos + node.nodeSize;
      return true;
    });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    splitBlock(state, (tr) => {
      const suggested = suggestTransaction(tr, state, { author: 'ada', newId: () => 'b1' });
      if (suggested) state = state.apply(suggested);
    });
    expect(listed(state.doc)).toEqual([{ id: 'b1', text: '+-', objects: [] }]);
    expect(listSuggestions(state.doc)[0]?.breaks).toEqual(['insert']);
    const words = read({
      type: 'paragraph',
      content: [
        text('Kept '),
        text('gone', deleted('d1')),
        {
          type: 'footnote',
          attrs: { id: 'n1' },
          content: [text('Its note.')],
          marks: deleted('d1'),
        },
      ],
    });
    expect(listed(words)).toEqual([
      { id: 'd1', text: '+-gone', objects: ['delete footnote_reference "Its note."'] },
    ]);
  });
});
