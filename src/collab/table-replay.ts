// A change of a table that names its columns, replayed on an editor that holds it as the room reads
// it (DOCE-TABLES-1.8). A change that only edits the content or the look of cells the table reads
// one by one goes into each cell where the editor holds it, found by its column; any other change,
// to the table's columns, its rows or which cells a row holds, reads the table again, its text kept
// in place.

import { Type } from '@y/y';
import { $modifyOp, $retainOp } from 'lib0/delta';
import type { Node, Schema } from 'prosemirror-model';
import { COLUMN_ATTR, columnOfCell, columnsOf } from '../model/table-columns.js';
import { isString, type JsonValue, requireDefined } from '../utils/value-guards.js';
import { type AnyDelta, deltaToNode } from './delta.js';
import { sameEnds } from './flow-unit-counts.js';
import { tablesOf } from './table-diff.js';

/** Where a table's change is replayed, and how its parts are. */
interface TableReplay {
  readonly schema: Schema;
  /** The position of the table. */
  readonly at: number;
  /** The table's shared type after the change. */
  readonly shared: Type;
  /** The table as the editor holds it now. */
  table(): Node;
  /** Replays the change of a row's own attributes, on the row at a position. */
  row(at: number, change: AnyDelta): void;
  /** Replays the change of a cell, on the cell at a position. */
  cell(at: number, change: AnyDelta, shared: Type): void;
  /** Replaces the table's attributes and rows with those of the table as the room reads it. */
  reread(table: Node): void;
}

// Attributes that change where a cell sits, which a cell's change in place cannot carry.
const PLACING = new Set([COLUMN_ATTR, 'colspan', 'rowspan']);

type Op = NonNullable<AnyDelta['children']['start']>;

const attrKeys = (change: AnyDelta): string[] =>
  [...(change.attrs as Iterable<{ key: string | number }>)].map(({ key }) => String(key));

const opsOf = (change: AnyDelta): Op[] => {
  const ops: Op[] = [];
  for (let op = change.children.start; op !== null; op = op.next) ops.push(op);
  return ops;
};

const childOf = (type: Type | undefined, index: number): Type | undefined => {
  const child: unknown = type?.get(index);
  return child instanceof Type ? child : undefined;
};

// The one cell of a column in a row of the room, or none when it holds none or more than one.
function onlyCellOf(row: Type, column: JsonValue): boolean {
  let count = 0;
  for (let index = 0; index < row.length; index += 1)
    if (childOf(row, index)?.getAttr(COLUMN_ATTR) === column) count += 1;
  return count === 1;
}

/** One cell's change in place: the row and the column of the cell it goes to. */
interface CellEdit {
  readonly row: number;
  readonly column: string;
  readonly change: AnyDelta;
  readonly shared: Type;
}

// The changes a row's change makes to the cells it holds one of a column of, appended to `cells`;
// false when it makes another.
function cellEditsOf(
  value: AnyDelta,
  { row, shared, cells }: { row: number; shared: Type; cells: CellEdit[] },
): boolean {
  let index = 0;
  for (const op of opsOf(value)) {
    if ($retainOp.check(op)) index += op.retain;
    else if (!$modifyOp.check(op)) return false;
    else {
      const cell = childOf(shared, index);
      const column: unknown = cell?.getAttr(COLUMN_ATTR);
      const edit = op.value as AnyDelta;
      const placing = attrKeys(edit).some((key) => PLACING.has(key));
      if (!cell || !isString(column) || placing || !onlyCellOf(shared, column)) return false;
      cells.push({ row, column, change: edit, shared: cell });
      index += 1;
    }
  }
  return true;
}

// The changes of cells and rows' attributes a table's change makes, or null when it makes another.
function editsOf(
  change: AnyDelta,
  shared: Type,
): { rows: Map<number, AnyDelta>; cells: CellEdit[] } | null {
  if (attrKeys(change).length > 0) return null;
  const rows = new Map<number, AnyDelta>();
  const cells: CellEdit[] = [];
  let row = 0;
  for (const op of opsOf(change)) {
    if ($retainOp.check(op)) row += op.retain;
    else if (!$modifyOp.check(op)) return null;
    else {
      const value = op.value as AnyDelta;
      const sharedRow = childOf(shared, row);
      if (!sharedRow || !cellEditsOf(value, { row, shared: sharedRow, cells })) return null;
      rows.set(row, value);
      row += 1;
    }
  }
  return { rows, cells };
}

// The position of a row of a table, and of its cell of a column, or null when it holds none.
function positionOf(table: Node, at: number, { row, column }: { row: number; column?: string }) {
  if (row >= table.childCount) return null;
  let pos = at + 1;
  for (let index = 0; index < row; index += 1) pos += table.child(index).nodeSize;
  if (column === undefined) return pos;
  const node = table.child(row);
  let cell = pos + 1;
  for (let index = 0; index < node.childCount; index += 1) {
    if (columnOfCell(node.child(index)) === column) return cell;
    cell += node.child(index).nodeSize;
  }
  return null;
}

/** The position of the table with an element id, or null where the document holds none. */
export function tablePosition(doc: Node, id: string): number | null {
  let at: number | null = null;
  doc.descendants((node, pos) => {
    if (at === null && node.type.spec.tableRole === 'table' && node.attrs.dataId === id) at = pos;
    return at === null && !node.isTextblock;
  });
  return at;
}

/** A table as the room reads it from its shared type. */
export function readTable(schema: Schema, shared: Type): Node {
  const value = shared.toDelta({ deep: true });
  return deltaToNode(schema, value, { shared: () => shared });
}

/** Replays a change of a table that names its columns. */
export function replayTable(replay: TableReplay, change: AnyDelta): void {
  const edits = editsOf(change, replay.shared);
  const found =
    edits?.cells.every((edit) => positionOf(replay.table(), replay.at, edit) !== null) ?? false;
  if (!edits || !found) {
    replay.reread(readTable(replay.schema, replay.shared));
    return;
  }
  for (const [row, value] of edits.rows) {
    const at = positionOf(replay.table(), replay.at, { row });
    if (at !== null && attrKeys(value).length > 0) replay.row(at, value);
  }
  for (const edit of edits.cells) {
    const at = requireDefined(
      positionOf(replay.table(), replay.at, edit),
      'positionOf(replay.table(), replay.at, edit)',
    );
    replay.cell(at, edit.change, edit.shared);
  }
}

// Where each cell of a table sits: its rows' cells by column and spans, with the table's columns.
const shapeOf = (table: Node): string =>
  JSON.stringify([
    columnsOf(table),
    table.children.map((row) =>
      row.children.map((cell) => {
        const spans: unknown[] = [cell.attrs.colspan, cell.attrs.rowspan];
        return [columnOfCell(cell), ...spans];
      }),
    ),
  ]);

// The tables of `after` whose cells a change moved, added or removed, with the table `before` held
// where it held one with the same id: the children `before` does not hold the same are walked,
// each against `before`'s child at its index. Children both start and end with, as the same nodes,
// are passed over unread, so a change in a long document walks only what it changed.
function reshapedTables(before: Node | null, after: Node, out: Node[]): void {
  const ends = before
    ? sameEnds(before.content, after.content)
    : { start: 0, endA: 0, endB: after.childCount };
  const same = new Set<Node>();
  for (let index = ends.start; index < ends.endA; index += 1)
    if (before) same.add(before.child(index));
  for (let index = ends.start; index < ends.endB; index += 1) {
    const child = after.child(index);
    if (!same.has(child)) reshapedChild(before, { child, index }, out);
  }
}

// A child of `after` that `before` does not hold the same, walked against `before`'s child at its
// index: a table whose cells it moved, added or removed goes into `out`.
function reshapedChild(before: Node | null, at: { child: Node; index: number }, out: Node[]) {
  const { child, index } = at;
  if (child.isTextblock || child.isLeaf) return;
  const old = before && index < before.childCount ? before.child(index) : null;
  const counterpart = old?.type === child.type ? old : null;
  // A table's cells may hold tables of their own, walked as any other content.
  reshapedTables(counterpart, child, out);
  if (child.type.spec.tableRole !== 'table' || !columnsOf(child)) return;
  const held = counterpart?.attrs.dataId === child.attrs.dataId ? counterpart : null;
  if (!held || shapeOf(held) !== shapeOf(child)) out.push(child);
}

/**
 * The ids of the tables a writer's own change left otherwise than the room reads them, such as a
 * row left with two cells of one column or without a cell of one (DOCE-TABLES-1.8): only tables
 * whose cells it moved, added or removed are read.
 */
export function misreadTables(before: Node, after: Node, root: Type): string[] {
  const reshaped: Node[] = [];
  reshapedTables(before, after, reshaped);
  if (reshaped.length === 0) return [];
  const tables = tablesOf(root);
  return reshaped.flatMap((table) => {
    const id = String(table.attrs.dataId);
    const shared = tables(id);
    return shared && !readTable(table.type.schema, shared).eq(table) ? [id] : [];
  });
}
