// Two writers change one table's rows and columns at the same moment, through a shared room
// (DOCE-TABLES-1.8).

import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createDocumentEditing } from './document-editing.js';
import { withElementIds } from './element-ids.js';
import { markRemote } from './transaction-kind.js';

const cell = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });
const read = (...rows: StoredNode[]) =>
  withElementIds(
    readDocumentFile(
      {
        formatVersion: 1,
        sections: [{ name: null, content: [{ type: 'table', content: rows }] }],
      },
      documentSchema,
    ).doc,
  );

const grid = () => read(row('H1', 'H2', 'H3'), row('a1', 'a2', 'a3'), row('b1', 'b2', 'b3'));

// The table's rows, each as its cells' text.
function rowsOf(doc: Node | null): string[] {
  const rows: string[] = [];
  doc?.descendants((node) => {
    if (node.type.name !== 'table_row') return true;
    rows.push(node.children.map((each) => each.textContent).join('|'));
    return false;
  });
  return rows;
}

function cellPosition(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text === value) found = pos;
    return found < 0;
  });
  return found;
}

// Runs a table command with the caret in the cell holding `value`.
function inCell(reader: HeadlessEditor, value: string, command: Command): void {
  const at = cellPosition(reader.state.doc, value);
  reader.dispatch(reader.state.tr.setSelection(TextSelection.create(reader.state.doc, at)));
  runOn(reader, command);
}

// Ada and Grace change the table before either change reaches the other.
function atOnce(
  start: Node,
  ada: (reader: HeadlessEditor) => void,
  grace: (reader: HeadlessEditor) => void,
  leaves: 0 | null = null,
) {
  const room = editingRoom(start, ['ada', 'grace', 'lin']);
  const [first, second] = room.readers as [HeadlessEditor, HeadlessEditor];
  ada(first);
  grace(second);
  if (leaves === 0) room.leave(first);
  room.settle();
  const shared = room.shared();
  const open = room.readers.filter((reader) => leaves === null || reader !== first);
  return { rows: rowsOf(shared), same: open.every((r) => shared && r.state.doc.eq(shared)) };
}

describe('a table changed twice at once', () => {
  it('DOCE-TABLES-1.8 gives a row added beside a new column the new column’s cell', () => {
    const result = atOnce(
      grid(),
      (ada) => inCell(ada, 'a2', addColumnAfter),
      (grace) => inCell(grace, 'b1', addRowAfter),
    );
    expect(result).toEqual({ rows: ['H1|H2||H3', 'a1|a2||a3', 'b1|b2||b3', '|||'], same: true });
  });

  it('DOCE-TABLES-1.8 leaves a deleted column deleted in a row added at the same moment', () => {
    const result = atOnce(
      grid(),
      (ada) => inCell(ada, 'a2', deleteColumn),
      (grace) => inCell(grace, 'b1', addRowAfter),
    );
    expect(result).toEqual({ rows: ['H1|H3', 'a1|a3', 'b1|b3', '|'], same: true });
  });

  it('DOCE-TABLES-1.8 makes the rows even when the other writer closes first', () => {
    const result = atOnce(
      grid(),
      (ada) => inCell(ada, 'a2', addColumnAfter),
      (grace) => inCell(grace, 'b1', addRowAfter),
      0,
    );
    expect(result).toEqual({ rows: ['H1|H2||H3', 'a1|a2||a3', 'b1|b2||b3', '|||'], same: true });
  });

  it('DOCE-TABLES-1.8 keeps the text of a row’s extra cell once when both writers repair it', () => {
    const typed = (grace: HeadlessEditor) => {
      inCell(grace, 'b1', addRowAfter);
      let last = -1;
      grace.state.doc.descendants((node, pos) => {
        if (node.type.name === 'paragraph') last = pos + 1;
      });
      grace.dispatch(grace.state.tr.insertText('z', last));
    };
    const result = atOnce(grid(), (ada) => inCell(ada, 'a2', deleteColumn), typed);
    expect(result).toEqual({ rows: ['H1|H3', 'a1|a3', 'b1|b3', '|z'], same: true });
  });
});

describe('a table that arrives uneven', () => {
  it('DOCE-TABLES-1.8 makes it even to the width most rows have when the writer edits it', () => {
    const plugins = createDocumentEditing(documentSchema, { history: false });
    const even = EditorState.create({ doc: grid(), plugins });
    const ragged = read(row('H1', 'H3'), row('a1', 'a3'), row('b1', 'b3'), row('', '', ''));
    const arrived = even.apply(markRemote(even.tr.replaceWith(0, even.doc.content.size, ragged)));
    expect(rowsOf(arrived.doc)).toEqual(['H1|H3', 'a1|a3', 'b1|b3', '||']);
    const at = cellPosition(arrived.doc, 'a1') + 2;
    const typed = arrived.apply(arrived.tr.insertText('!', at));
    expect(rowsOf(typed.doc)).toEqual(['H1|H3', 'a1!|a3', 'b1|b3', '|']);
  });
});
