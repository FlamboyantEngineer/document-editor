import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, NodeSelection, TextSelection, type Transaction } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode, writeDocumentFile } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { createBodySelection } from './body-selection.js';
import {
  acceptAllSuggestions,
  listSuggestions,
  rejectAllSuggestions,
} from './suggestion-decisions.js';
import { suggestionRefusalReason } from './suggestion-refusal.js';
import { suggestTransaction } from './suggestions.js';
import { insertTable } from './tables.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const item = (words: string): StoredNode => ({
  type: 'listItem',
  content: [words ? paragraph(text(words)) : { type: 'paragraph' }],
});
const equation: StoredNode = { type: 'mathBlock', attrs: { source: 'a^2' } };
const code = (caption: string): StoredNode => ({
  type: 'codeBlock',
  content: [{ type: 'caption', content: caption ? [text(caption)] : [] }, text('x = 1')],
});

const RICH: StoredNode[] = [
  paragraph(text('Intro')),
  equation,
  code('Setup'),
  { type: 'blockquote', content: [paragraph(text('Quoted'))] },
  { type: 'orderedList', content: [item('One'), item('Two'), item('')] },
  paragraph(text('End')),
];

const docOf = (content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

function selectedAll(content: StoredNode[]): EditorState {
  const doc = docOf(content);
  const selection = createBodySelection(doc);
  if (!selection) throw new Error('The document should have a body.');
  return EditorState.create({ doc, selection });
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

// The body's blocks, outermost first, each with its suggested-block kind.
function shape(doc: ProseMirrorNode): string[] {
  const shown: string[] = [];
  doc.descendants((node) => {
    if (['page_section', 'page', 'page_content'].includes(node.type.name)) return true;
    if (node.type.name.startsWith('page_')) return false;
    const kind: unknown = node.attrs.suggestionSplitKind;
    const name = isString(kind) ? `${node.type.name}[${kind}]` : node.type.name;
    shown.push(node.isTextblock ? `${name} ${node.textContent}` : name);
    return !node.isTextblock;
  });
  return shown;
}

const decided = (state: EditorState, command: typeof acceptAllSuggestions) => {
  let next = state;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
};

// The position of the first node of a type.
function find(doc: ProseMirrorNode, name: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.type.name === name) at = pos;
    return at < 0;
  });
  return at;
}

describe('Whole blocks while suggesting', () => {
  it('DOCE-SUGGESTIONS-1.11 DOCE-SUGGESTIONS-1.13 suggests deleting equations, code, quotes and lists with everything, and accepting empties the document', () => {
    const state = suggest(selectedAll(RICH), (tr) => tr.deleteSelection());
    if (!state) throw new Error('The deletion should be suggested.');
    expect(shape(state.doc)).toEqual([
      'paragraph[insertion] ',
      'paragraph[deletion] Intro',
      'math_display[deletion] a^2',
      'code_figure[deletion]',
      'code_caption Setup',
      'code_block x = 1',
      'blockquote',
      'paragraph[deletion] Quoted',
      'ordered_list',
      'list_item',
      'paragraph[deletion] One',
      'list_item',
      'paragraph[deletion] Two',
      'list_item',
      'paragraph ',
      'paragraph[deletion] End',
    ]);
    expect(listSuggestions(state.doc)).toHaveLength(1);
    expect(shape(decided(state, acceptAllSuggestions).doc)).toEqual(['paragraph ']);
    expect(decided(state, rejectAllSuggestions).doc.eq(selectedAll(RICH).doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.13 keeps a list that keeps text, removing only what the decision removes', () => {
    const listed = selectedAll([
      { type: 'bulletList', content: [item('One'), item('Two')] },
      paragraph(text('End')),
    ]);
    const first = find(listed.doc, 'list_item');
    // Deleting the first item's text only leaves the list, its first item empty.
    const partial = suggest(listed, (tr) => tr.delete(first + 2, first + 2 + 'One'.length));
    if (!partial) throw new Error('The deletion should be suggested.');
    expect(shape(decided(partial, acceptAllSuggestions).doc)).toEqual([
      'bullet_list',
      'list_item',
      'paragraph ',
      'list_item',
      'paragraph Two',
      'paragraph End',
    ]);
  });

  it('DOCE-SUGGESTIONS-1.4 DOCE-SUGGESTIONS-1.13 keeps a list item whose empty paragraph a decision leaves, as it was', () => {
    // A block put in place of an empty list item's paragraph goes after it, with no second empty
    // paragraph; rejecting it leaves the item and its empty paragraph where they were.
    const listed = selectedAll([
      { type: 'bulletList', content: [item('One'), item('')] },
      paragraph(text('End')),
    ]);
    let empty = -1;
    listed.doc.descendants((node, pos) => {
      if (empty < 0 && node.type.name === 'paragraph' && node.content.size === 0) empty = pos + 1;
      return empty < 0;
    });
    const placed = listed.apply(listed.tr.setSelection(TextSelection.create(listed.doc, empty)));
    let suggested: Transaction | null = null;
    insertTable({ rows: 1, columns: 1 })(placed, (tr) => {
      suggested = suggestTransaction(tr, placed, { author: 'ada', newId: () => 's0000049' });
    });
    if (!suggested) throw new Error('The insertion should be suggested.');
    const inserted = placed.apply(suggested);
    expect(shape(inserted.doc)).toEqual([
      'bullet_list',
      'list_item',
      'paragraph One',
      'list_item',
      'paragraph ',
      'table_figure[insertion]',
      'table_caption ',
      'table',
      'table_row',
      'table_header',
      'paragraph ',
      'paragraph End',
    ]);
    expect(decided(inserted, rejectAllSuggestions).doc.eq(placed.doc)).toBe(true);
    expect(shape(decided(inserted, acceptAllSuggestions).doc)).toContain('table_figure');
  });

  it('DOCE-SUGGESTIONS-1.4 suggests deleting a selected code block as a block, named by its caption', () => {
    const state = EditorState.create({ doc: docOf([paragraph(text('Intro')), code('Setup')]) });
    const at = find(state.doc, 'code_figure');
    const after = suggest(state, (tr) =>
      tr.setSelection(NodeSelection.create(tr.doc, at)).deleteSelection(),
    );
    if (!after) throw new Error('The deletion should be suggested.');
    expect(shape(after.doc)).toContain('code_figure[deletion]');
    expect(shape(decided(after, acceptAllSuggestions).doc)).toEqual(['paragraph Intro']);
    expect(decided(after, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
  });

  it('DOCE-SUGGESTIONS-1.4 DOCE-SUGGESTIONS-1.16 suggests deleting a code block with no caption, its code naming the writer', () => {
    const state = EditorState.create({ doc: docOf([paragraph(text('Intro')), code('')]) });
    const at = find(state.doc, 'code_figure');
    const after = suggest(state, (tr) =>
      tr.setSelection(NodeSelection.create(tr.doc, at)).deleteSelection(),
    );
    if (!after) throw new Error('The deletion should be suggested.');
    expect(shape(after.doc)).toContain('code_figure[deletion]');
    expect(decided(after, rejectAllSuggestions).doc.eq(state.doc)).toBe(true);
  });

  it.each([['an equation block', [paragraph(text('Intro')), equation], 'math_display']])(
    'DOCE-SUGGESTIONS-1.5 refuses deleting %s alone, which nothing names as the writer’s, saying why',
    (_name, content, type) => {
      const state = EditorState.create({ doc: docOf(content) });
      const at = find(state.doc, type);
      const tr = state.tr.setSelection(NodeSelection.create(state.doc, at)).deleteSelection();
      expect(suggestTransaction(tr, state, { author: 'ada' })).toBeNull();
      expect(suggestionRefusalReason(tr)).toBe('object');
    },
  );

  it('DOCE-FORMAT-1.1 DOCE-SCHEMA-2.1 stores a code block’s and an equation’s suggestion on them, and reads them back', () => {
    const state = suggest(selectedAll(RICH), (tr) => tr.deleteSelection());
    if (!state) throw new Error('The deletion should be suggested.');
    const file = writeDocumentFile(state.doc);
    const stored = file.sections[0]?.content ?? [];
    const of = (type: string) => stored.find((node) => node.type === type)?.attrs;
    expect(of('codeBlock')).toMatchObject({ suggestionKind: 'deletion' });
    expect(of('mathBlock')).toMatchObject({ suggestionKind: 'deletion' });
    const read = readDocumentFile(file, documentSchema);
    expect(read.problems).toEqual([]);
    expect(read.doc.eq(state.doc)).toBe(true);
  });
});
