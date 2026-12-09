import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createClipboard } from './clipboard.js';
import { createCommentAnchors, getCommentAnchors, lostCommentThreads } from './comment-anchors.js';
import { describeCommentTarget } from './comment-targets.js';
import { listCommentAnchors } from './comments.js';
import { acceptAllSuggestions, rejectAllSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

installEditorDom();

const text = (value: string, thread?: string): StoredNode =>
  thread
    ? { type: 'text', text: value, marks: [{ type: 'comment', attrs: { thread, state: 'open' } }] }
    : { type: 'text', text: value };
let ids = 0;
// A paragraph with an element id of its own, as targets name blocks by them.
const paragraph = (...content: StoredNode[]): StoredNode => ({
  type: 'paragraph',
  attrs: { id: (0xab_cd_00_00 + (ids += 1)).toString(16) },
  content,
});

const DOC = readDocumentFile(
  {
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          paragraph(text('Before '), text('words to move', 't1'), text(' after.')),
          paragraph(text('Landing here.')),
          {
            type: 'table',
            content: [
              {
                type: 'table_row',
                content: [{ type: 'table_cell', content: [paragraph(text('Cell'))] }],
              },
            ],
          },
          {
            type: 'bullet_list',
            content: [{ type: 'list_item', content: [paragraph(text('Point'))] }],
          },
        ],
      },
    ],
  },
  documentSchema,
).doc;

function at(doc: ProseMirrorNode, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

function editor(): EditorView {
  const view = new EditorView(document.createElement('div'), {
    state: EditorState.create({
      doc: DOC,
      plugins: [createClipboard(documentSchema), createCommentAnchors()],
    }),
  });
  views.push(view);
  return view;
}

// An editor whose changes are suggestions, as the editor makes them while the reader suggests.
function suggestingEditor(): EditorView {
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: EditorState.create({
      doc: DOC,
      plugins: [createClipboard(documentSchema), createCommentAnchors()],
    }),
    dispatchTransaction(tr) {
      const out = suggestTransaction(tr, view.state, { author: 'ada' });
      if (out) view.updateState(view.state.apply(out));
    },
  });
  views.push(view);
  return view;
}

const select = (view: EditorView, from: number, to = from) =>
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));

// Copies the selection as the browser's copy does, through the clipboard's serializer, and cuts it
// out when asked; returns the HTML the clipboard holds.
function copy(view: EditorView, cut: boolean): string {
  const html = view.serializeForClipboard(view.state.selection.content()).dom.innerHTML;
  if (cut) view.dispatch(view.state.tr.deleteSelection());
  return html;
}

const paste = (view: EditorView, html: string) => view.pasteHTML(html, clipboardEvent('paste'));

const anchored = (view: EditorView) =>
  listCommentAnchors(view.state.doc).map(({ thread, text: quote }) => `${thread}:${quote}`);

describe('commented text cut and pasted', () => {
  it.each([
    ['another paragraph', 'Landing'],
    ['a cell', 'Cell'],
    ['a list', 'Point'],
  ])('DOCE-COMMENTS-2.45 brings the comment back with text cut and pasted into %s', (_, into) => {
    const view = editor();
    select(view, at(view.state.doc, 'words'), at(view.state.doc, ' after'));
    const html = copy(view, true);
    expect(getCommentAnchors(view.state)).toEqual([]);
    expect([...lostCommentThreads(view.state)]).toEqual(['t1']);
    select(view, at(view.state.doc, into));
    paste(view, html);
    expect(anchored(view)).toEqual(['t1:words to move']);
    expect(
      view.state.doc.textBetween(at(view.state.doc, 'words') - 1, at(view.state.doc, 'words') + 13),
    ).toMatch(/words to move$/);
    expect(lostCommentThreads(view.state).size).toBe(0);
    // A second paste of the same text is a copy: the thread is anchored already.
    paste(view, html);
    expect(anchored(view)).toEqual(['t1:words to move']);
  });

  it('DOCE-EDITING-5.2 DOCE-COMMENTS-2.45 pastes a copy of commented text without the comment', () => {
    const view = editor();
    select(view, at(view.state.doc, 'words'), at(view.state.doc, ' after'));
    const html = copy(view, false);
    select(view, at(view.state.doc, 'Landing'));
    paste(view, html);
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toContain(
      'words to moveLanding',
    );
    expect(anchored(view)).toEqual(['t1:words to move']);
    expect(getCommentAnchors(view.state)[0]?.from).toBe(at(view.state.doc, 'words'));
  });

  it('DOCE-COMMENTS-2.45 brings in no comment from text this editor did not copy', () => {
    const view = editor();
    select(view, at(view.state.doc, 'words'), at(view.state.doc, ' after'));
    view.dispatch(view.state.tr.deleteSelection());
    select(view, at(view.state.doc, 'Landing'));
    paste(
      view,
      '<p><mark data-comment-id="t1">words to move</mark> and <mark data-comment-id="t9">more</mark></p>',
    );
    expect(anchored(view)).toEqual([]);
  });

  it.each([
    ['accepted', acceptAllSuggestions, 'Landing'],
    ['rejected', rejectAllSuggestions, ' after'],
  ])(
    'DOCE-COMMENTS-2.45 keeps the comment on text cut and pasted while suggesting, once the move is %s',
    (_, decide, beside) => {
      const view = suggestingEditor();
      select(view, at(view.state.doc, 'words'), at(view.state.doc, ' after'));
      const html = copy(view, true);
      select(view, at(view.state.doc, 'Landing'));
      paste(view, html);
      // The anchor stands in the struck original and in the pasted text; the target reads the move
      // as rejected until it is decided.
      expect(getCommentAnchors(view.state)[0]?.ranges).toHaveLength(2);
      const original = describeCommentTarget(view.state, 't1');
      expect(original?.quote).toBe('words to move');
      expect(original?.ranges).toHaveLength(1);
      decide(view.state, view.dispatch);
      expect(anchored(view)).toEqual(['t1:words to move']);
      const anchor = getCommentAnchors(view.state)[0];
      const block = view.state.doc.resolve(anchor?.from ?? 0).parent;
      expect(block.textBetween(0, block.content.size)).toContain(beside);
      expect(lostCommentThreads(view.state).size).toBe(0);
    },
  );

  it('DOCE-COMMENTS-2.45 pastes a copy made while suggesting without the comment', () => {
    const view = suggestingEditor();
    select(view, at(view.state.doc, 'words'), at(view.state.doc, ' after'));
    const html = copy(view, false);
    select(view, at(view.state.doc, 'Landing'));
    paste(view, html);
    expect(getCommentAnchors(view.state)[0]?.ranges).toHaveLength(1);
  });
});
