import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';

installEditorDom();

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const CONTENT: StoredNode[] = [
  {
    type: 'table',
    content: [
      { type: 'caption', content: [text('Cells holding blocks')] },
      { type: 'table_row', content: [{ type: 'table_cell', content: [{ type: 'paragraph' }] }] },
    ],
  },
  {
    type: 'figure',
    attrs: { src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', alt: '', width: 10, height: 10 },
    content: [{ type: 'caption', content: [text('Figure caption')] }],
  },
  { type: 'paragraph', content: [text('Plain text')] },
];

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function editor(): EditorView {
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: CONTENT }] },
    documentSchema,
  );
  const view = new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc, plugins: createDocumentEditing(documentSchema, {}) }),
  });
  views.push(view);
  return view;
}

function at(doc: ProseMirrorNode, value: string, offset: number): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value) + offset;
    return found < 0;
  });
  if (found < 0) throw new Error(`No text ${value}`);
  return found;
}

// The text of each block of a type, in order.
const textsOf = (doc: ProseMirrorNode, type: string) => {
  const texts: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === type) texts.push(node.textContent);
  });
  return texts;
};

const PARAGRAPHS = '<p>First <b>pasted</b>.</p><ul><li>Second pasted.</li></ul>';

describe('a paste into a caption', () => {
  it('DOCE-EDITING-5.7 puts pasted paragraphs in the caption as one run of text, losing none', () => {
    for (const caption of ['Cells holding blocks', 'Figure caption']) {
      const view = editor();
      const pos = at(view.state.doc, caption, 1);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
      view.pasteHTML(PARAGRAPHS, clipboardEvent('paste'));
      const expected = `${caption.slice(0, 1)}First pasted. Second pasted.${caption.slice(1)}`;
      expect(
        textsOf(view.state.doc, 'table_caption').concat(textsOf(view.state.doc, 'figure_caption')),
      ).toContain(expected);
      expect(textsOf(view.state.doc, 'paragraph')).toEqual(['', 'Plain text']);
    }
  });

  it('DOCE-EDITING-5.7 pastes over a range of a caption and keeps the pasted formatting', () => {
    const view = editor();
    const from = at(view.state.doc, 'holding', 0);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 7)));
    view.pasteText('one\ntwo\n\nthree', clipboardEvent('paste'));
    expect(textsOf(view.state.doc, 'table_caption')).toEqual(['Cells one two three blocks']);
  });

  it.each(['First<br>Second', '<p>First<br>Second</p>'])(
    'DOCE-EDITING-5.7 separates words around a pasted hard break in a caption (%s)',
    (html) => {
      const view = editor();
      const from = at(view.state.doc, 'holding', 0);
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 7)),
      );
      view.pasteHTML(html, clipboardEvent('paste'));
      expect(textsOf(view.state.doc, 'table_caption')).toEqual(['Cells First Second blocks']);
    },
  );

  it('DOCE-EDITING-5.7 still splits a paragraph a paste of paragraphs lands in', () => {
    const view = editor();
    const pos = at(view.state.doc, 'Plain', 2);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    view.pasteHTML('<p>One.</p><p>Two.</p>', clipboardEvent('paste'));
    expect(textsOf(view.state.doc, 'paragraph')).toEqual(['', 'PlOne.', 'Two.ain text']);
  });
});
