import { EditorState } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createBodySelection } from '../engine/body-selection.js';
import { assignElementIds } from '../engine/element-ids.js';
import { acceptAllSuggestions, rejectAllSuggestions } from '../engine/suggestion-decisions.js';
import { suggestTransaction } from '../engine/suggestions.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { checkDocumentChange } from './guard-content.js';
import { readContentChange } from './room-change-walk.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (words: string): StoredNode => ({ type: 'paragraph', content: [text(words)] });

const CONTENT: StoredNode[] = [
  paragraph('Intro'),
  { type: 'paragraph' },
  { type: 'mathBlock', attrs: { source: 'a^2' } },
  {
    type: 'codeBlock',
    content: [{ type: 'caption', content: [text('Setup')] }, text('x = 1')],
  },
  { type: 'blockquote', content: [paragraph('Quoted')] },
  {
    type: 'orderedList',
    content: [
      { type: 'listItem', content: [paragraph('One')] },
      { type: 'listItem', content: [paragraph('Two')] },
    ],
  },
  paragraph('End'),
];

// The content with every element named, as a room holds it.
function seeded() {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: CONTENT }] },
    documentSchema,
  ).doc;
  const tr = EditorState.create({ doc }).tr;
  let next = 0;
  assignElementIds(tr, { newId: () => `b${String((next += 1)).padStart(7, '0')}` });
  return tr.doc;
}

const writer = { edit: false, suggest: true, comment: false, decide: false };
const decider = { edit: false, suggest: false, comment: false, decide: true };

it('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.13 admits deleting equations, code, quotes and lists with everything, and a decider’s decision on it', () => {
  const before = seeded();
  const state = EditorState.create({ doc: before });
  const all = createBodySelection(before);
  if (!all) throw new Error('The document should have a body.');
  const deleted = state.tr.setSelection(all).deleteSelection();
  const suggested = suggestTransaction(deleted, state, {
    author: 'writer',
    newId: () => 's0000001',
  });
  if (!suggested) throw new Error('Deleting everything should be suggested.');
  assignElementIds(suggested, { newId: () => 'b0000099' });
  const after = suggested.doc;
  expect(checkDocumentChange({ before, after, actor: 'writer', permissions: writer })).toBe(true);
  // The equation and the empty paragraph, which hold no deletion marks, are the writer's too.
  expect(readContentChange(before, after).proposed).toEqual(new Set(['writer']));
  expect(checkDocumentChange({ before, after, actor: 'reader', permissions: writer })).toBe(false);
  for (const command of [acceptAllSuggestions, rejectAllSuggestions]) {
    const pending = EditorState.create({ doc: after });
    let decided = pending.tr;
    command(pending, (tr) => (decided = tr));
    expect(
      checkDocumentChange({
        before: after,
        after: decided.doc,
        actor: 'grace',
        permissions: decider,
      }),
    ).toBe(true);
  }
});

it('DOCE-COLLAB-6.6 DOCE-COLLAB-7.2 DOCE-SUGGESTIONS-1.14 admits a deletion from one paragraph into another across equations, code, quotes and lists, and a decider’s decision on it', () => {
  const before = seeded();
  const state = EditorState.create({ doc: before });
  const positions: number[] = [];
  before.descendants((node, pos) => {
    if (node.isText && (node.text === 'Intro' || node.text === 'End')) positions.push(pos + 2);
    return true;
  });
  const [from, to] = positions;
  if (from === undefined || to === undefined) throw new Error('Both paragraphs should be found.');
  const suggested = suggestTransaction(state.tr.delete(from, to), state, {
    author: 'writer',
    newId: () => 's0000001',
  });
  if (!suggested) throw new Error('The deletion should be suggested.');
  assignElementIds(suggested, { newId: () => 'b0000099' });
  const after = suggested.doc;
  expect(checkDocumentChange({ before, after, actor: 'writer', permissions: writer })).toBe(true);
  // The equation and the empty paragraph, which hold no deletion marks, are the writer's too.
  expect(readContentChange(before, after).proposed).toEqual(new Set(['writer']));
  expect(checkDocumentChange({ before, after, actor: 'reader', permissions: writer })).toBe(false);
  for (const command of [acceptAllSuggestions, rejectAllSuggestions]) {
    const pending = EditorState.create({ doc: after });
    let decided = pending.tr;
    command(pending, (tr) => (decided = tr));
    expect(
      checkDocumentChange({
        before: after,
        after: decided.doc,
        actor: 'grace',
        permissions: decider,
      }),
    ).toBe(true);
    // Only a decider decides it.
    expect(
      checkDocumentChange({
        before: after,
        after: decided.doc,
        actor: 'grace',
        permissions: writer,
      }),
    ).toBe(false);
  }
});
