import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import {
  addCommentAnchor,
  createCommentAnchors,
  createCommentDraft,
  getActiveCommentThread,
  startCommentDraft,
} from '../../engine/index.js';
import type { CommentThread } from '../../host/index.js';
import { readDocumentFile, type StoredNode } from '../../model/index.js';
import { caretKey, findCommentItems, pendingItem } from './comment-items.js';

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const cell = (value: string): StoredNode => ({ type: 'tableCell', content: [paragraph(value)] });
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value))
      found = pos + node.text.indexOf(value);
    return found < 0;
  });
  return found;
}

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  command(state, (tr) => {
    next = state.apply(tr);
  });
  return next;
}

const thread = (id: string): CommentThread => ({
  id,
  state: 'open',
  quote: id,
  suggestion: null,
  entries: [],
});

// Anchors a thread on a text of the state's document.
function anchorOn(state: EditorState, value: string, id: string): EditorState {
  const from = positionOf(state.doc, value);
  const chosen = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, from, from + value.length)),
  );
  return run(chosen, addCommentAnchor(id));
}

describe('The margin’s items', () => {
  it('DOCE-COMMENTS-2.43 makes the innermost thread around the caret the active card, as the anchor drawn active', () => {
    const doc = read(paragraph('Alpha beta gamma delta epsilon'));
    let state = EditorState.create({ doc, plugins: [createCommentAnchors()] });
    state = anchorOn(state, 'beta gamma delta', 'outer');
    state = anchorOn(state, 'gamma', 'inner');
    const at = positionOf(state.doc, 'gamma') + 2;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
    const threads = new Map([
      ['outer', thread('outer')],
      ['inner', thread('inner')],
    ]);
    const items = findCommentItems(state, threads).sort((a, b) => a.from - b.from);
    expect(getActiveCommentThread(state)).toBe('inner');
    expect(caretKey(items, state)).toBe('comment:inner');
    // Outside the inner thread, the outer one holds the caret.
    const beside = positionOf(state.doc, 'delta') + 2;
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, beside)));
    expect(caretKey(items, state)).toBe('comment:outer');
  });

  it('DOCE-COMMENTS-2.43 quotes only the selected cells of a thread being started on a column', () => {
    const doc = read({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A1'), cell('B1')] },
        { type: 'tableRow', content: [cell('A2'), cell('B2')] },
      ],
    });
    const $anchor = doc.resolve(positionOf(doc, 'A1') - 2);
    const $head = doc.resolve(positionOf(doc, 'A2') - 2);
    const state = EditorState.create({
      doc,
      selection: new CellSelection($anchor, $head),
      plugins: [createCommentDraft()],
    });
    const started = run(state, startCommentDraft('t1'));
    expect(pendingItem(started, new Map())).toMatchObject({ kind: 'pending', quote: 'A1 A2' });
  });
});
