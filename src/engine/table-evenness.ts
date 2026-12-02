// Rows of one table left with different numbers of cells by two changes at once (DOCE-TABLES-1.8).
// A writer adds a column while another adds a row, or deletes a column while another adds a row:
// the shared document merges both, and the new row is a cell short or a cell long. The writers who
// changed the table's rows or columns, whose editors may change its structure, make its rows even
// again when such a change reaches them; any writer who edits a table that arrived uneven does the
// same. Every editor that repairs makes the same change: rows take the width most rows have, ties
// going to the first row; a short row gets empty cells where the full rows hold an empty column,
// else at its end; a long row loses its empty cells from the end, then its last cells, whose
// content moves into the last cell it keeps. A deleted column is never put back. Repairs that cross
// add a cell twice or move a block twice; the next repair takes the second one out again, which
// every editor does alike, so the deletions meet.

import { Fragment, type Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { fixTables } from 'prosemirror-tables';
import { ReplaceAroundStep, ReplaceStep } from 'prosemirror-transform';
import { createElementId, withElementIds } from './element-ids.js';

/** How many tables an editor remembers changing the rows or columns of; the oldest go first. */
const KEPT = 16;

const PARTS = new Set(['row', 'cell', 'header_cell']);

const roleOf = (node: ProseMirrorNode) => node.type.spec.tableRole as string | undefined;

const idOf = (node: ProseMirrorNode | null | undefined) => {
  const id: unknown = node?.attrs.dataId;
  return typeof id === 'string' && id ? id : null;
};

const isEmptyCell = (cell: ProseMirrorNode | null) =>
  cell?.childCount === 1 && cell.firstChild?.isTextblock === true && !cell.firstChild.content.size;

function hasSpans(table: ProseMirrorNode): boolean {
  let spans = false;
  table.descendants((node) => {
    if (!PARTS.has(roleOf(node) ?? '') || roleOf(node) === 'row') return !spans;
    spans ||= node.attrs.colspan !== 1 || node.attrs.rowspan !== 1;
    return false;
  });
  return spans;
}

// Whether a table's rows hold different numbers of cells, none spanning more than one.
function isUnevenTable(table: ProseMirrorNode): boolean {
  const widths = new Set<number>();
  table.forEach((row) => widths.add(row.childCount));
  return widths.size > 1 && !hasSpans(table);
}

// The width most rows have; ties go to the first row's, else to the narrowest.
function targetWidth(table: ProseMirrorNode): number {
  const counts = new Map<number, number>();
  table.forEach((row) => counts.set(row.childCount, (counts.get(row.childCount) ?? 0) + 1));
  const most = Math.max(...counts.values());
  const tied = [...counts].filter(([, count]) => count === most).map(([width]) => width);
  const first = table.firstChild?.childCount ?? 0;
  return tied.includes(first) ? first : Math.min(...tied);
}

// The columns empty in every row of the table's width.
function emptyColumns(full: readonly ProseMirrorNode[], width: number): number[] {
  const columns: number[] = [];
  for (let column = 0; column < width; column += 1)
    if (full.every((row) => isEmptyCell(row.maybeChild(column)))) columns.push(column);
  return columns;
}

function newCell(row: ProseMirrorNode, template: ProseMirrorNode | null): ProseMirrorNode | null {
  const type = row.firstChild?.type;
  const colwidth: unknown = template?.attrs.colwidth ?? null;
  const cell = type?.createAndFill({ dataId: createElementId(), colwidth });
  return cell ? withElementIds(cell) : null;
}

// A short row with empty cells at the table's empty columns, else at its end.
function paddedRow(row: ProseMirrorNode, width: number, full: readonly ProseMirrorNode[]) {
  const pads = new Set(emptyColumns(full, width).slice(0, width - row.childCount));
  const cells: ProseMirrorNode[] = [];
  let next = 0;
  for (let column = 0; column < width; column += 1) {
    const own = pads.has(column) ? null : row.maybeChild(next);
    const cell = own ?? newCell(row, full[0]?.maybeChild(column) ?? null);
    if (own) next += 1;
    if (cell) cells.push(cell);
  }
  return Fragment.fromArray(cells);
}

// A long row without its empty cells from the end, then without its last cells, whose content
// moves into the last cell the row keeps.
function trimmedRow(row: ProseMirrorNode, width: number): Fragment {
  const cells: ProseMirrorNode[] = [];
  row.forEach((cell) => cells.push(cell));
  for (let index = cells.length - 1; index >= 0 && cells.length > width; index -= 1)
    if (isEmptyCell(cells[index] ?? null)) cells.splice(index, 1);
  const moved = cells.splice(width).flatMap((cell) => cell.children);
  const last = cells[width - 1];
  if (moved.length && last) cells[width - 1] = last.copy(last.content.append(Fragment.from(moved)));
  return Fragment.fromArray(cells);
}

/** One row's new cells, from just inside the row's start to just inside its end. */
interface RowChange {
  readonly from: number;
  readonly to: number;
  readonly cells: Fragment;
}

function evenRows(table: ProseMirrorNode, pos: number): RowChange[] {
  const width = targetWidth(table);
  if (width < 1) return [];
  const full = table.children.filter((row) => row.childCount === width);
  const changes: RowChange[] = [];
  table.forEach((row, offset) => {
    if (row.childCount === width) return;
    const from = pos + 1 + offset + 1;
    const cells = row.childCount < width ? paddedRow(row, width, full) : trimmedRow(row, width);
    changes.push({ from, to: from + row.content.size, cells });
  });
  return changes;
}

// The second of two equal blocks with one id side by side in a cell, which two crossing repairs
// moved into it each: the ranges to delete.
function repeatedBlocks(table: ProseMirrorNode, pos: number): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  table.descendants((node, at) => {
    if (roleOf(node) === 'row') return true;
    let offset = pos + 1 + at + 1;
    let previous: ProseMirrorNode | null = null;
    node.forEach((block) => {
      if (previous && idOf(block) && idOf(block) === idOf(previous) && block.eq(previous))
        ranges.push({ from: offset, to: offset + block.nodeSize });
      previous = block;
      offset += block.nodeSize;
    });
    return false;
  });
  return ranges;
}

interface Found {
  readonly pos: number;
  readonly node: ProseMirrorNode;
}

// The tables of `doc` that the picked transactions changed, by where they are in it.
function changedTables(
  transactions: readonly Transaction[],
  doc: ProseMirrorNode,
  pick: (tr: Transaction) => boolean,
): Found[] {
  const found = new Map<number, ProseMirrorNode>();
  const size = doc.content.size;
  transactions.forEach((tr, index) => {
    if (!tr.docChanged || !pick(tr)) return;
    const later = transactions.slice(index + 1);
    const map = (at: number, assoc: number) =>
      later.reduce((pos, each) => each.mapping.map(pos, assoc), at);
    tr.steps.forEach((step, stepIndex) => {
      const rest = tr.mapping.slice(stepIndex + 1);
      // The changed range after the step: the third and fourth of the four positions it reports.
      step.getMap().forEach((...range) => {
        const [, , from = 0, to = 0] = range;
        const [start, end] = [map(rest.map(from, -1), -1), map(rest.map(to, 1), 1)];
        doc.nodesBetween(Math.min(start, size), Math.min(end, size), (node, pos) => {
          if (roleOf(node) === 'table') found.set(pos, node);
          return roleOf(node) !== 'table';
        });
      });
    });
  });
  return [...found].map(([pos, node]) => ({ pos, node }));
}

// Whether a table was uneven before the picked changes, where they leave it at `pos`.
function arrivedUneven(transactions: readonly Transaction[], before: EditorState, table: Found) {
  const pos = transactions.reduceRight((at, tr) => tr.mapping.invert().map(at, 1), table.pos);
  const was = before.doc.nodeAt(pos);
  return Boolean(was && idOf(was) === idOf(table.node) && isUnevenTable(was));
}

const holdsParts = (content: Fragment) => {
  let holds = false;
  content.descendants((node) => {
    holds ||= PARTS.has(roleOf(node) ?? '');
    return !holds;
  });
  return holds;
};

// The tables whose rows or columns a change added or deleted, by their ids.
function restructured(tr: Transaction): string[] {
  const ids: string[] = [];
  tr.steps.forEach((step, index) => {
    const before = tr.docs[index];
    if (!before || !(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return;
    if (!holdsParts(step.slice.content) && !holdsParts(before.slice(step.from, step.to).content))
      return;
    const $from = before.resolve(step.from);
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      if (roleOf($from.node(depth)) !== 'table') continue;
      const id = idOf($from.node(depth));
      if (id) ids.push(id);
      return;
    }
  });
  return ids;
}

const remember = (kept: readonly string[], ids: readonly string[]) =>
  ids.length ? [...kept.filter((id) => !ids.includes(id)), ...new Set(ids)].slice(-KEPT) : kept;

// The repair of `tables` on a new transaction: their rows made even, or the blocks two repairs
// moved into one cell taken out again.
function repairOf(state: EditorState, tables: readonly Found[]): Transaction | null {
  const changes = tables.flatMap(({ node, pos }) =>
    isUnevenTable(node)
      ? evenRows(node, pos)
      : repeatedBlocks(node, pos).map((range) => ({ ...range, cells: Fragment.empty })),
  );
  if (!changes.length) return null;
  const tr = state.tr;
  for (const { from, to, cells } of changes.toSorted((a, b) => b.from - a.from))
    tr.replaceWith(from, to, cells);
  return tr.setMeta('addToHistory', false);
}

const tableEvennessKey = new PluginKey<readonly string[]>('table-evenness');

/**
 * Makes a table's rows even again when two changes at once leave them uneven (DOCE-TABLES-1.8): the
 * writer's editor repairs the tables it changed the rows or columns of when a change from
 * elsewhere leaves them uneven, and any table that arrived uneven when the writer edits it.
 */
export function createTableEvenness(isRemote: (tr: Transaction) => boolean): Plugin {
  return new Plugin<readonly string[]>({
    key: tableEvennessKey,
    state: {
      init: () => [],
      apply: (tr, kept) =>
        !tr.docChanged || isRemote(tr) ? kept : remember(kept, restructured(tr)),
    },
    appendTransaction(transactions, before, after) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      const kept = new Set(tableEvennessKey.getState(after) ?? []);
      const local = changedTables(transactions, after.doc, (tr) => !isRemote(tr)).filter(
        (table) => isUnevenTable(table.node) && arrivedUneven(transactions, before, table),
      );
      const remote = changedTables(transactions, after.doc, isRemote).filter((table) =>
        kept.has(idOf(table.node) ?? ''),
      );
      const tables = new Map([...remote, ...local].map((table) => [table.pos, table]));
      const repair = repairOf(after, [...tables.values()]);
      if (repair) return repair;
      const spanned = remote.some(({ node }) => hasSpans(node));
      return spanned ? (fixTables(after, before)?.setMeta('addToHistory', false) ?? null) : null;
    },
  });
}
