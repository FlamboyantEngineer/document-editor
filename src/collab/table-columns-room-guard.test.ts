// A room's guard reads a table by its columns (DOCE-TABLES-1.8, DOCE-COLLAB-7.2): what a reader would
// not show, as a cell of no column or of one the table does not hold, is refused, so the room holds
// no hidden content; a writer who may only suggest cannot change the columns themselves; and spans
// two writers' changes left crossing are read cut, as an editor reads them, so honest writers pass.

import { applyUpdate, ContentType, Doc, encodeStateAsUpdate, type Transaction, Type } from '@y/y';
import { create as createDelta } from 'lib0/delta';
import type { Attrs, Node } from 'prosemirror-model';
import {
  addRowAfter,
  CellSelection,
  deleteColumn,
  deleteRow,
  mergeCells,
} from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema, findNode } from '../../test/document-markup.js';
import { guardedWriters, textAt, type WriterRights } from '../../test/guarded-writers.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { withElementIds } from '../engine/element-ids.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { COLUMN_ATTR, COLUMNS_ATTR } from '../model/table-columns.js';
import { type Fields, isFields } from '../utils/value-guards.js';
import { CONTENT_TYPE, nodeToDelta, writeContent } from './delta.js';
import type { GuardPermissions } from './guard-comments.js';
import { createRoomChangeGuard } from './room-change-guard.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = { edit: false, suggest: true, comment: true, decide: false };

const cell = (value: string): StoredNode => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: value ? [{ type: 'text', text: value }] : [] }],
});
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });
const rows = (): StoredNode[] => [
  row('H1', 'H2', 'H3'),
  row('a1', 'a2', 'a3'),
  row('b1', 'b2', 'b3'),
];
const grid = () =>
  withElementIds(
    readDocumentFile(
      {
        formatVersion: 1,
        sections: [{ name: null, content: [{ type: 'table', content: rows() }] }],
      },
      documentSchema,
    ).doc,
  );

// The shared table of a room's content.
function sharedTable(doc: Doc): Type {
  let found: Type | null = null;
  const walk = (type: Type) => {
    for (let item = type._start; item !== null && !found; item = item.right) {
      if (item.deleted || !(item.content instanceof ContentType)) continue;
      const child = item.content.type;
      if (String(child.name) === 'table') found = child;
      else walk(child);
    }
  };
  walk(doc.get(CONTENT_TYPE));
  if (!found) throw new Error('The room holds no table.');
  return found;
}

const rowOf = (table: Type, index: number): Type => {
  const child: unknown = table.get(index);
  return expectInstance(child, Type);
};

// The table node of the seed, to make cells from.
function tableNode(doc: Node): Node {
  return expectPresent(findNode(doc, 'table'));
}

// A room seeded with the table, and the guard's answer to one writer's change made on a copy.
function guardedTable() {
  const doc = grid();
  const room = new Doc();
  writeContent(room.get(CONTENT_TYPE), doc);
  const answer = (rights: GuardPermissions, change: (writer: Doc) => void) => {
    const writer = new Doc();
    applyUpdate(writer, encodeStateAsUpdate(room));
    const updates: Uint8Array[] = [];
    writer.on('update', (update: Uint8Array) => updates.push(update));
    writer.transact(() => change(writer));
    const shadow = new Doc();
    applyUpdate(shadow, encodeStateAsUpdate(room));
    const guard = createRoomChangeGuard(shadow, {
      schema: documentSchema,
      permissions: () => rights,
    });
    const transaction = shadow.transact((tr: Transaction) => {
      for (const update of updates) applyUpdate(shadow, update);
      return tr;
    });
    return guard.check({ actor: { id: 'mo' }, capabilities: new Set(), transaction });
  };
  // A copy of a cell of the seed's second row, with other attributes and text.
  const cellLike = (attrs: Attrs, text: string) => {
    const model = tableNode(doc).child(1).child(1);
    const paragraph = model.child(0);
    return model.type.create({ ...model.attrs, dataId: 'c0ffee01', ...attrs }, [
      paragraph.type.create({ ...paragraph.attrs, dataId: 'c0ffee02' }, documentSchema.text(text)),
    ]);
  };
  const columns = (): Fields => {
    const value: unknown = tableNode(doc).attrs[COLUMNS_ATTR];
    if (!isFields(value)) throw new Error('The table names no columns.');
    return value;
  };
  return { answer, cellLike, columns };
}

// Inserts a cell at the end of a row of a writer's room.
function appendCell(writer: Doc, at: number, cellNode: Node): void {
  const target = rowOf(sharedTable(writer), at);
  const change = createDelta()
    .retain(target.length)
    .insert([nodeToDelta(cellNode)]);
  target.applyDelta(change.done());
}

const column = (writer: Doc) => rowOf(rowOf(sharedTable(writer), 1), 1);

const key = (writer: Doc, name: string, value: string | null) => {
  const table = sharedTable(writer);
  if (value === null) table.deleteAttr(`${COLUMNS_ATTR}.${name}`);
  else table.setAttr(`${COLUMNS_ATTR}.${name}`, value);
};

describe('a table read by its columns, in a guarded room', () => {
  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 refuses a cell of a column the table does not hold', () => {
    const { answer, cellLike } = guardedTable();
    expect(
      answer(EDITOR, (writer) =>
        appendCell(writer, 1, cellLike({ [COLUMN_ATTR]: 'ffffffff' }, 'hidden')),
      ),
    ).toBe(false);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 refuses a cell that names no column', () => {
    const { answer, cellLike } = guardedTable();
    expect(
      answer(EDITOR, (writer) =>
        appendCell(writer, 1, cellLike({ [COLUMN_ATTR]: null }, 'hidden')),
      ),
    ).toBe(false);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 refuses a suggester adding, removing or reordering a column', () => {
    const { answer, columns } = guardedTable();
    const names = Object.keys(columns());
    const first = expectPresent(names[0]);
    const second = expectPresent(names[1]);
    expect(answer(SUGGESTER, (writer) => key(writer, 'abcdef12', 'zz'))).toBe(false);
    expect(answer(SUGGESTER, (writer) => key(writer, first, null))).toBe(false);
    expect(answer(SUGGESTER, (writer) => key(writer, second, '0'))).toBe(false);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 refuses a suggester’s second cell of a column whose cell holds text', () => {
    const { answer, cellLike } = guardedTable();
    expect(
      answer(SUGGESTER, (writer) =>
        appendCell(
          writer,
          1,
          cellLike({ [COLUMN_ATTR]: column(writer).getAttr(COLUMN_ATTR) }, 'mine'),
        ),
      ),
    ).toBe(false);
  });
});

describe('two writers changing a table at once, in a guarded room', () => {
  const content: StoredNode[] = [{ type: 'table', content: rows() }];

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 admits a row added and typed in while its column is deleted', () => {
    const room = guardedWriters(content, { ada: EDITOR, grace: EDITOR });
    const { ada, grace } = room.writers;
    room.sync();
    ada.select(textAt(ada.state.doc, 'a2'));
    ada.run(deleteColumn);
    grace.select(textAt(grace.state.doc, 'b2'));
    grace.run(addRowAfter);
    grace.type('gone');
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    for (const writer of [ada, grace]) expect(writer.state.doc.eq(shared)).toBe(true);
    expect(shared.textContent.includes('gone')).toBe(false);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 admits cells merged across a column deleted at the same moment', () => {
    const room = guardedWriters(content, { ada: EDITOR, grace: EDITOR });
    const { ada, grace } = room.writers;
    room.sync();
    const from = ada.state.doc.resolve(textAt(ada.state.doc, 'a1') - 2);
    const to = ada.state.doc.resolve(textAt(ada.state.doc, 'a2') - 2);
    ada.raw(ada.state.tr.setSelection(new CellSelection(from, to)));
    ada.run(mergeCells);
    grace.select(textAt(grace.state.doc, 'H2'));
    grace.run(deleteColumn);
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    for (const writer of [ada, grace]) expect(writer.state.doc.eq(shared)).toBe(true);
  });

  it('DOCE-TABLES-1.8 DOCE-COLLAB-7.2 admits cells merged down across a row deleted at the same moment', () => {
    const room = guardedWriters(content, { ada: EDITOR, grace: EDITOR });
    const { ada, grace } = room.writers;
    room.sync();
    const from = ada.state.doc.resolve(textAt(ada.state.doc, 'a1') - 2);
    const to = ada.state.doc.resolve(textAt(ada.state.doc, 'b1') - 2);
    ada.raw(ada.state.tr.setSelection(new CellSelection(from, to)));
    ada.run(mergeCells);
    grace.select(textAt(grace.state.doc, 'b2'));
    grace.run(deleteRow);
    room.sync();
    expect(room.refused).toEqual([]);
    const shared = expectPresent(room.room());
    for (const writer of [ada, grace]) expect(writer.state.doc.eq(shared)).toBe(true);
  });
});
