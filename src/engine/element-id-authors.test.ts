// Who an element is attributed to when the element ids give it an id after a writer's change: only
// an element the change inserted is the writer's (DOCE-EDITING-1.2).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { parseDocumentFile } from '../../test/stored-files.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { clearFormatting } from './editing-commands.js';
import { ELEMENT_ID_PATTERN, withElementIds } from './element-ids.js';
import { createDocumentEditing } from './index.js';
import { insertTable } from './tables.js';

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');

const fixture = (name: string) =>
  readDocumentFile(
    parseDocumentFile(readFileSync(join(fixtures, name), 'utf8'), name),
    documentSchema,
  ).doc;

const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// A state of the document edited by `bea`, the caret at the end of the first paragraph with text.
function stateOf(doc: ProseMirrorNode): EditorState {
  const state = EditorState.create({
    doc,
    plugins: createDocumentEditing(documentSchema, { author: () => 'bea' }),
  });
  let caret = -1;
  doc.descendants((node, pos) => {
    if (caret < 0 && node.type.name === 'paragraph' && node.textContent)
      caret = pos + node.nodeSize - 1;
    return caret < 0;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, caret)));
}

// The elements attributed to a writer, by type.
function authored(doc: ProseMirrorNode): string[] {
  const types: string[] = [];
  doc.descendants((node) => {
    if (node.attrs.dataAuthor) types.push(node.type.name);
    return true;
  });
  return types.sort();
}

// The number of elements attributed to a writer without an id of their own.
function signedWithoutId(doc: ProseMirrorNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.attrs.dataAuthor && !ELEMENT_ID_PATTERN.test(String(node.attrs.dataId))) count += 1;
    return true;
  });
  return count;
}

describe('the writer of the elements a change identifies', () => {
  it.each(['block-numbers.json', 'table-simple.json'])(
    'DOCE-EDITING-1.2 signs only the inserted table in %s, whose other elements had no ids',
    (name) => {
      const state = stateOf(fixture(name));
      expect(authored(state.doc)).toEqual([]);
      let made = state.tr;
      insertTable({ rows: 1, columns: 1 })(state, (tr) => {
        made = tr;
      });
      const { state: after, transactions } = state.applyTransaction(made);
      expect(authored(after.doc)).toEqual([
        'paragraph',
        'table',
        'table_caption',
        'table_header',
        'table_row',
      ]);
      expect(signedWithoutId(after.doc)).toBe(0);
      // The ids of the elements that had none come in one step each, before any table is named.
      expect(transactions.reduce((steps, tr) => steps + tr.steps.length, 0)).toBeLessThan(400);
    },
  );

  it('DOCE-EDITING-1.2 signs nothing when clearing the formatting of elements without ids', () => {
    const doc = read(
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Title' }] },
      paragraph('One'),
      paragraph('Two'),
    );
    const state = stateOf(doc);
    const all = state.apply(state.tr.setSelection(TextSelection.create(doc, 0, doc.content.size)));
    let made = all.tr;
    expect(
      clearFormatting(all, (tr) => {
        made = tr;
      }),
    ).toBe(true);
    const { state: after } = all.applyTransaction(made);
    expect(authored(after.doc)).toEqual([]);
  });

  it('DOCE-EDITING-1.2 signs the list a typed "- " makes, and not the paragraphs beside it', () => {
    const view = new EditorView(document.createElement('div'), {
      state: stateOf(read(paragraph('One'), paragraph('Two'))),
    });
    views.push(view);
    const start = view.state.selection.$from.start();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start)));
    for (const char of '- ') {
      const { from, to } = view.state.selection;
      const handled = view.someProp('handleTextInput', (handle) =>
        handle(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
      );
      if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
    }
    expect(authored(view.state.doc)).toEqual(['bullet_list', 'list_item']);
    expect(signedWithoutId(view.state.doc)).toBe(0);
  });

  it('DOCE-EDITING-1.2 signs a pasted block without an id, and not the blocks it lands among', () => {
    const doc = withElementIds(read(paragraph('One'), paragraph('Two')));
    const state = stateOf(doc);
    const pasted = documentSchema.nodes.paragraph?.create(null, documentSchema.text('Pasted'));
    if (!pasted) throw new Error('The schema has paragraphs');
    const { state: after } = state.applyTransaction(
      state.tr.insert(state.selection.to + 1, pasted),
    );
    expect(authored(after.doc)).toEqual(['paragraph']);
    const texts: string[] = [];
    after.doc.descendants((node) => {
      if (node.type.name === 'paragraph' && node.attrs.dataAuthor === 'bea')
        texts.push(node.textContent);
      return true;
    });
    expect(texts).toEqual(['Pasted']);
  });
});

describe('the ids a change reads', () => {
  it('DOCE-EDITING-1.9 gives a pasted block holding an id another block holds a fresh one, wherever it lands', () => {
    const doc = read({
      type: 'paragraph',
      attrs: { id: 'aaaa0001' },
      content: [{ type: 'text', text: 'Original' }],
    });
    const state = stateOf(doc);
    const copy = state.doc.type.schema.nodes.paragraph?.create(
      { dataId: 'aaaa0001' },
      state.doc.type.schema.text('Copy'),
    );
    if (!copy) throw new Error('The schema has paragraphs');
    const start = state.selection.$from.start();
    const { state: after } = state.applyTransaction(state.tr.insert(start - 1, copy));
    const ids = new Map<string, unknown>();
    after.doc.descendants((node) => {
      if (node.type.name === 'paragraph') ids.set(node.textContent, node.attrs.dataId);
      return true;
    });
    expect(ids.get('Original')).toBe('aaaa0001');
    expect(ids.get('Copy')).toMatch(ELEMENT_ID_PATTERN);
    expect(ids.get('Copy')).not.toBe('aaaa0001');
  });
});
