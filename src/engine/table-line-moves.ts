// Moving complete table lines keeps the rows' identities with their cells and preserves the
// header/body roles of their destinations. A merged cell makes the lines it spans inseparable.
import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import type { Command } from 'prosemirror-state';
import { CellSelection, TableMap } from 'prosemirror-tables';
import { validId } from './element-id-counts.js';
import { notePlacement } from './placement.js';
import type { TableAxis } from './tables.js';

/** The table node at a position before it, or null. */
export function tableAt(doc: ProseMirrorNode, pos: number): ProseMirrorNode | null {
  if (!Number.isInteger(pos) || pos < 0 || pos >= doc.content.size) return null;
  const node = doc.nodeAt(pos);
  return node?.type.spec.tableRole === 'table' ? node : null;
}

interface Lines {
  readonly axis: TableAxis;
  readonly first: number;
  readonly end: number;
}

// The cell covering each corner, even when the cell starts in an earlier row or column.
export function lineSelection(table: ProseMirrorNode, start: number, { axis, first, end }: Lines) {
  const map = TableMap.get(table);
  const a = axis === 'row' ? first * map.width : first;
  const b = axis === 'row' ? end * map.width - 1 : (map.height - 1) * map.width + end - 1;
  return { anchor: start + (map.map[a] ?? 0), head: start + (map.map[b] ?? 0) };
}

function lineBounds(map: TableMap, range: Lines): [first: number, end: number] {
  const row = range.axis === 'row';
  const count = row ? map.height : map.width;
  const across = row ? map.width : map.height;
  const crosses = (line: number) => {
    for (let at = 0; at < across; at++) {
      const index = row ? line * map.width + at : at * map.width + line;
      if (map.map[index] === map.map[index - (row ? map.width : 1)]) return true;
    }
    return false;
  };
  let { first, end } = range;
  while (first > 0 && crosses(first)) first--;
  while (end < count && crosses(end)) end++;
  return [first, end];
}

// Reuse each original cell, except when moving it across a header boundary changes its type.
export function reorderTable(
  table: ProseMirrorNode,
  axis: TableAxis,
  order: readonly number[],
): ProseMirrorNode {
  const map = TableMap.get(table);
  const cells = new Map<number, ProseMirrorNode>();
  table.forEach((row, at) => row.forEach((cell, offset) => cells.set(at + 1 + offset, cell)));
  const seen = new Set<number>();
  const rows: ProseMirrorNode[] = [];
  for (let row = 0; row < map.height; row++) {
    const sourceRow = axis === 'row' ? (order[row] ?? row) : row;
    const moved: ProseMirrorNode[] = [];
    for (let column = 0; column < map.width; column++) {
      const sourceColumn = axis === 'column' ? (order[column] ?? column) : column;
      const offset = map.map[sourceRow * map.width + sourceColumn];
      if (offset === undefined || seen.has(offset)) continue;
      seen.add(offset);
      const cell = cells.get(offset);
      const type = cells.get(map.map[row * map.width + column] ?? 0)?.type;
      if (cell && type)
        moved.push(cell.type === type ? cell : type.create(cell.attrs, cell.content, cell.marks));
    }
    rows.push(table.child(sourceRow).copy(Fragment.fromArray(moved)));
  }
  return table.copy(Fragment.fromArray(rows));
}

/** Moves a contiguous selection of rows or columns to a target, extending both over merged cells. */
export function moveLines(
  pos: number,
  range: Lines,
  target: (first: number, end: number) => number,
): Command {
  return (state, dispatch) => {
    const table = tableAt(state.doc, pos);
    if (!table) return false;
    const map = TableMap.get(table);
    const count = range.axis === 'row' ? map.height : map.width;
    if (!Number.isInteger(range.first) || range.first < 0 || range.end > count) return false;
    const [first, end] = lineBounds(map, range);
    const to = target(first, end);
    if (!Number.isInteger(to) || to < 0 || to >= count || (to >= first && to < end)) return false;
    if (dispatch) {
      const [before, after] = lineBounds(map, { axis: range.axis, first: to, end: to + 1 });
      const length = end - first;
      const at = to < first ? before : after - length;
      const others = Array.from({ length: count }, (_, i) => i);
      const selected = others.splice(first, length);
      const order = others.slice(0, at).concat(selected, others.slice(at));
      const next = reorderTable(table, range.axis, order);
      const tr = state.tr.replaceWith(pos, pos + table.nodeSize, next);
      if (range.axis === 'row') {
        const ids = next.children.flatMap((row) => validId(row) ?? []);
        if (ids.length === next.childCount)
          notePlacement(tr, table, (id) => ({ kind: 'rows', id, order: ids }));
      }
      const { anchor, head } = lineSelection(next, pos + 1, {
        axis: range.axis,
        first: at,
        end: at + length,
      });
      dispatch(tr.setSelection(CellSelection.create(tr.doc, head, anchor)).scrollIntoView());
    }
    return true;
  };
}
