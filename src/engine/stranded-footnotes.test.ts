// A footnote entry left without its marker, and two markers left for one footnote, by two writers'
// changes at the same moment, through a shared room (DOCE-FOOTNOTES-1.9).

import { joinBackward, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { expectPresent } from '../../test/narrowing.js';
import { paragraph, positionOf, suggestingState } from '../../test/suggesting.js';
import type { JsonValue } from '../utils/value-guards.js';
import { insertFootnote } from './footnotes.js';

const FIRST = 'The system shall report each fault within one second.';
const SECOND = 'The operator acknowledges each alarm.';

const start = () => suggestingState([paragraph(FIRST), paragraph(SECOND)]).doc;

function caretAt(reader: HeadlessEditor, value: string, offset = 0): void {
  const at = positionOf(reader.state.doc, value) + offset;
  reader.dispatch(reader.state.tr.setSelection(TextSelection.create(reader.state.doc, at)));
}

// The footnote markers and entries of a document, each as its id's place among the ids and, for an
// entry, its text.
function footnotesOf(doc: Node | null) {
  const ids: string[] = [];
  const place = (id: JsonValue) => {
    const key = String(id);
    if (!ids.includes(key)) ids.push(key);
    return ids.indexOf(key);
  };
  const markers: number[] = [];
  const entries: string[] = [];
  doc?.descendants((node) => {
    if (node.type.name === 'footnote_reference') markers.push(place(node.attrs.footnoteId));
    if (node.type.name === 'footnote_entry')
      entries.push(`${String(place(node.attrs.footnoteId))}=${node.textContent}`);
    return true;
  });
  return { markers, entries };
}

// Ada adds a footnote with its text in the second paragraph while Grace joins that paragraph into
// the first: the join replaces the paragraph's text without Ada's marker.
function strandedNote() {
  const room = editingRoom(start(), ['ada', 'grace']);
  const ada = expectPresent(room.readers[0]);
  const grace = expectPresent(room.readers[1]);
  caretAt(ada, 'acknowledges');
  runOn(ada, insertFootnote());
  ada.dispatch(ada.state.tr.insertText('Ada note text'));
  caretAt(grace, 'The operator');
  runOn(grace, joinBackward);
  room.settle();
  return { room, ada, grace };
}

describe('an entry left without its marker', () => {
  it('DOCE-FOOTNOTES-1.9 keeps the entry and its text when another writer next changes the document', () => {
    const { room, grace } = strandedNote();
    expect(footnotesOf(room.shared()).entries).toEqual(['0=Ada note text']);
    caretAt(grace, 'within');
    runOn(grace, splitBlock);
    room.settle();
    const shared = room.shared();
    // The join deletes only the paragraph's marker, so Ada's marker stays.
    expect(footnotesOf(shared)).toEqual({ markers: [0], entries: ['0=Ada note text'] });
    for (const reader of room.readers)
      expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
  });
});

// A document whose footnote has two markers, as two changes at once can leave it: one in each
// paragraph, and one entry.
function doubledMarker(): Node {
  let state = suggestingState([paragraph(FIRST), paragraph(SECOND)]);
  const at = positionOf(state.doc, 'second.');
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  insertFootnote()(state, (tr) => {
    state = state.apply(tr);
  });
  state = state.apply(state.tr.insertText('Note'));
  const marker = state.doc.nodeAt(at);
  if (marker?.type.name !== 'footnote_reference') throw new Error('No marker');
  return state.apply(state.tr.insert(positionOf(state.doc, 'alarm.'), marker)).doc;
}

describe('two markers left for one footnote', () => {
  it('DOCE-FOOTNOTES-1.9 keeps both as the footnote’s markers, with one entry, after a writer’s next change', () => {
    const room = editingRoom(doubledMarker(), ['ada', 'grace']);
    const grace = expectPresent(room.readers[1]);
    expect(footnotesOf(room.shared())).toEqual({ markers: [0, 0], entries: ['0=Note'] });
    caretAt(grace, 'within');
    runOn(grace, splitBlock);
    room.settle();
    const shared = room.shared();
    expect(footnotesOf(shared)).toEqual({ markers: [0, 0], entries: ['0=Note'] });
    for (const reader of room.readers)
      expect(reader.state.doc.eq(expectPresent(shared))).toBe(true);
  });
});
