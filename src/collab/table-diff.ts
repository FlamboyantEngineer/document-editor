// A writer's change of a table row in a shared document by column (DOCE-TABLES-1.8). The editor
// holds the row as the room reads it (`readTableRows`), one cell for each column, while the room
// holds the cells writers wrote, in any order, none in a column a row was added without, or two
// where two writers wrote into one such empty cell at once. Each cell's change goes to the room's
// cells of its column: into its cell; into a new cell when the room holds none, as writing into an
// empty read cell does; or, for two cells read as one, into each cell the part of the content it
// holds.

import { ContentType, Type } from '@y/y';
import type { DeltaBuilderAny } from 'lib0/delta';
import { Fragment, type Node, type Schema } from 'prosemirror-model';
import { columnOfCell, columnsOf } from '../model/table-columns.js';
import { diffFragments } from '../utils/fragment-diff.js';
import { isString, requireDefined } from '../utils/value-guards.js';
import { type AnyDelta, deltaToNode, nodeToDelta } from './delta.js';
import { mergedCell, type ReadBlock, readBlocks } from './table-read.js';

/** How a cell changes: from the editor's cell to its new one, in the room's cell that holds it. */
type CellChange = (
  a: Node,
  b: Node,
  at: { readonly shared: Type; readonly atA?: number; readonly atB?: number },
) => AnyDelta;

/** A shared document's tables by their element ids, found the first time one is asked for. */
export function tablesOf(root: Type): (id: string) => Type | undefined {
  let found: Map<string, Type> | null = null;
  const walk = (type: Type) => {
    for (let item = type._start; item !== null; item = item.right) {
      if (item.deleted || !(item.content instanceof ContentType)) continue;
      const child = item.content.type;
      const id: unknown = child.getAttr('dataId');
      if (String(child.name) === 'table' && isString(id) && !found?.has(id)) found?.set(id, child);
      walk(child);
    }
  };
  return (id) => {
    if (!found) {
      found = new Map();
      walk(root);
    }
    return found.get(id);
  };
}

/**
 * A table as a writer sends it: without the cells that name a column the table does not hold,
 * which no reader shows and a room's guard refuses (DOCE-TABLES-1.8). A step mapped through
 * another writer's change can leave one, as a row added to a table inside a cell that lands
 * between the rows of the table around it; the writer then reads the table again as the room holds
 * it. The same table when every cell names one of its columns or none.
 */
export function placedTable(table: Node): Node {
  const columns = columnsOf(table);
  if (!columns) return table;
  const isPlaced = (cell: Node) => {
    const column = columnOfCell(cell);
    return column === null || Object.hasOwn(columns, column);
  };
  let moved = false;
  const rows: Node[] = [];
  table.forEach((row) => {
    if (row.children.every(isPlaced)) rows.push(row);
    else {
      moved = true;
      rows.push(row.copy(Fragment.fromArray(row.children.filter(isPlaced))));
    }
  });
  return moved ? table.copy(Fragment.fromArray(rows)) : table;
}

// The room's cells of a row by the column each names, in the room's order.
function roomCells(row: Type) {
  const cells: (Type | null)[] = [];
  const byColumn = new Map<string, number[]>();
  for (let index = 0; index < row.length; index += 1) {
    const child: unknown = row.get(index);
    cells.push(child instanceof Type ? child : null);
    if (!(child instanceof Type)) continue;
    const column: unknown = child.getAttr('column');
    if (!isString(column)) continue;
    const held = byColumn.get(column);
    if (held) held.push(index);
    else byColumn.set(column, [index]);
  }
  return { cells, byColumn };
}

/** One column's cell of an editor's row: two or more cells of the column are read as one. */
interface EditorCell {
  readonly node: Node;
  readonly index: number;
  readonly merged: boolean;
}

// An editor row's cells by column, with the index of each column's first; null when a cell names
// none. A row a writer's own change left with two cells of one column is written as the room reads
// it, as one (DOCE-TABLES-1.8).
function editorCells(row: Node): Map<string, EditorCell> | null {
  const groups = new Map<string, { nodes: Node[]; index: number }>();
  for (let index = 0; index < row.childCount; index += 1) {
    const node = row.child(index);
    const column = columnOfCell(node);
    if (column === null) return null;
    const held = groups.get(column);
    if (held) held.nodes.push(node);
    else groups.set(column, { nodes: [node], index });
  }
  const cells = new Map<string, EditorCell>();
  for (const [column, { nodes, index }] of groups)
    cells.set(column, { node: mergedCell(nodes), index, merged: nodes.length > 1 });
  return cells;
}

// Whether a column's cell is the same before and after a change.
const sameCell = (a: EditorCell, b: EditorCell) =>
  a.node === b.node || ((a.merged || b.merged) && a.node.eq(b.node));

// The attributes a change set or took away on a cell, given to another cell's.
function changedAttrs(a: Node, b: Node, onto: Node['attrs']): Node['attrs'] {
  const changed = Object.entries(b.attrs).filter(
    ([key, value]) => JSON.stringify(a.attrs[key]) !== JSON.stringify(value),
  );
  return { ...onto, ...Object.fromEntries(changed) };
}

// A read block's new inline content cut into the parts its cells gave it, each boundary moved by
// the change: one inside the changed stretch goes to its start.
function cutParts(read: ReadBlock, block: Node): Node[] {
  const diff = diffFragments(read.block.content, block.content);
  const cuts: number[] = [0];
  let at = 0;
  for (const part of read.parts.slice(0, -1)) {
    at += part.size;
    const moved =
      !diff || at <= diff.start ? at : at >= diff.endA ? at + diff.endB - diff.endA : diff.start;
    cuts.push(Math.max(requireDefined(cuts.at(-1), 'cuts.at(-1)'), moved));
  }
  cuts.push(block.content.size);
  return read.parts.map((_, index) =>
    block.copy(block.content.cut(cuts[index] ?? 0, cuts[index + 1])),
  );
}

// The change of a cell read from two or more of the room's cells: the new content shared out as
// the reading put it together (`readBlocks`), each block going with the cell whose block it
// follows with its own id, a block read from two cells cut between them, and the change of the
// cell's attributes on the first cell.
function sharedOutChange(
  schema: Schema,
  { a, b, cells }: { a: Node; b: Node; cells: readonly Type[] },
  change: CellChange,
): AnyDelta[] {
  const nodes = cells.map((shared) =>
    deltaToNode(schema, shared.toDelta({ deep: true }), {
      shared: () => shared,
    }),
  );
  const read = readBlocks(nodes);
  const owners = new Map(read.map((each) => [String(each.block.attrs.dataId), each]));
  const parts = nodes.map((): Node[] => []);
  let current = read[0]?.parts[0]?.cell ?? 0;
  b.forEach((block) => {
    const owner = owners.get(String(block.attrs.dataId));
    const own =
      owner && owner.id !== block.attrs.dataId
        ? block.type.create({ ...block.attrs, dataId: owner.id }, block.content, block.marks)
        : block;
    if (!owner || owner.parts.length < 2 || !block.isTextblock) {
      const first = owner?.parts[0]?.cell ?? current;
      if (first >= current) current = first;
      parts[current]?.push(own);
      return;
    }
    cutParts(owner, own).forEach((piece, index) => {
      const cell = requireDefined(owner.parts[index]?.cell, 'owner.parts[index]?.cell');
      parts[cell]?.push(piece);
      current = Math.max(current, cell);
    });
  });
  const readCells = new Set(read.flatMap((each) => each.parts.map(({ cell }) => cell)));
  return nodes.map((node, index) => {
    const attrs = index === 0 ? changedAttrs(a, b, node.attrs) : node.attrs;
    const content = readCells.has(index) ? Fragment.fromArray(parts[index] ?? []) : node.content;
    const shared = requireDefined(cells[index], 'cells[index]');
    return change(node, node.type.create(attrs, content, node.marks), { shared });
  });
}

/** What a row's change does to the room's row: its cells' changes, or null to delete, and inserts. */
interface RowEdits {
  readonly edits: Map<number, AnyDelta | null>;
  readonly inserts: Map<number, AnyDelta[]>;
}

// The change of one column's cell of a row onto the room's cells of the column, `held`.
function columnEdit(
  { was, cell, held }: { was: EditorCell; cell: EditorCell; held: readonly number[] },
  {
    room,
    edits,
    change,
  }: { room: ReturnType<typeof roomCells>; edits: RowEdits['edits']; change: CellChange },
): void {
  const cells = held.map((at) => requireDefined(room.cells[at], 'room.cells[at]'));
  if (cells.length > 1) {
    const { schema } = cell.node.type;
    sharedOutChange(schema, { a: was.node, b: cell.node, cells }, change).forEach((each, index) =>
      edits.set(requireDefined(held[index], 'held[index]'), each),
    );
    return;
  }
  // A merged cell's content is not where the editor's steps placed it.
  const shared = requireDefined(cells[0], 'cells[0]');
  const at = was.merged || cell.merged ? { shared } : { shared, atA: was.index, atB: cell.index };
  edits.set(requireDefined(held[0], 'held[0]'), change(was.node, cell.node, at));
}

// The edits a row's change makes on the room's row, by column.
function rowEdits(
  { before, after }: { before: Map<string, EditorCell>; after: Map<string, EditorCell> },
  room: ReturnType<typeof roomCells>,
  change: CellChange,
): RowEdits {
  const edits = new Map<number, AnyDelta | null>();
  const inserts = new Map<number, AnyDelta[]>();
  for (const [column] of before)
    if (!after.has(column))
      for (const index of room.byColumn.get(column) ?? []) edits.set(index, null);
  // Where a new cell goes: after the room's cells of the column before it.
  let place = 0;
  for (const [column, cell] of after) {
    const held = room.byColumn.get(column) ?? [];
    const was = before.get(column);
    if (!was || !sameCell(was, cell)) {
      if (was && held.length) columnEdit({ was, cell, held }, { room, edits, change });
      else inserts.set(place, [...(inserts.get(place) ?? []), nodeToDelta(cell.node)]);
    }
    if (held.length) place = Math.max(place, requireDefined(held.at(-1), 'held.at(-1)') + 1);
  }
  return { edits, inserts };
}

/**
 * Appends the change of a row's cells to `builder`, by column, onto the room's row; false, with
 * nothing appended, when a cell of the editor's names no column, which the change is then read
 * without.
 */
export function appendRowByColumn(
  builder: DeltaBuilderAny,
  { a, b, shared }: { a: Node; b: Node; shared: Type },
  change: CellChange,
): boolean {
  const [before, after] = [editorCells(a), editorCells(b)];
  if (!before || !after) return false;
  const room = roomCells(shared);
  const { edits, inserts } = rowEdits({ before, after }, room, change);
  let kept = 0;
  for (let index = 0; index <= room.cells.length; index += 1) {
    const added = inserts.get(index);
    const edit = edits.get(index);
    if ((added || edit !== undefined) && kept > 0) {
      builder.retain(kept);
      kept = 0;
    }
    if (added) builder.insert(added);
    if (index === room.cells.length) break;
    if (edit === undefined || edit?.isEmpty()) kept += 1;
    else if (edit === null) builder.delete(1);
    else builder.modify(edit);
  }
  return true;
}
