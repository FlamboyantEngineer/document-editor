// Cells pasted over a cell that spans rows across the pasted rectangle's top or bottom edge
// (DOCE-TABLES-1.9). The table editing splits such a cell before it pastes, but inserts the
// split-off lower part at the cell's place in the table rather than in the document, so the part
// lands before the table, or the paste throws. Those cells are split here first, at their place
// in the document, and the cells pasted in the same transaction.

import type { Transaction } from 'prosemirror-state';
import {
  type __Area as Area,
  __insertCells as insertCells,
  CellSelection,
  nextCell,
  TableMap,
  type TableRect,
} from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { requireDefined } from '../utils/value-guards.js';
import { appendTransaction } from './table-parts.js';

/** Splits, in `tr`, each cell between columns `left` and `right` spanning across row `row`. */
function splitRowSpans(tr: Transaction, rect: TableRect, row: number): void {
  const { tableStart: start } = rect;
  const table = tr.doc.nodeAt(start - 1);
  if (!table) return;
  const map = TableMap.get(table);
  if (row <= 0 || row >= map.height) return;
  const right = Math.min(rect.right, map.width);
  const steps = tr.steps.length;
  for (let column = rect.left; column < right; column += 1) {
    const index = row * map.width + column;
    const pos = map.map[index];
    const cell = pos === undefined ? null : table.nodeAt(pos);
    if (pos === undefined || !cell || map.map[index - map.width] !== pos) continue;
    const place = map.findCell(pos);
    const mapping = tr.mapping.slice(steps);
    const span = Number(cell.attrs['rowspan']);
    tr.setNodeMarkup(mapping.map(pos + start), null, { ...cell.attrs, rowspan: row - place.top });
    const lower = cell.type.createAndFill({ ...cell.attrs, rowspan: place.top + span - row });
    if (lower) tr.insert(mapping.map(map.positionAt(row, place.left, table) + start), lower);
    column = place.right - 1;
  }
}

// insertCells finds its head by skipping cells starting on earlier rows. That can select the
// next column or throw at the end of a row. Remove the temporary lower cell from fitCells and
// point the selection at the cell that actually covers the bottom-right corner.
function restoreCorner(tr: Transaction, rowspan: number): void {
  const { selection } = tr;
  if (!(selection instanceof CellSelection)) throw new Error('Expected pasted cells.');
  const { $anchorCell, $headCell } = selection;
  const upper = requireDefined(nextCell($headCell, 'vert', -1), 'upper corner');
  tr.delete($headCell.pos, selection.$to.after());
  tr.setNodeAttribute(upper.pos, 'rowspan', rowspan);
  tr.setSelection(CellSelection.create(tr.doc, $anchorCell.pos, upper.pos));
}

/** Paste the fitted cells in one edit, splitting any row spans crossing their top or bottom. */
export function pasteOverSpannedRows(
  view: EditorView,
  target: TableRect,
  cells: Area & { cornerSpan: number },
): void {
  const rect = { ...target, right: target.left + cells.width, bottom: target.top + cells.height };
  const tr = view.state.tr;
  splitRowSpans(tr, rect, rect.top);
  splitRowSpans(tr, rect, rect.bottom);
  const state = tr.docChanged ? view.state.apply(tr) : view.state;
  insertCells(
    state,
    (pasting) => {
      if (cells.cornerSpan > 1) restoreCorner(pasting, cells.cornerSpan);
      view.dispatch(tr.docChanged ? appendTransaction(tr, pasting) : pasting);
    },
    rect.tableStart,
    rect,
    cells,
  );
}
