// The tables an undo made as steps changes, as the shared document reads them by their columns
// (DOCE-TABLES-1.8, DOCE-COLLAB-6.11): a change of a table's columns is taken back by the columns it
// changed alone, a table the undo changed is written as it reads, and a table whose read would drop
// another writer's text is kept whole.

import { Fragment, type Node } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { AttrStep, ReplaceAroundStep, ReplaceStep, type Step } from 'prosemirror-transform';
import {
  columnChanges,
  columnOfCell,
  COLUMNS_ATTR,
  columnsOf,
  withColumnChanges,
} from '../model/table-columns.js';
import { readTableRows } from './table-read.js';
import type { LoggedStep, Range } from './undo-log.js';

/** An undo made as steps, as far as its tables go. */
interface TableChange {
  readonly tr: Transaction;
  readonly mirrors: readonly (number | null)[];
  /** What other writers inserted since that holds text, where it now is. */
  readonly inserted: readonly Range[];
}

// Whether a step changes a table with one of the ids, or anything inside it.
function changesTable(doc: Node, step: Step, ids: ReadonlySet<string>): boolean {
  const at =
    step instanceof AttrStep
      ? step.pos
      : step instanceof ReplaceStep || step instanceof ReplaceAroundStep
        ? step.from
        : null;
  if (ids.size === 0 || at === null || at > doc.content.size) return false;
  const isTable = (node: Node | null | undefined) =>
    node?.type.spec.tableRole === 'table' && ids.has(String(node.attrs.dataId));
  if (isTable(doc.nodeAt(at))) return true;
  const $at = doc.resolve(at);
  for (let depth = $at.depth; depth > 0; depth -= 1)
    if ($at.node(depth).type.spec.tableRole === 'table') return isTable($at.node(depth));
  return false;
}

// The tables of a document by id.
function tablesById(doc: Node): Map<string, Node> {
  const tables = new Map<string, Node>();
  doc.descendants((node) => {
    if (node.isTextblock) return false;
    if (node.type.spec.tableRole === 'table') tables.set(String(node.attrs.dataId), node);
    return true;
  });
  return tables;
}

/** The ids of the tables inside a range of a document. */
export function tablesWithin(doc: Node, [from, to]: Range): string[] {
  const ids: string[] = [];
  doc.nodesBetween(from, to, (node) => {
    if (node.isTextblock) return false;
    if (node.type.spec.tableRole === 'table') ids.push(String(node.attrs.dataId));
    return true;
  });
  return ids;
}

/** A table an undo changed, at `pos`, with the rows the shared document reads it with. */
interface TableRead {
  readonly pos: number;
  readonly table: Node;
  readonly rows: readonly Node[];
}

// The tables an undo changed that the shared document reads otherwise, and those whose read loses
// what another writer inserted.
interface TableReads {
  readonly reads: TableRead[];
  readonly lost: Set<string>;
}

// The tables an undo changed whose rows the shared document reads otherwise, by their columns
// (`readTableRows`); `lost` names those whose read would drop a cell holding what another writer
// inserted, such as a cell of a column the undo takes out that they typed in.
export function tableReads(change: TableChange, before: Node): TableReads {
  const [reads, lost, held] = [[] as TableRead[], new Set<string>(), tablesById(before)];
  change.tr.doc.descendants((table, pos) => {
    if (table.isTextblock) return false;
    const id = String(table.attrs.dataId);
    const columns = columnsOf(table);
    if (table.type.spec.tableRole !== 'table' || held.get(id) === table || !columns) return true;
    const rows = readTableRows(columns, table.children);
    if (rows.every((row, index) => row === table.child(index))) return false;
    table.forEach((row, offset) => {
      row.forEach((cell, at) => {
        const from = pos + 1 + offset + 1 + at;
        const inside = ([start, end]: Range) => start >= from && end <= from + cell.nodeSize;
        const column = columnOfCell(cell);
        if (!(column && column in columns) && change.inserted.some(inside)) lost.add(id);
      });
    });
    reads.push({ pos, table, rows });
    return false;
  });
  return { reads, lost };
}

// Writes each table as the shared document reads it, last first so the positions hold.
export function writeReads<C extends TableChange>(change: C, reads: readonly TableRead[]): C {
  const { tr } = change;
  const done = tr.steps.length;
  for (const { pos, table, rows } of [...reads].reverse())
    tr.replaceWith(pos + 1, pos + table.nodeSize - 1, Fragment.from(rows));
  return { ...change, mirrors: [...change.mirrors, ...tr.steps.slice(done).map(() => null)] };
}

// A change of a table's columns taken back by the columns it changed alone, so columns another
// writer has added or taken out since stay as they left them; null when none of them differs now.
function columnsBack(step: LoggedStep, mapped: Step | 'gone' | null, doc: Node) {
  if (!step.columns || !(mapped instanceof AttrStep)) return mapped;
  const table = doc.nodeAt(mapped.pos);
  const now = table && columnsOf(table);
  const next = withColumnChanges(now, step.columns);
  if (!table || Object.keys(columnChanges(now, next)).length === 0) return null;
  return new AttrStep(mapped.pos, COLUMNS_ATTR, next);
}

// A mapped inverse step, or 'kept' for one that changes a table kept whole.
function inverseKept(
  mapped: Step | 'gone' | null,
  { doc, wholeTables }: { doc: Node; wholeTables: ReadonlySet<string> },
): Step | 'gone' | 'kept' | null {
  return mapped !== null && mapped !== 'gone' && changesTable(doc, mapped, wholeTables)
    ? 'kept'
    : mapped;
}

/**
 * The step that takes back a logged step on a table's columns or inside a table, as it now applies:
 * by the columns it changed alone, or 'kept' for a step inside a table kept whole.
 */
export const tableInverse = (
  step: LoggedStep,
  mapped: Step | 'gone' | null,
  place: { doc: Node; wholeTables: ReadonlySet<string> },
): Step | 'gone' | 'kept' | null => inverseKept(columnsBack(step, mapped, place.doc), place);
