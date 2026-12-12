import type { Node } from 'prosemirror-model';
import { deleteColumn } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { type GuardedWriter, guardedWriters, textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { keysOf } from '../components/keys-of.js';
import {
  insertDocumentSection,
  insertTableLines,
  moveTableLine,
  splitTableCell,
} from '../engine/index.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';
import { columnsOf } from '../model/table-columns.js';
import { planOf } from './placement-plan.js';
import { getRoomSync } from './sync.js';

const editor = { edit: true, decide: true, suggest: true, comment: true };
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const grid = (): StoredNode => ({
  type: 'table',
  content: ['one two three', 'red green blue', 'low mid high'].map((words) => ({
    type: 'tableRow',
    content: words.split(' ').map((word) => ({ type: 'tableCell', content: [paragraph(word)] })),
  })),
});

function tableAt(doc: Node) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.spec.tableRole === 'table') found = pos;
    return found < 0;
  });
  return found;
}

const inCell = (writer: GuardedWriter, word: string) =>
  writer.select(textAt(writer.state.doc, word) + 1);

// The moves a room holds before the column change: a row move, or a section break.
const MOVES = {
  'a row move': (writer) => {
    const table = tableAt(writer.state.doc);
    writer.run(moveTableLine({ table, axis: 'row', index: 2 }, 0));
  },
  // A break after the first paragraph, which the room keeps as a record.
  'a section break': (writer) => {
    writer.select(textAt(writer.state.doc, 'before'));
    writer.run(insertDocumentSection(BASE_TEMPLATE, null));
  },
} satisfies Record<string, (writer: GuardedWriter) => void>;

// Each changes the table's `columns` record (DOCE-TABLES-1.8).
const COLUMN_CHANGES = {
  'adds a column': (writer) => {
    inCell(writer, 'green');
    writer.run(insertTableLines('column', 'after'));
  },
  'deletes a column': (writer) => {
    inCell(writer, 'green');
    writer.run(deleteColumn);
  },
  'moves a column': (writer) => {
    const table = tableAt(writer.state.doc);
    writer.run(moveTableLine({ table, axis: 'column', index: 0 }, 2));
  },
  'splits a cell into columns': (writer) => {
    inCell(writer, 'green');
    writer.run(splitTableCell('column'));
  },
  'pastes a table': (writer) => {
    const { doc } = writer.state;
    const table = tableAt(doc);
    const copy = doc.slice(table, table + expectPresent(doc.nodeAt(table)).nodeSize);
    writer.select(textAt(doc, 'before') + 6);
    writer.dispatch(writer.state.tr.replaceSelection(copy));
  },
} satisfies Record<string, (writer: GuardedWriter) => void>;

const PAIRINGS = [
  ['a', 'a'],
  ['a', 'b'],
  ['b', 'a'],
  ['b', 'b'],
] as const;

const cases = keysOf(MOVES).flatMap((move) =>
  keysOf(COLUMN_CHANGES).flatMap((change) =>
    PAIRINGS.map(([mover, actor]) => ({ move, change, mover, actor })),
  ),
);

const columnRecords = (doc: Node) => {
  const records: unknown[] = [];
  doc.descendants((node) => {
    if (node.type.spec.tableRole === 'table') records.push(columnsOf(node));
    return true;
  });
  return records;
};

describe('A table’s columns in a room that holds moves', () => {
  it.each(cases)(
    'DOCE-TABLES-1.8 DOCE-COLLAB-4.9 after $move by $mover, $actor $change: every writer holds the same columns',
    ({ move, change, mover, actor }) => {
      const room = guardedWriters(
        [paragraph('before'), paragraph('middle'), grid(), paragraph('after')],
        {
          a: editor,
          b: editor,
        },
      );
      const { writers } = room;
      MOVES[move](writers[mover]);
      room.sync();
      const sync = expectPresent(getRoomSync(writers.a.state));
      expect(planOf(sync.type)).not.toBeNull();
      const before = writers[actor].state.doc;
      COLUMN_CHANGES[change](writers[actor]);
      expect(writers[actor].state.doc).not.toBe(before);
      room.sync();
      const shared = expectPresent(room.room());
      expect(room.refused).toEqual([]);
      expect(room.conflicted).toEqual([]);
      // The harness checks the guard's kept reading against a fresh one after every change.
      expect(room.disagreements).toEqual([]);
      expect(columnRecords(writers.a.state.doc)).toEqual(columnRecords(shared));
      expect(writers.a.state.doc.eq(shared)).toBe(true);
      expect(writers.b.state.doc.eq(shared)).toBe(true);
      expect(expectPresent(room.lateJoin()).eq(shared)).toBe(true);
    },
  );
});
