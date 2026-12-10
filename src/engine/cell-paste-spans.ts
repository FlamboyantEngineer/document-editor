// Cells pasted over a cell that spans rows across the pasted rectangle's top or bottom edge
// (DOCE-TABLES-1.9). The table editing splits such a cell before it pastes, but inserts the
// split-off lower part at the cell's place in the table rather than in the document, so the part
// lands before the table, or the paste throws. Those cells are split here first, at their place
// in the document, and the cells pasted in the same transaction.

import type { Slice } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import {
  __clipCells as clipCells,
  __insertCells as insertCells,
  __pastedCells as pastedCells,
  CellSelection,
  selectionCell,
  TableMap,
} from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';

interface Rect {
  readonly start: number;
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

/** Splits, in `tr`, each cell between columns `left` and `right` spanning across row `row`. */
function splitRowSpans(tr: Transaction, rect: Rect, row: number): void {
  const { start } = rect;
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

/** Where the cells go: the selected cells, or from the caret's cell as far as the cells reach. */
function pasteRect(view: EditorView, width: number, height: number): Rect {
  const { selection } = view.state;
  if (selection instanceof CellSelection) {
    const start = selection.$anchorCell.start(-1);
    const map = TableMap.get(selection.$anchorCell.node(-1));
    const rect = map.rectBetween(
      selection.$anchorCell.pos - start,
      selection.$headCell.pos - start,
    );
    return { ...rect, start };
  }
  const $cell = selectionCell(view.state);
  const start = $cell.start(-1);
  const { top, left } = TableMap.get($cell.node(-1)).findCell($cell.pos - start);
  return { top, left, bottom: top + height, right: left + width, start };
}

/**
 * Pastes table cells over cells spanning rows across the pasted rectangle's edges, splitting them
 * first; false, pasting nothing, where no such cell is in the way.
 */
export function pasteOverSpannedRows(view: EditorView, slice: Slice): boolean {
  const pasted = pastedCells(slice);
  if (!pasted) return false;
  const rect = pasteRect(view, pasted.width, pasted.height);
  const tr = view.state.tr;
  splitRowSpans(tr, rect, rect.top);
  splitRowSpans(tr, rect, rect.bottom);
  if (!tr.docChanged) return false;
  const cells = clipCells(pasted, rect.right - rect.left, rect.bottom - rect.top);
  insertCells(
    view.state.apply(tr),
    (pasting: Transaction) => {
      for (const step of pasting.steps) tr.step(step);
      view.dispatch(
        tr.setSelection(pasting.selection.map(tr.doc, tr.mapping.slice(tr.steps.length))),
      );
    },
    rect.start,
    rect,
    cells,
  );
  return true;
}
