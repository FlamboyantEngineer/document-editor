// A paste in a table either fills the selected cells with content, or brings cells of
// its own. Tile the copied grid before assigning the destination's header roles.

import { Fragment, type Node as ProseMirrorNode, type NodeType, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import {
  __pastedCells as pastedCells,
  CellSelection,
  isInTable,
  type Rect,
  selectedRect,
  TableMap,
  tableNodeTypes,
} from 'prosemirror-tables';
import { Transform } from 'prosemirror-transform';
import { numbersOrNull } from './attr-values.js';
import { pasteCellGrid } from './cell-paste-spans.js';
import { tableHeaders } from './table-headers.js';

// The table a slice holds as its only block, captioned or not; null for any other slice.
function onlyTable(slice: Slice): ProseMirrorNode | null {
  const { content } = slice;
  if (content.childCount !== 1) return null;
  const block = content.child(0);
  if (block.type.spec.tableRole === 'table') return block;
  if (block.type.name !== 'table_figure') return null;
  let table: ProseMirrorNode | null = null;
  block.forEach((child) => {
    if (child.type.spec.tableRole === 'table') table = child;
  });
  return table;
}

// Pasting text into selected cells changes only their content, preserving merged cells,
// header roles, widths and other formatting. Fit the content inside one cell first.
function fillSelection(state: EditorState, slice: Slice): Transaction | null {
  const { selection } = state;
  if (!(selection instanceof CellSelection)) return null;
  const cell = tableNodeTypes(state.schema).cell.createAndFill();
  if (!cell) return null;
  const content = new Transform(cell).replace(0, cell.content.size, slice).doc.content;
  const tr = state.tr;
  const ranges = [...selection.ranges].sort((a, b) => b.$from.pos - a.$from.pos);
  for (const { $from, $to } of ranges) tr.replaceWith($from.pos, $to.pos, content);
  return tr;
}

// Clip spans and their column widths to the available slots in the last copy.
function fittedCell(
  cell: ProseMirrorNode,
  type: NodeType,
  space: { width: number; height: number },
) {
  const { attrs } = cell;
  const colspan = Math.min(space.width, Number(attrs.colspan));
  const rowspan = Math.min(space.height, Number(attrs.rowspan));
  if (colspan === attrs.colspan && rowspan === attrs.rowspan)
    return cell.type === type ? cell : type.create(attrs, cell.content, cell.marks);
  const colwidth = numbersOrNull(attrs.colwidth)?.slice(0, colspan) ?? null;
  return type.create({ ...attrs, colspan, rowspan, colwidth }, cell.content, cell.marks);
}

// Each merged cell contributes only its upper left corner, including when it covers
// an entire subsequent row. Map source positions once even for a large spreadsheet.
function readGrid(source: ProseMirrorNode) {
  const map = TableMap.get(source);
  const cells = new Map<number, ProseMirrorNode>();
  source.forEach((row, at) => row.forEach((cell, offset) => cells.set(at + 1 + offset, cell)));
  const empty = tableNodeTypes(source.type.schema).cell.createAndFill();
  return (dx: number, dy: number) => {
    const x = dx % map.width;
    const y = dy % map.height;
    const index = y * map.width + x;
    const pos = map.map[index];
    // A blank HTML row has no cells of its own. Fill only slots left uncovered by row spans.
    if (!pos) return empty;
    if (x > 0 && pos === map.map[index - 1]) return null;
    if (y > 0 && pos === map.map[index - map.width]) return null;
    return cells.get(pos);
  };
}

function gridRows(source: ProseMirrorNode, target: ProseMirrorNode, rect: Rect): Fragment[] {
  const read = readGrid(source);
  const types = tableNodeTypes(target.type.schema);
  const headers = tableHeaders(target);
  const rows: Fragment[] = [];
  for (let row = rect.top; row < rect.bottom; row += 1) {
    const placed: ProseMirrorNode[] = [];
    for (let col = rect.left; col < rect.right; col += 1) {
      const cell = read(col - rect.left, row - rect.top);
      if (!cell) continue;
      const type = row < headers.rows || col < headers.columns ? types.header_cell : types.cell;
      placed.push(fittedCell(cell, type, { width: rect.right - col, height: rect.bottom - row }));
    }
    rows.push(Fragment.fromArray(placed));
  }
  return rows;
}

function pasteInTable(state: EditorState, slice: Slice): Transaction | null {
  const table = onlyTable(slice);
  if (table?.childCount === 0) return state.tr;
  const cells = pastedCells(table ? new Slice(Fragment.from(table), 0, 0) : slice);
  if (!cells) return fillSelection(state, slice);
  const types = tableNodeTypes(state.schema);
  const source = types.table.create(
    null,
    cells.rows.map((row) => types.row.create(null, row)),
  );
  const map = TableMap.get(source);
  if (map.width <= 0 || !map.height) return state.tr;
  const target = selectedRect(state);
  const rect =
    state.selection instanceof CellSelection
      ? target
      : { ...target, bottom: target.top + map.height, right: target.left + map.width };
  const rows = gridRows(source, target.table, rect);
  return pasteCellGrid(state.tr, rect, rows);
}

/** Paste into the grid before table editing can nest a captioned table in the cell. */
export function createCellPaste(): Plugin {
  return new Plugin({
    key: new PluginKey('cell-paste'),
    props: {
      handlePaste(view, _event, slice) {
        if (!isInTable(view.state)) return false;
        if (!slice.size) return true;
        const tr = pasteInTable(view.state, slice);
        if (!tr) return false;
        if (tr.docChanged)
          view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
        return true;
      },
    },
  });
}
