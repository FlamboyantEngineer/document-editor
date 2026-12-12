// Two writers delete a table's last columns between them: the rows are left without a cell, which
// the schema takes but no table command or layout can. Every reader who may edit removes the table
// with its figure and caption, as it removes a table both emptied of rows, and the guard admits
// that repair from each of them (DOCE-COLLAB-4.10).

import type { Node } from 'prosemirror-model';
import { deleteColumn } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { installEditorDom } from '../../test/editor-dom.js';
import {
  type GuardedWriter,
  guardedWriters,
  type WriterRights,
} from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import type { StoredNode } from '../model/index.js';

installEditorDom();

const EDITOR: WriterRights = { edit: true, decide: true, suggest: true, comment: true };
const SUGGESTER: WriterRights = {
  edit: false,
  decide: false,
  suggest: true,
  comment: true,
  suggesting: true,
};

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const grid = (rows: number, columns: number): StoredNode => ({
  type: 'table',
  content: Array.from({ length: rows }, (_, row) => ({
    type: 'tableRow',
    content: Array.from({ length: columns }, (__, column) => ({
      type: 'tableCell',
      content: [paragraph(`r${String(row)}c${String(column)}`)],
    })),
  })),
});

// The first table of a document and where it starts, if there is one.
function tableOf(doc: Node): { node: Node; pos: number } | null {
  let found: { node: Node; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.spec.tableRole === 'table') found = { node, pos };
    return !found;
  });
  return found;
}

// Puts the writer's caret into a cell of the first row.
function selectCell(writer: GuardedWriter, column: number): void {
  const table = expectPresent(tableOf(writer.state.doc));
  const row = table.node.child(0);
  let pos = table.pos + 2;
  for (let index = 0; index < column; index += 1) pos += row.child(index).nodeSize;
  writer.select(pos + 2);
}

function deleteColumnAt(writer: GuardedWriter, column: number): void {
  selectCell(writer, column);
  writer.run(deleteColumn);
}

// How many nodes of the type a document holds.
function countOf(doc: Node, name: string): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === name) count += 1;
  });
  return count;
}

const CASES = [
  { name: 'one of two columns each, three rows', rows: 3, columns: 2, extra: false },
  { name: 'one of two columns each, two rows', rows: 2, columns: 2, extra: false },
  { name: 'two of three columns and the third', rows: 3, columns: 3, extra: true },
] as const;

describe('a table two writers leave without cells (DOCE-COLLAB-4.10)', () => {
  for (const { name, rows, columns, extra } of CASES)
    for (const first of ['ada', 'grace'] as const)
      it(`DOCE-COLLAB-4.10 removes the table, ${name}, ${first} delivered first`, () => {
        const content = [paragraph('before'), grid(rows, columns), paragraph('after')];
        const rights =
          first === 'ada'
            ? { ada: EDITOR, grace: EDITOR, carol: EDITOR, dora: SUGGESTER }
            : { grace: EDITOR, ada: EDITOR, carol: EDITOR, dora: SUGGESTER };
        const room = guardedWriters(content, rights, { reference: true });
        room.sync();
        const { ada, grace, carol, dora } = room.writers;
        deleteColumnAt(ada, 0);
        if (extra) deleteColumnAt(ada, 0);
        deleteColumnAt(grace, columns - 1);
        room.sync();

        const shared = expectPresent(room.room());
        expect(tableOf(shared)).toBeNull();
        expect(countOf(shared, 'table_figure') + countOf(shared, 'caption')).toBe(0);
        expect(countOf(shared, 'paragraph')).toBe(2);
        const text = shared.textBetween(0, shared.content.size, '|');
        expect(text).toBe('before|after');
        for (const writer of [ada, grace, carol, dora])
          expect(writer.state.doc.eq(shared)).toBe(true);
        expect(expectPresent(room.lateJoin()).eq(shared)).toBe(true);
        expect(room.refused).toEqual([]);
        expect(room.conflicted).toEqual([]);
        expect(room.disagreements).toEqual([]);
      });

  it('DOCE-COLLAB-4.10 keeps a table whose rows still hold cells', () => {
    const room = guardedWriters(
      [paragraph('before'), grid(2, 3), paragraph('after')],
      { ada: EDITOR, grace: EDITOR },
      { reference: true },
    );
    room.sync();
    deleteColumnAt(room.writers.ada, 0);
    deleteColumnAt(room.writers.grace, 2);
    room.sync();

    const shared = expectPresent(room.room());
    const table = expectPresent(tableOf(shared));
    expect(table.node.children.map((row) => row.childCount)).toEqual([1, 1]);
    expect(room.writers.ada.state.doc.eq(shared)).toBe(true);
    expect(expectPresent(room.lateJoin()).eq(shared)).toBe(true);
    expect(room.refused).toEqual([]);
  });
});
