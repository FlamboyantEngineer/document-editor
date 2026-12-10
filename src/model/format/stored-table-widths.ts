// A stored table's column widths as the table editing keeps them (DOCE-FORMAT-1.10): a column
// some cells give a width gives it in every cell that covers it, as the table editing would make
// it on a writer's first change, in that writer's name, an attribute change the room refuses from
// a writer who may only suggest (DOCE-COLLAB-7.2). The reader makes it as it reads instead.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';

/**
 * A captioned object as read: a table whose cells give each column the width the table editing
 * reads for it (`TableMap` colwidth mismatches made good); any other object as it is.
 */
export function settledTable(object: ProseMirrorNode | null): ProseMirrorNode | null {
  if (object?.type.name !== 'table') return object;
  const widths = new Map<number, readonly number[]>();
  for (const problem of TableMap.get(object).problems ?? [])
    if (problem.type === 'colwidth mismatch') widths.set(problem.pos, problem.colwidth);
  if (widths.size === 0) return object;
  const rows: ProseMirrorNode[] = [];
  object.forEach((row, rowOffset) => {
    const cells: ProseMirrorNode[] = [];
    row.forEach((cell, cellOffset) => {
      const colwidth = widths.get(rowOffset + 1 + cellOffset);
      cells.push(
        colwidth ? cell.type.create({ ...cell.attrs, colwidth }, cell.content, cell.marks) : cell,
      );
    });
    rows.push(row.copy(Fragment.fromArray(cells)));
  });
  return object.copy(Fragment.fromArray(rows));
}
