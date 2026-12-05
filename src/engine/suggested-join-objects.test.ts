import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { isFields, isString } from '../utils/value-guards.js';
import {
  acceptAllSuggestions,
  acceptSuggestion,
  listSuggestions,
  rejectAllSuggestions,
  rejectSuggestion,
} from './suggestion-decisions.js';
import { suggestionRefusalReason } from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });
const figure: StoredNode = {
  type: 'figure',
  attrs: { src: 'https://example.test/a.png', alt: 'A', width: 40, height: 30 },
  content: [{ type: 'caption', content: [text('Valve')] }],
};
const equation: StoredNode = { type: 'mathBlock', attrs: { source: 'a^2' } };
const code: StoredNode = {
  type: 'codeBlock',
  content: [{ type: 'caption', content: [text('Setup')] }, text('x = 1')],
};
const quote: StoredNode = { type: 'blockquote', content: [paragraph('Quoted')] };
const list: StoredNode = {
  type: 'bulletList',
  content: [
    { type: 'listItem', content: [paragraph('One')] },
    { type: 'listItem', content: [{ type: 'paragraph' }] },
  ],
};
const table: StoredNode = {
  type: 'table',
  content: [
    {
      type: 'tableRow',
      content: [{ type: 'tableCell', content: [paragraph('Cell')] }],
    },
  ],
};

const stateOf = (content: StoredNode[]) =>
  EditorState.create({
    doc: readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema)
      .doc,
  });

// Where a text starts in a document, plus an offset into it.
function at(doc: ProseMirrorNode, value: string, offset = 0): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value) + offset;
    return found < 0;
  });
  if (found < 0) throw new Error(`No text "${value}".`);
  return found;
}

let ids = 0;
// A change made while suggesting, as Ada, or null when suggest mode refuses it.
function suggest(state: EditorState, change: (tr: Transaction) => void): EditorState | null {
  const tr = state.tr;
  change(tr);
  const suggested = suggestTransaction(tr, state, {
    author: 'ada',
    newId: () => `s${String((ids += 1))}`,
  });
  return suggested ? state.apply(suggested) : null;
}

// The body's blocks, outermost first, each with its suggested-block kind, and ¶+ or ¶- after a
// suggested paragraph break.
function shape(doc: ProseMirrorNode): string[] {
  const shown: string[] = [];
  doc.descendants((node) => {
    if (['page_section', 'page', 'page_content'].includes(node.type.name)) return true;
    if (node.type.name.startsWith('page_')) return false;
    const kind: unknown = node.attrs.suggestionSplitKind;
    const pending: unknown = node.attrs.suggestionBreak;
    const change = isFields(pending) ? pending.change : null;
    const lead = change ? (change === 'insert' ? '¶+' : '¶-') : '';
    const name = isString(kind) ? `${node.type.name}[${kind}]` : node.type.name + lead;
    shown.push(node.isTextblock ? `${name} ${node.textContent}` : name);
    return !node.isTextblock && !kind;
  });
  return shown;
}

const decided = (state: EditorState, command: typeof acceptAllSuggestions) => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
};

// The blocks a change leaves when it is made directly, not suggested.
const direct = (state: EditorState, change: (tr: Transaction) => void) => {
  const tr = state.tr;
  change(tr);
  return shape(tr.doc);
};

const OBJECTS: readonly (readonly [string, StoredNode, string, string])[] = [
  ['a figure', figure, 'figure[deletion]', 'Valve'],
  ['an equation', equation, 'math_display[deletion] a^2', 'sounds'],
  ['a code block', code, 'code_figure[deletion]', 'Setup'],
  ['a table', table, 'table_figure[deletion]', 'Cell'],
];
const change = (tr: Transaction) => tr.delete(at(tr.doc, 'alarm', 6), at(tr.doc, 'after', 6));

const deleteStartToFinish = (tr: Transaction) =>
  tr.delete(at(tr.doc, 'Start'), at(tr.doc, 'Finish', 'Finish'.length));

describe('A join across objects while suggesting', () => {
  it.each(OBJECTS)(
    'DOCE-SUGGESTIONS-1.14 suggests deleting %s between two paragraphs, from the middle of one into the other',
    (_name, object, struck, words) => {
      const state = stateOf([paragraph('The alarm sounds'), object, paragraph('Text after it')]);
      const after = suggest(state, change);
      if (!after) throw new Error('The deletion should be suggested.');
      expect(shape(after.doc)).toEqual([
        'paragraph The alarm sounds',
        struck,
        'paragraph¶- Text after it',
      ]);
      const suggestions = listSuggestions(after.doc);
      expect(suggestions).toHaveLength(1);
      // An object's text, as a caption's or a cell's, is struck with it, so the card reads what goes.
      expect(suggestions[0]?.deleted).toContain(words);
      expect(shape(decided(after, acceptAllSuggestions).doc)).toEqual(direct(state, change));
      expect(decided(after, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
    },
  );

  it('DOCE-SUGGESTIONS-1.14 DOCE-SUGGESTIONS-1.13 suggests deleting whole paragraphs with every object, quote, list and empty paragraph between, and accepting leaves one empty paragraph', () => {
    const state = stateOf([
      paragraph('Start'),
      { type: 'paragraph' },
      figure,
      equation,
      code,
      quote,
      list,
      table,
      paragraph('Finish'),
    ]);
    const after = suggest(state, deleteStartToFinish);
    if (!after) throw new Error('The deletion should be suggested.');
    expect(shape(after.doc)).toEqual([
      'paragraph Start',
      'paragraph¶- ',
      'figure[deletion]',
      'math_display[deletion] a^2',
      'code_figure[deletion]',
      'blockquote',
      'paragraph[deletion] Quoted',
      'bullet_list',
      'list_item',
      'paragraph[deletion] One',
      'list_item',
      'paragraph ',
      'table_figure[deletion]',
      'paragraph¶- Finish',
    ]);
    expect(listSuggestions(after.doc)).toHaveLength(1);
    expect(shape(decided(after, acceptAllSuggestions).doc)).toEqual(['paragraph ']);
    expect(shape(decided(after, acceptAllSuggestions).doc)).toEqual(
      direct(state, deleteStartToFinish),
    );
    expect(decided(after, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.14 joins what is typed over the selection with the text around it', () => {
    const state = stateOf([paragraph('Before'), equation, paragraph('After')]);
    const after = suggest(state, (tr) =>
      tr.insertText('new', at(tr.doc, 'Before', 3), at(tr.doc, 'After', 2)),
    );
    if (!after) throw new Error('The replacement should be suggested.');
    expect(shape(decided(after, acceptAllSuggestions).doc)).toEqual(['paragraph Befnewter']);
    expect(decided(after, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.14 DOCE-SUGGESTIONS-1.5 refuses a join over an object another writer already suggested deleting', () => {
    const state = stateOf([paragraph('Before'), equation, paragraph('After')]);
    let pos = -1;
    state.doc.descendants((node, offset) => {
      if (node.type.name === 'math_display') pos = offset;
      return pos < 0;
    });
    const node = state.doc.nodeAt(pos);
    if (!node) throw new Error('The equation should be found.');
    const pending = state.apply(
      state.tr.setNodeMarkup(pos, null, {
        ...node.attrs,
        suggestionSplitKind: 'deletion',
        suggestionSplitId: 'grace1',
        dataAuthor: 'grace',
      }),
    );
    const tr = pending.tr.delete(at(pending.doc, 'Before', 3), at(pending.doc, 'After', 2));
    expect(suggestTransaction(tr, pending, { author: 'ada' })).toBeNull();
    expect(suggestionRefusalReason(tr)).not.toBeNull();
  });
});

// Deletes from `from` (plus an offset) to `to` (plus an offset) as Ada, and gives what suggest
// mode made of it and why it refused, if it did.
function deleteAcross(
  content: StoredNode[],
  [from, fromOffset]: [string, number],
  [to, toOffset]: [string, number],
) {
  const state = stateOf(content);
  const tr = state.tr.delete(at(state.doc, from, fromOffset), at(state.doc, to, toOffset));
  const suggested = suggestTransaction(tr, state, { author: 'ada', newId: () => 'sada0001' });
  return { suggested, reason: suggested ? null : suggestionRefusalReason(tr, { author: 'ada' }) };
}

const marked = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

// Ada's suggestion alone, accepted or rejected.
const decideAda = (state: EditorState, accept: boolean) => {
  const id = listSuggestions(state.doc).find((each) => each.author === 'ada')?.id ?? '';
  let next = state;
  (accept ? acceptSuggestion(id) : rejectSuggestion(id))(state, (tr) => (next = state.apply(tr)));
  return next;
};

const inserted = (value: string, author: string): StoredNode => ({
  type: 'text',
  text: value,
  marks: [{ type: 'insertion', attrs: { id: `s-${author}`, author } }],
});

describe('A join over another writer’s suggestion while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.9 joins over another writer’s pending insertion, which nothing copies and stays theirs', () => {
    const content = [
      paragraph('The system shall report each fault.'),
      marked(text('The '), inserted('new ', 'grace'), text('operator acknowledges each alarm.')),
    ];
    const { suggested } = deleteAcross(content, ['each fault', 10], ['acknowledges', 12]);
    if (!suggested) throw new Error('The join should be suggested.');
    const state = stateOf(content);
    const after = state.apply(suggested);
    expect(listSuggestions(after.doc).map((each) => each.author)).toEqual(['ada', 'grace']);
    expect(decideAda(after, false).doc.eq(state.doc)).toBe(true);
    expect(shape(decideAda(after, true).doc)).toEqual([
      'paragraph The system shall report each fault each alarm.',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.14 joins across a list into an assistant’s pending insertion, which stays theirs', () => {
    const content = [
      paragraph('The operator acknowledges each alarm.'),
      list,
      marked(text('Reports follow'), inserted(' with their time', 'assistant'), text('.')),
    ];
    for (const end of [
      ['their time', 10],
      ['Reports follow', 7],
    ] as [string, number][]) {
      const { suggested } = deleteAcross(content, ['acknowledges', 12], end);
      if (!suggested) throw new Error('The join should be suggested.');
      const state = stateOf(content);
      const after = state.apply(suggested);
      expect(listSuggestions(after.doc).map((each) => each.author)).toContain('assistant');
      expect(decideAda(after, false).doc.eq(state.doc)).toBe(true);
      expect(shape(decideAda(after, true).doc)).toHaveLength(1);
    }
  });

  it('DOCE-SUGGESTIONS-1.9 joins over the writer’s own pending insertion, which goes with the join', () => {
    const { suggested } = deleteAcross(
      [
        paragraph('The system shall report each fault.'),
        marked(text('The '), inserted('new ', 'ada'), text('operator acknowledges each alarm.')),
      ],
      ['each fault', 10],
      ['acknowledges', 12],
    );
    expect(suggested).not.toBeNull();
  });
});
