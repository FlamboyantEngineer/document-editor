// A stored table's column widths as the reader keeps them (DOCE-FORMAT-1.10): complete or absent.
// Every cell that covers a column states that column's width, the width most of its cells state;
// a table with a column no cell states a width for keeps none. An editor would otherwise even the
// widths out after a writer's first change, in the writer's name, an attribute change the room
// refuses from a writer who may only suggest (DOCE-COLLAB-7.2), and with a width of 0 for the
// column it cannot tell.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { isNumber } from '../../utils/value-guards.js';
import { type Located, report } from './document-format-read-context.js';

// The width a cell states for each column it covers, positive widths only.
function statedWidths(cell: ProseMirrorNode): (number | null)[] {
  const stored: unknown = cell.attrs.colwidth;
  const widths: readonly unknown[] = Array.isArray(stored) ? stored : [];
  const span = Number(cell.attrs.colspan) || 1;
  return Array.from({ length: span }, (_, index) => {
    const width = widths[index];
    return isNumber(width) && width > 0 ? width : null;
  });
}

// Each column's width, the one most of its cells state, the first stated on a tie; null for a
// column no cell states one for.
function columnWidths(table: ProseMirrorNode, map: TableMap): (number | null)[] {
  const counts = Array.from({ length: map.width }, () => new Map<number, number>());
  for (const pos of new Set(map.map)) {
    const cell = table.nodeAt(pos);
    if (!cell) continue;
    const first = map.colCount(pos);
    statedWidths(cell).forEach((width, index) => {
      const count = counts[first + index];
      if (width !== null && count) count.set(width, (count.get(width) ?? 0) + 1);
    });
  }
  return counts.map((count) => {
    let best: number | null = null;
    for (const [width, times] of count)
      if (best === null || times > (count.get(best) ?? 0)) best = width;
    return best;
  });
}

/** A table as read, and whether reading it settled its widths. */
interface SettledTable {
  readonly table: ProseMirrorNode;
  readonly changed: boolean;
}

/**
 * A table whose cells state its column widths completely, or none when a column has no width; the
 * table as it is when it already does. Says whether it changed.
 */
function settleTableWidths(table: ProseMirrorNode): SettledTable {
  const map = TableMap.get(table);
  const widths = columnWidths(table, map);
  const complete = widths.every((width) => width !== null);
  let changed = false;
  const rows: ProseMirrorNode[] = [];
  table.forEach((row, rowOffset) => {
    const cells: ProseMirrorNode[] = [];
    row.forEach((cell, cellOffset) => {
      const first = map.colCount(rowOffset + 1 + cellOffset);
      const span = Number(cell.attrs.colspan) || 1;
      const colwidth = complete ? widths.slice(first, first + span) : null;
      const same = JSON.stringify(colwidth) === JSON.stringify(cell.attrs.colwidth ?? null);
      changed ||= !same;
      cells.push(
        same ? cell : cell.type.create({ ...cell.attrs, colwidth }, cell.content, cell.marks),
      );
    });
    rows.push(row.copy(Fragment.fromArray(cells)));
  });
  return { table: changed ? table.copy(Fragment.fromArray(rows)) : table, changed };
}

/**
 * A captioned object as read: a table with its column widths complete or absent
 * (`settleTableWidths`), with a problem reported at `at` when they were neither; any other object
 * as it is.
 */
export function settledTable(object: ProseMirrorNode | null, at: Located): ProseMirrorNode | null {
  if (object?.type.name !== 'table') return object;
  const settled = settleTableWidths(object);
  if (settled.changed) report(at, 'column widths are given for some cells or columns only');
  return settled.table;
}
