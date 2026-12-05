// A guarded room reads a table by column as the writers' editors do (DOCE-TABLES-1.8, DOCE-COLLAB-7.2):
// a writer who may only suggest types into a cell a row was added without, at the same moment as a
// column, and is not cut off for writing that cell; her text is her suggestion.

import type { Node } from 'prosemirror-model';
import { addColumnAfter, addRowAfter } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { listSuggestions, rejectAllSuggestions } from '../engine/suggestion-decisions.js';
import type { StoredNode } from '../model/index.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

const cell = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });
const content: StoredNode[] = [
  { type: 'table', content: [row('H1', 'H2'), row('a1', 'a2'), row('b1', 'b2')] },
];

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

// The position inside the first paragraph of the last row's cell at a column index.
function lastRowCell(doc: Node, column: number): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.type.name !== 'table') return at < 0;
    const last = expectPresent(node.lastChild);
    let cellPos = pos + 1 + node.content.size - last.nodeSize + 1;
    for (let index = 0; index < column; index += 1) cellPos += last.child(index).nodeSize;
    at = cellPos + 2;
    return false;
  });
  return at;
}

// Ada adds a column after the first while Grace adds a row: the new row reads an empty cell in the
// new column, which the room does not hold.
function withReadCell() {
  const room = guardedWriters(content, {
    ada: EDITOR,
    grace: EDITOR,
    lin: SUGGESTER,
    mo: SUGGESTER,
  });
  const { ada, grace } = room.writers;
  room.sync();
  ada.select(textAt(ada.state.doc, 'a1'));
  ada.run(addColumnAfter);
  grace.select(textAt(grace.state.doc, 'b1'));
  grace.run(addRowAfter);
  room.sync();
  expect(rowsOf(room.room())).toEqual(['H1||H2', 'a1||a2', 'b1||b2', '||']);
  return room;
}

describe('a cell read but not held, in a guarded room', () => {
  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 admits a suggester writing into it, her text a suggestion', () => {
    const room = withReadCell();
    const { lin, ada } = room.writers;
    lin.select(lastRowCell(lin.state.doc, 1));
    lin.type('LIN');
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = room.room();
    expect(rowsOf(shared)).toEqual(['H1||H2', 'a1||a2', 'b1||b2', '|LIN|']);
    expect(shared && listSuggestions(shared).map(({ author }) => author)).toEqual(['lin']);
    expect(ada.state.doc.eq(expectPresent(shared))).toBe(true);
    ada.run(rejectAllSuggestions);
    room.sync();
    expect(room.refused).toEqual([]);
    expect(rowsOf(room.room())).toEqual(['H1||H2', 'a1||a2', 'b1||b2', '||']);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 keeps two suggesters’ texts written into it at once, both pending', () => {
    const room = withReadCell();
    const { lin, mo, ada, grace } = room.writers;
    lin.select(lastRowCell(lin.state.doc, 1));
    lin.type('LIN');
    mo.select(lastRowCell(mo.state.doc, 1));
    mo.type('MO');
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    expect(['|LINMO|', '|MOLIN|']).toContain(rowsOf(shared)[3]);
    expect(
      listSuggestions(shared)
        .map(({ author }) => author)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['lin', 'mo']);
    for (const writer of [ada, grace, lin, mo]) expect(writer.state.doc.eq(shared)).toBe(true);
  });
});
