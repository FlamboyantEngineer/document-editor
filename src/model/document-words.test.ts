import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { createBodySelection } from '../engine/body-selection.js';
import { countDocumentWords, getDocumentStatistics } from '../engine/document-statistics.js';
import { countDocument } from './document-words.js';
import {
  countWords,
  listDocumentRegions,
  projectDocument,
  readDocumentFile,
  type StoredNode,
} from './index.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: value ? [{ type: 'text', text: value }] : [],
});

const stateOf = (texts: readonly string[]) =>
  EditorState.create({
    doc: readDocumentFile(
      { formatVersion: 1, sections: [{ name: null, content: texts.map(paragraph) }] },
      documentSchema,
    ).doc,
  });

// Independent reference for these plain paragraphs, including when a step reached a header.
const freshText = (doc: ProseMirrorNode) =>
  listDocumentRegions(doc, new Set(['content', 'footnotes']))
    .map(({ node }) => node.textBetween(0, node.content.size, '\n'))
    .join('\n');

const freshWords = (doc: ProseMirrorNode) => freshText(doc).split(/\s+/u).filter(Boolean).length;

const row = (name: string, label: string) =>
  documentSchema.node('table_row', null, [
    documentSchema.node(name, null, [
      documentSchema.node('paragraph', null, documentSchema.text(label)),
    ]),
  ]);

const figure = (table: ProseMirrorNode) =>
  documentSchema.node('table_figure', { splitPartIndex: table.attrs.splitPartIndex }, [
    documentSchema.node('table_caption'),
    table,
  ]);

describe('incremental document counts', () => {
  it('DOCE-EDITING-10.1 DOCE-LAYOUT-3.1 DOCE-EDITOR-5.2 excludes repeated table headers from every count', () => {
    const header = row('table_header', 'Item name');
    const first = documentSchema.node('table', { splitPartIndex: 0 }, [
      header,
      row('table_cell', 'Pen'),
    ]);
    const second = documentSchema.node('table', { splitPartIndex: 1, projectedHeaderRows: 1 }, [
      header,
      row('table_cell', 'Ink'),
    ]);
    const doc = projectDocument(stateOf(['']).doc, [[[figure(first)], [figure(second)]]]);
    doc.check();
    expect(countWords(doc)).toBe(4);
    expect(countDocument(doc)).toEqual({ words: 4, characters: 15 });
    const state = EditorState.create({ doc });
    const selection = createBodySelection(doc) ?? state.selection;
    expect(getDocumentStatistics(state.apply(state.tr.setSelection(selection)))).toMatchObject({
      words: 4,
      selectedWords: 4,
    });
  });

  it('DOCE-EDITING-10.1 DOCE-EDITOR-5.2 shares the edited count between the content limit, model and status', () => {
    const state = stateOf(Array.from({ length: 500 }, () => 'One word'));
    expect(countDocument(state.doc)).toEqual({ words: 1000, characters: 4000 });
    const edited = state.apply(
      state.tr.setSelection(TextSelection.atEnd(state.doc)).insertText(' more'),
    );
    const walks = vi.spyOn(edited.doc, 'forEach');
    const reads = vi.spyOn(WeakMap.prototype, 'get');
    const counts = countDocument(edited.doc);
    const words = countWords(edited.doc);
    const lookups = reads.mock.calls.length;
    reads.mockRestore();
    expect(counts).toEqual({ words: 1001, characters: 4005 });
    expect(words).toBe(1001);
    expect(lookups).toBeLessThan(30);
    expect(countDocumentWords(edited).words).toBe(1001);
    expect(walks).toHaveBeenCalledTimes(1);
  });

  it('DOCE-EDITOR-5.2 gives the same sum whichever version it compares with, through typing, splitting and deleting', () => {
    let state = stateOf(['One two', 'three four five', 'six', 'seven eight']);
    const other = stateOf(['Another document', 'with its own blocks']);
    const steps: ((current: EditorState) => EditorState)[] = [
      (current) => current.apply(current.tr.insertText('x', 3)),
      (current) => current.apply(current.tr.split(12)),
      (current) => current.apply(current.tr.delete(2, 20)),
      (current) => current.apply(current.tr.insertText(' nine ten', current.doc.content.size - 3)),
      (current) =>
        current.apply(current.tr.setSelection(TextSelection.atEnd(current.doc)).insertText('!')),
    ];
    for (const step of steps) {
      state = step(state);
      // Another document between, as a paged projection counted in turn.
      expect(countDocument(other.doc).words).toBe(6);
      const counts = countDocument(state.doc);
      expect(counts.words).toBe(freshWords(state.doc));
      expect(counts.characters).toBe(freshText(state.doc).replaceAll('\n', '').length);
    }
  });

  it('DOCE-EDITOR-5.2 counts the words of each version as a fresh count does', () => {
    let state = stateOf(['One two', 'three four five', 'six']);
    for (const typed of [' more', 'x', ' and then some']) {
      state = state.apply(state.tr.insertText(typed, 4));
      expect(getDocumentStatistics(state).words).toBe(freshWords(state.doc));
    }
  });
});
