// Header rows and columns in a shared room (DOCE-TABLES-1.8, DOCE-COLLAB-6.10): a room holds a
// header cell as a plain cell marked `#header`, so one writer's header row or column reaches every
// other writer and every later reader, and merges with what others change in its cells at once.
// Also the writer's side of a table read by columns: a row a mapped step left with cells of
// another table's columns, and a table inside a cell left otherwise than the room reads it.

import { type Doc, Type } from '@y/y';
import { Fragment, type Node } from 'prosemirror-model';
import { type Command, TextSelection } from 'prosemirror-state';
import { addColumnAfter, addRowAfter } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import type { HeadlessEditor } from '../../test/collab-fixtures.js';
import { documentSchema, findNode } from '../../test/document-markup.js';
import { editingRoom, runOn } from '../../test/editing-room-fixtures.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { withElementIds } from '../engine/element-ids.js';
import { toggleHeaderLines } from '../engine/table-headers.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { COLUMN_ATTR, columnOrder, columnsOf, orderedColumns } from '../model/table-columns.js';
import { CONTENT_TYPE, readContent } from './delta.js';
import { HEADER_KEY } from './room-layout.js';
import { readTableRows } from './table-read.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

const cell = (value: string): StoredNode => ({
  type: value.startsWith('H') ? 'tableHeader' : 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });
const tableOf = (...rows: StoredNode[]): StoredNode => ({ type: 'table', content: rows });
const read = (...content: StoredNode[]) =>
  withElementIds(
    readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc,
  );

const PLAIN = () => tableOf(row('a', 'b'), row('c', 'd'));
const HEADER_ROW = () => tableOf(row('Ha', 'Hb'), row('c', 'd'));

// The first table's rows, each cell `H` for a header cell or `c`, with its text.
function gridOf(doc: Node | null): string {
  const table = doc?.type.name === 'table' ? doc : doc && findNode(doc, 'table');
  if (!table) return '';
  return table.children
    .map((each) =>
      each.children
        .map((one) => `${one.type.name === 'table_header' ? 'H' : 'c'}(${one.textContent})`)
        .join(' '),
    )
    .join(' / ');
}

// Runs a command with the caret in the cell whose text is `value`.
function inCell(reader: HeadlessEditor, value: string, command: Command): void {
  const at = textAt(reader.state.doc, value);
  reader.dispatch(reader.state.tr.setSelection(TextSelection.create(reader.state.doc, at)));
  runOn(reader, command);
}

// Types at the start of the cell whose text is `value`.
function typeIn(reader: HeadlessEditor, value: string, text: string): void {
  reader.dispatch(reader.state.tr.insertText(text, textAt(reader.state.doc, value)));
}

// Each reader's table, the room's, and that of a reader who opens the room afterwards.
function outcome(room: ReturnType<typeof editingRoom>) {
  const later = readContent(documentSchema, room.doc.get(CONTENT_TYPE));
  return {
    readers: room.readers.map((reader) => gridOf(reader.state.doc)),
    room: gridOf(room.shared()),
    later: gridOf(later),
    same: room.readers.every((reader) => reader.state.doc.eq(expectPresent(room.shared()))),
  };
}

const both = (grid: string) => ({ readers: [grid, grid], room: grid, later: grid, same: true });

describe('header rows and columns in a room', () => {
  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.10 shares a header row one writer sets', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'a', toggleHeaderLines('row'));
    room.settle();
    expect(outcome(room)).toEqual(both('H(a) H(b) / c(c) c(d)'));
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.10 shares a header row one writer takes away', () => {
    const room = editingRoom(read(HEADER_ROW()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'Ha', toggleHeaderLines('row'));
    room.settle();
    expect(outcome(room)).toEqual(both('c(Ha) c(Hb) / c(c) c(d)'));
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.10 shares a header column one writer sets', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'a', toggleHeaderLines('column'));
    room.settle();
    expect(outcome(room)).toEqual(both('H(a) c(b) / H(c) c(d)'));
  });

  it('DOCE-TABLES-1.8 merges a header row with another writer typing in its cell at the same moment', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'a', toggleHeaderLines('row'));
    typeIn(expectPresent(room.readers[1]), 'a', 'X');
    room.settle();
    expect(outcome(room)).toEqual(both('H(Xa) H(b) / c(c) c(d)'));
  });

  it('DOCE-TABLES-1.8 agrees when two writers set the same header row at once', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'a', toggleHeaderLines('row'));
    inCell(expectPresent(room.readers[1]), 'b', toggleHeaderLines('row'));
    room.settle();
    expect(outcome(room)).toEqual(both('H(a) H(b) / c(c) c(d)'));
  });

  it('DOCE-TABLES-1.8 keeps a header row when the other writer then adds a row', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    inCell(expectPresent(room.readers[0]), 'a', toggleHeaderLines('row'));
    room.settle();
    inCell(expectPresent(room.readers[1]), 'c', addRowAfter);
    room.settle();
    expect(outcome(room)).toEqual(both('H(a) H(b) / c(c) c(d) / c() c()'));
  });

  it('DOCE-TABLES-1.8 keeps a header row, and makes the new cell a header, when its writer adds a column', () => {
    const room = editingRoom(read(PLAIN()), ['ada', 'grace']);
    const ada = expectPresent(room.readers[0]);
    inCell(ada, 'a', toggleHeaderLines('row'));
    room.settle();
    inCell(ada, 'b', addColumnAfter);
    room.settle();
    expect(outcome(room)).toEqual(both('H(a) H(b) H() / c(c) c(d) c()'));
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 admits a header row and a header column set and taken away', () => {
    const room = guardedWriters([PLAIN()], { ada: EDITOR, grace: EDITOR });
    const { ada, grace } = room.writers;
    room.sync();
    ada.select(textAt(ada.state.doc, 'a'));
    ada.run(toggleHeaderLines('row'));
    grace.select(textAt(grace.state.doc, 'd'));
    grace.run(toggleHeaderLines('column'));
    room.sync();
    ada.select(textAt(ada.state.doc, 'a'));
    ada.run(toggleHeaderLines('row'));
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    for (const writer of [ada, grace]) expect(writer.state.doc.eq(shared)).toBe(true);
    expect(gridOf(shared)).toBe('c(a) H(b) / c(c) H(d)');
  });
});

// A table of two columns whose second row holds no cell of its second column.
function shortRow(table: StoredNode): Node {
  const held = expectPresent(findNode(read(table), 'table'));
  const columns = expectPresent(columnsOf(held));
  const second = expectPresent(held.child(1));
  const rows = [held.child(0), second.copy(Fragment.from(second.child(0)))];
  return held.copy(Fragment.fromArray(readTableRows(columns, rows)));
}

describe('an empty cell read in a header row or column', () => {
  it('DOCE-TABLES-1.8 reads a header cell where the column’s other cells are header cells', () => {
    expect(gridOf(shortRow(tableOf(row('Ha', 'Hb'), row('c', 'd'))))).toBe(
      'H(Ha) H(Hb) / c(c) H()',
    );
  });

  it('DOCE-TABLES-1.8 reads a header cell where the row’s other cells are header cells', () => {
    expect(gridOf(shortRow(tableOf(row('a', 'b'), row('Hc', 'd'))))).toBe('c(a) c(b) / H(Hc) H()');
  });

  it('DOCE-TABLES-1.8 reads a plain cell where neither the row nor the column is all header cells', () => {
    expect(gridOf(shortRow(tableOf(row('Ha', 'b'), row('c', 'd'))))).toBe('H(Ha) c(b) / c(c) c()');
  });
});

// The room's shared table, found by walking its content.
function roomTable(doc: Doc): Type {
  let found: Type | null = null;
  const walk = (type: Type) => {
    for (let index = 0; index < type.length && !found; index += 1) {
      const child: unknown = type.get(index);
      if (!(child instanceof Type)) continue;
      if (String(child.name) === 'table') found = child;
      else walk(child);
    }
  };
  walk(doc.get(CONTENT_TYPE));
  return expectPresent(found);
}

describe('a writer’s table as the room reads it', () => {
  it('DOCE-TABLES-1.8 DOCE-COLLAB-6.10 holds a header cell as a plain cell marked as a header', () => {
    const room = editingRoom(read(HEADER_ROW()), ['ada']);
    const first: unknown = roomTable(room.doc).get(0);
    const header: unknown = first instanceof Type ? first.get(0) : null;
    expect(header instanceof Type && String(header.name)).toBe('table_cell');
    expect(header instanceof Type && header.getAttr(HEADER_KEY)).toBe(true);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 sends a row a mapped step left with another table’s columns without those cells', () => {
    const room = guardedWriters([PLAIN()], { ada: EDITOR, grace: EDITOR });
    const { ada, grace } = room.writers;
    room.sync();
    // A row whose cells name columns this table never held, between its two rows, as a step that
    // added a row to a table inside a cell can land once mapped through another writer's change.
    const table = expectPresent(findNode(ada.state.doc, 'table'));
    let at = -1;
    ada.state.doc.descendants((node, pos) => {
      if (node === table) at = pos + 1 + table.child(0).nodeSize;
      return at < 0;
    });
    const model = table.child(0);
    const foreign = model.copy(
      Fragment.fromArray(
        model.children.map((each, index) =>
          each.type.create(
            {
              ...each.attrs,
              dataId: `f0000${String(index)}01`,
              [COLUMN_ATTR]: `f0000${String(index)}00`,
            },
            documentSchema.nodes.paragraph?.create({ dataId: `f0000${String(index)}02` }),
          ),
        ),
      ),
    );
    // Kept out of the history, as a step the binding made again is, so no plugin names its cells.
    const insert = ada.state.tr.insert(
      at,
      foreign.type.create({ dataId: 'f0000999' }, foreign.content),
    );
    ada.raw(insert.setMeta('addToHistory', false));
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    for (const writer of [ada, grace]) expect(writer.state.doc.eq(shared)).toBe(true);
    expect(gridOf(shared)).toBe('c(a) c(b) / c() c() / c(c) c(d)');
  });

  it('DOCE-TABLES-1.8 reads again a table inside a cell a writer left otherwise than the room reads it', () => {
    const inner = tableOf(row('x', 'y'), row('z', 'w'));
    const outer: StoredNode = {
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [{ type: 'tableCell', content: [inner, { type: 'paragraph' }] }, cell('b')],
        },
      ],
    };
    const room = editingRoom(read(outer), ['ada', 'grace']);
    const ada = expectPresent(room.readers[0]);
    // Ada's own change moves the inner cell `w` to the column of `z`, which the room reads as one
    // cell beside an empty one; kept out of the history, as a step the binding made again is, so
    // no plugin names the inner table's columns again. The table around it keeps its shape.
    const at = textAt(ada.state.doc, 'w') - 2;
    const z = expectPresent(ada.state.doc.nodeAt(textAt(ada.state.doc, 'z') - 2));
    const moved = ada.state.tr.setNodeAttribute(at, COLUMN_ATTR, z.attrs[COLUMN_ATTR]);
    ada.dispatch(moved.setMeta('addToHistory', false));
    room.settle();
    expect(outcome(room).same).toBe(true);
  });

  it('DOCE-TABLES-1.8 holds a table’s columns in their order, however they came', () => {
    const columns = { b: 'n', a: 'r', c: 'i' };
    const ordered = orderedColumns(columns);
    expect(Object.keys(ordered)).toEqual(columnOrder(columns));
    expect(JSON.stringify(ordered)).toBe('{"c":"i","b":"n","a":"r"}');
    expect(JSON.stringify(orderedColumns({ a: 'r', c: 'i', b: 'n' }))).toBe(
      JSON.stringify(ordered),
    );
  });
});
