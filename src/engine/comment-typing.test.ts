import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import {
  addCommentAnchor,
  createDocumentEditing,
  listCommentAnchors,
  removeCommentAnchor,
  setCommentState,
} from './index.js';
import { acceptAllSuggestions, listSuggestions } from './suggestion-decisions.js';
import { suggestTransaction } from './suggestions.js';

const comment = (thread: string) => ({
  type: 'comment',
  attrs: { thread, state: 'open' },
});
const text = (value: string, marks?: StoredNode['marks']): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (marks) node.marks = marks;
  return node;
};
const reference: StoredNode = {
  type: 'abbreviation',
  attrs: { entry: 'g1', abbreviation: 'GSE', expansion: 'Ground support equipment' },
};

const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

// An editor on one paragraph; `suggesting` makes every change a suggestion by that writer.
function viewOf(content: StoredNode[], suggesting?: string): EditorView {
  const doc = readDocumentFile(
    { formatVersion: 1, sections: [{ name: null, content: [{ type: 'paragraph', content }] }] },
    documentSchema,
  ).doc;
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  const view: EditorView = new EditorView(document.createElement('div'), {
    state,
    dispatchTransaction(tr) {
      const made = suggesting ? suggestTransaction(tr, view.state, { author: suggesting }) : tr;
      if (made) view.updateState(view.state.apply(made));
    },
  });
  views.push(view);
  return view;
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

// Types over the text between two positions as a writer would, through the text input handlers.
function typeOver(
  view: EditorView,
  from: number,
  to: number,
  typed: string,
  { keepCaret = false } = {},
): void {
  if (!keepCaret)
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
  const handled = view.someProp('handleTextInput', (handle) =>
    handle(view, from, to, typed, () => view.state.tr.insertText(typed, from, to)),
  );
  if (!handled) view.dispatch(view.state.tr.insertText(typed, from, to));
}

// Types on at the caret, as the next keys after typing over a selection.
function typeOn(view: EditorView, typed: string): void {
  for (const letter of typed) {
    const at = view.state.selection.from;
    typeOver(view, at, at, letter, { keepCaret: true });
  }
}

function run(view: EditorView, command: Command): void {
  expect(command(view.state, (tr) => view.dispatch(tr))).toBe(true);
}

describe('typing over struck text without suggesting', () => {
  const deleted = { type: 'deletion', attrs: { id: 'bbbb0001', author: 'bea' } };

  it('DOCE-SUGGESTIONS-1.8 keeps text typed over part of a suggested deletion out of it, with its formatting', () => {
    const view = viewOf([text('Keep '), text('gone', [{ type: 'bold' }, deleted]), text(' rest')]);
    const from = positionOf(view.state.doc, 'gone');
    typeOver(view, from + 1, from + 3, 'X');
    typeOn(view, 'Y');
    const typed = view.state.doc.nodeAt(from + 1);
    expect(typed?.text).toBe('XY');
    expect(typed?.marks.map((mark) => mark.type.name)).toEqual(['strong']);
    run(view, acceptAllSuggestions);
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toBe('Keep XY rest');
  });
});

describe('typing over commented text', () => {
  it('DOCE-COMMENTS-1.16 keeps the thread on text typed in place of its whole anchor', () => {
    const view = viewOf([text('Alpha '), text('blue', [comment('t1')]), text(' gamma')]);
    const from = positionOf(view.state.doc, 'blue');
    typeOver(view, from, from + 4, 'g');
    expect(listCommentAnchors(view.state.doc)).toEqual([
      expect.objectContaining({ thread: 't1', text: 'g' }),
    ]);
    // What the writer types next, after the anchor, is no part of it.
    typeOver(view, from + 1, from + 1, 'reen');
    expect(listCommentAnchors(view.state.doc)[0]?.text).toBe('g');
  });

  it('DOCE-COMMENTS-1.16 keeps the thread on what is typed on in place of its anchor until the caret moves', () => {
    const view = viewOf([text('Alpha '), text('blue', [comment('t1')]), text(' gamma')]);
    const from = positionOf(view.state.doc, 'blue');
    typeOver(view, from, from + 4, 'g');
    typeOn(view, 'reen');
    expect(listCommentAnchors(view.state.doc)).toEqual([
      expect.objectContaining({ thread: 't1', text: 'green' }),
    ]);
    const end = view.state.selection.from;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
    typeOn(view, '!');
    expect(listCommentAnchors(view.state.doc)[0]?.text).toBe('green');
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toBe('Alpha green! gamma');
  });

  it('DOCE-COMMENTS-1.16 keeps the thread on a suggested replacement of its anchor', () => {
    const view = viewOf([text('Alpha '), text('blue', [comment('t1')]), text(' gamma')], 'ada');
    const from = positionOf(view.state.doc, 'blue');
    typeOver(view, from, from + 4, 'g');
    typeOn(view, 'reen');
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toBe(
      'Alpha bluegreen gamma',
    );
    expect(listCommentAnchors(view.state.doc)[0]?.text).toBe('bluegreen');
    expect(listSuggestions(view.state.doc)).toEqual([
      expect.objectContaining({ deleted: 'blue', inserted: 'green' }),
    ]);
    run(view, acceptAllSuggestions);
    expect(listCommentAnchors(view.state.doc)).toEqual([
      expect.objectContaining({ thread: 't1', text: 'green' }),
    ]);
  });

  it('DOCE-COMMENTS-1.16 keeps the thread on text typed over a selection reaching into its anchor', () => {
    const view = viewOf([text('Alpha '), text('blue', [comment('t1')]), text(' gamma')]);
    const from = positionOf(view.state.doc, 'pha');
    typeOver(view, from, positionOf(view.state.doc, 'ue'), 'X');
    expect(view.state.doc.textBetween(0, view.state.doc.content.size)).toBe('AlXue gamma');
    expect(listCommentAnchors(view.state.doc)).toEqual([
      expect.objectContaining({ thread: 't1', text: 'Xue' }),
    ]);
  });

  it('DOCE-COMMENTS-1.16 leaves typing over uncommented text as it was', () => {
    const view = viewOf([text('Alpha '), text('blue', [comment('t1')]), text(' gamma')]);
    const from = positionOf(view.state.doc, 'gamma');
    typeOver(view, from, from + 5, 'delta');
    expect(listCommentAnchors(view.state.doc)).toEqual([
      expect.objectContaining({ thread: 't1', text: 'blue' }),
    ]);
  });

  it('DOCE-COMMENTS-1.16 anchors a thread on a glossary reference whole, through its states', () => {
    const view = viewOf([text('See '), reference, text(' here')]);
    const at = positionOf(view.state.doc, 'See ') + 4;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at, at + 1)));
    run(view, addCommentAnchor('t1'));
    const covers = () => listCommentAnchors(view.state.doc)[0]?.ranges;
    expect(covers()).toEqual([{ from: at, to: at + 1 }]);
    run(view, setCommentState('t1', 'resolved'));
    expect(listCommentAnchors(view.state.doc)[0]).toMatchObject({ state: 'resolved' });
    expect(covers()).toEqual([{ from: at, to: at + 1 }]);
    run(view, setCommentState('t1', 'deleted'));
    expect(listCommentAnchors(view.state.doc)).toEqual([]);
    expect(view.state.doc.nodeAt(at)?.marks.map((mark) => mark.attrs)).toMatchObject([
      { commentState: 'deleted' },
    ]);
    run(view, setCommentState('t1', 'open'));
    run(view, removeCommentAnchor('t1'));
    expect(view.state.doc.nodeAt(at)?.marks).toEqual([]);
  });
});
