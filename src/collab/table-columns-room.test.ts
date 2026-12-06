// Two writers change one table at the same moment, through a shared room that reads every table's
// rows by column id (DOCE-TABLES-1.8): nothing is written to even a table, so nothing can cross.

import { ContentType, type Doc, type Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import { type Command, TextSelection } from 'prosemirror-state';
import { addColumnAfter, addRowAfter, deleteColumn } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { expectPresent } from '../../test/narrowing.js';
import { withElementIds } from '../engine/element-ids.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { CONTENT_TYPE } from './delta.js';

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

// The table's rows, each as its cells' text, the paragraphs of a cell joined by a slash.
function rowsOf(doc: Node | null): string[] {
  const rows: string[] = [];
  doc?.descendants((node) => {
    if (node.type.name !== 'table_row') return true;
    const cells = node.children.map((each) =>
      each.children.map((block) => block.textContent).join('/'),
    );
    rows.push(cells.join('|'));
    return false;
  });
  return rows;
}

// How many cells each row of the room holds, read or not.
function heldCells(doc: Doc): number[] {
  const counts: number[] = [];
  const walk = (type: Type) => {
    for (let item = type._start; item !== null; item = item.right) {
      if (item.deleted || !(item.content instanceof ContentType)) continue;
      const child = item.content.type;
      if (String(child.name) === 'table_row') counts.push(child.length);
      else walk(child);
    }
  };
  walk(doc.get(CONTENT_TYPE));
  return counts;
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

// Types at the end of the first paragraph of the last row's cell at a column index.
function typeInLastRow(reader: HeadlessEditor, column: number, text: string): void {
  let at = -1;
  reader.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return at < 0;
    let cellPos = pos + 1 + node.content.size - expectPresent(node.lastChild).nodeSize + 1;
    const last = expectPresent(node.lastChild);
    for (let index = 0; index < column; index += 1) cellPos += last.child(index).nodeSize;
    at = cellPos + 2 + expectPresent(last.child(column).firstChild).content.size;
    return false;
  });
  reader.dispatch(reader.state.tr.insertText(text, at));
}

// Ada and Grace change the table before either change reaches the other.
function atOnce(ada: (reader: HeadlessEditor) => void, grace: (reader: HeadlessEditor) => void) {
  const room = editingRoom(grid(), ['ada', 'grace', 'lin']);
  const first = expectPresent(room.readers[0]);
  const second = expectPresent(room.readers[1]);
  ada(first);
  grace(second);
  room.settle();
  return room;
}

const outcome = (room: ReturnType<typeof atOnce>) => {
  const shared = room.shared();
  return {
    rows: rowsOf(shared),
    same: room.readers.every((reader) => shared && reader.state.doc.eq(shared)),
  };
};

const columnAndRow = () =>
  atOnce(
    (ada) => inCell(ada, 'a2', addColumnAfter),
    (grace) => inCell(grace, 'b1', addRowAfter),
  );

describe('a table changed twice at once, read by column', () => {
  it('DOCE-TABLES-1.8 reads a row added beside a new column with an empty cell there, writing none', () => {
    const room = columnAndRow();
    expect(outcome(room)).toEqual({
      rows: ['H1|H2||H3', 'a1|a2||a3', 'b1|b2||b3', '|||'],
      same: true,
    });
    expect(heldCells(room.doc)).toEqual([4, 4, 4, 3]);
  });

  it('DOCE-TABLES-1.8 leaves a deleted column deleted in a row added at the same moment', () => {
    const room = atOnce(
      (ada) => inCell(ada, 'a2', deleteColumn),
      (grace) => inCell(grace, 'b1', addRowAfter),
    );
    expect(outcome(room)).toEqual({ rows: ['H1|H3', 'a1|a3', 'b1|b3', '|'], same: true });
    expect(heldCells(room.doc)).toEqual([2, 2, 2, 3]);
  });

  it('DOCE-TABLES-1.8 takes a word typed in a column deleted at the same moment with the column', () => {
    const room = atOnce(
      (ada) => inCell(ada, 'a2', deleteColumn),
      (grace) => {
        inCell(grace, 'b1', addRowAfter);
        typeInLastRow(grace, 1, 'gone');
        typeInLastRow(grace, 2, 'kept');
      },
    );
    expect(outcome(room)).toEqual({ rows: ['H1|H3', 'a1|a3', 'b1|b3', '|kept'], same: true });
  });

  it('DOCE-TABLES-1.8 writes the empty cell a writer types into', () => {
    const room = columnAndRow();
    const grace = expectPresent(room.readers[1]);
    typeInLastRow(grace, 2, 'new');
    room.settle();
    expect(outcome(room)).toEqual({
      rows: ['H1|H2||H3', 'a1|a2||a3', 'b1|b2||b3', '||new|'],
      same: true,
    });
    expect(heldCells(room.doc)).toEqual([4, 4, 4, 4]);
  });

  it('DOCE-TABLES-1.8 reads two writers’ cells of one empty cell as one, both texts kept in one order', () => {
    const room = columnAndRow();
    const ada = expectPresent(room.readers[0]);
    const grace = expectPresent(room.readers[1]);
    typeInLastRow(ada, 2, 'ada');
    typeInLastRow(grace, 2, 'grace');
    room.settle();
    const { rows, same } = outcome(room);
    expect(same).toBe(true);
    expect(['||adagrace|', '||graceada|']).toContain(rows[3]);
    expect(heldCells(room.doc)).toEqual([4, 4, 4, 5]);
    typeInLastRow(ada, 2, '!');
    room.settle();
    const after = outcome(room);
    expect(after.same).toBe(true);
    expect(after.rows[3]?.replace('!', '')).toBe(rows[3]);
  });

  it('DOCE-TABLES-1.8 reads a row a writer’s own deletion left with two cells of a column as the room does', () => {
    const room = editingRoom(grid(), ['ada', 'grace']);
    const ada = expectPresent(room.readers[0]);
    const from = cellPosition(ada.state.doc, 'a2') + 1;
    const to = cellPosition(ada.state.doc, 'b1') + 1;
    ada.dispatch(ada.state.tr.delete(from, to));
    room.settle();
    // The deletion leaves the row a cell wider than the others; the table is filled out and read
    // the same by every writer and the room.
    expect(outcome(room)).toEqual({ rows: ['|H1|H2|H3', 'a1|a1|b2|b3'], same: true });
  });

  it('DOCE-TABLES-1.8 writes the table as it reads to the stored document', () => {
    const shared = columnAndRow().shared();
    let widths: number[] = [];
    shared?.descendants((node) => {
      if (node.type.name === 'table') widths = node.children.map((each) => each.childCount);
      return node.type.name !== 'table';
    });
    expect(widths).toEqual([4, 4, 4, 4]);
  });
});
