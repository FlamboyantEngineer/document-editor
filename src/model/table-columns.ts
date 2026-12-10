// A table's columns by id (DOCE-TABLES-1.8). A table's `columns` gives each of its columns an id
// and a key that orders it, and each cell names the column it starts in (`column`). A shared
// document reads every row by the table's columns, so a column added or deleted while another
// writer adds a row leaves no row a cell short or a cell long, and nothing writes to even it.

import type { Fragment, Node } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { ReplaceAroundStep, ReplaceStep, type Step } from 'prosemirror-transform';
import { isFields, isString, requireDefined } from '../utils/value-guards.js';
import { createElementId, derivedId } from './element-id.js';

/** A table's columns: each column's id, with the key that orders it. */
export type TableColumns = Readonly<Record<string, string>>;

/** The table attribute that holds its columns. */
export const COLUMNS_ATTR = 'columns';

/** The cell attribute that names the column a cell starts in. */
export const COLUMN_ATTR = 'column';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

const digitOf = (key: string, index: number) => DIGITS.indexOf(key.charAt(index));

// A key between `a` and `b` (or after `a` when `b` is null), `a` before `b`, neither ending in the
// first digit: the shortest that fits, so keys made one after another stay short.
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let same = 0;
    while ((a.charAt(same) || DIGITS.charAt(0)) === b.charAt(same)) same += 1;
    if (same > 0) return b.slice(0, same) + midpoint(a.slice(same), b.slice(same));
  }
  const low = a ? digitOf(a, 0) : 0;
  const high = b !== null ? digitOf(b, 0) : DIGITS.length;
  if (high - low > 1) return DIGITS.charAt(Math.round((low + high) / 2));
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS.charAt(low) + midpoint(a.slice(1), null);
}

/** An order key after `a` and before `b`, either of them null for an end. */
const keyBetween = (a: string | null, b: string | null): string => midpoint(a ?? '', b);

/** A `columns` attribute's value as a table's columns, or null when it names none. */
const isTableColumns = <V>(value: V): value is V & TableColumns =>
  isFields(value) && Object.values(value).every((key) => isString(key));

export const asColumns = <V>(value: V): TableColumns | null =>
  isTableColumns(value) ? value : null;

/** Columns whose keys differ between two records, each with its key in `from`, null for none. */
export type ColumnChanges = Readonly<Record<string, string | null>>;

/** The columns whose keys differ from `from` to `to`, each with its key in `from`. */
export function columnChanges(from: TableColumns | null, to: TableColumns | null): ColumnChanges {
  const ids = new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})]);
  return Object.fromEntries(
    [...ids].flatMap((id) => (from?.[id] === to?.[id] ? [] : [[id, from?.[id] ?? null]])),
  );
}

/** Columns with changes made: each column takes its key, or goes for null; null when none is left. */
export function withColumnChanges(
  columns: TableColumns | null,
  changes: ColumnChanges,
): TableColumns | null {
  const entries = Object.entries({ ...columns, ...changes }).filter(
    (entry): entry is [string, string] => entry[1] !== null,
  );
  return entries.length > 0 ? orderedColumns(Object.fromEntries(entries)) : null;
}

/** A table's columns, or null when it names none. */
export const columnsOf = (table: Node): TableColumns | null => asColumns(table.attrs[COLUMNS_ATTR]);

/** The column a cell names, or null. */
export function columnOfCell(cell: Node): string | null {
  const value: unknown = cell.attrs[COLUMN_ATTR];
  return isString(value) && value !== '' ? value : null;
}
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The ids of a table's columns in order: by key, then by id, the same for every reader. */
export function columnOrder(columns: TableColumns): string[] {
  return Object.entries(columns)
    .sort(([idA, keyA], [idB, keyB]) => compare(keyA, keyB) || compare(idA, idB))
    .map(([id]) => id);
}

/**
 * A table's columns written in their order (`columnOrder`), so two writers who hold the same
 * columns hold the same record, key for key, however each came by it.
 */
export const orderedColumns = (columns: TableColumns): TableColumns =>
  Object.fromEntries(
    columnOrder(columns).map((id) => [id, requireDefined(columns[id], 'columns[id]')]),
  );

/** The id of the empty cell a row reads with where it holds no cell of a column. */
export const readCellId = (row: string, column: string): string =>
  derivedId(`${row}:${COLUMN_ATTR}:${column}`);

/** One cell of a table: where it is in the table's content and the grid column it starts in. */
interface PlacedCell {
  readonly pos: number;
  readonly node: Node;
  readonly left: number;
}

function gridOf(table: Node) {
  const { width, map } = TableMap.get(table);
  const byPos = new Map<number, Node>();
  table.forEach((row, at) => row.forEach((cell, offset) => byPos.set(at + 1 + offset, cell)));
  const cells: PlacedCell[] = [];
  // The first slot for an offset in the row-major map is the cell's top left. Removing that
  // offset from the lookup skips later slots covered by its colspan or rowspan, and any gap.
  for (const [index, pos] of map.entries()) {
    const node = byPos.get(pos);
    if (!node) continue;
    cells.push({ pos, node, left: index % width });
    byPos.delete(pos);
  }
  return { width, cells };
}

// The id of each grid column: the one most of the cells starting in it name, of the table's
// columns and not taken by a column before it; else a new one.
function idsOfGrid(
  { width, cells }: ReturnType<typeof gridOf>,
  held: TableColumns,
  newId: () => string,
): string[] {
  const named = Array.from({ length: width }, () => new Map<string, number>());
  for (const { node, left } of cells) {
    const id = columnOfCell(node);
    const counts = named[left];
    if (id !== null && Object.hasOwn(held, id) && counts) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const taken = new Set<string>();
  return named.map((counts) => {
    const best = [...counts].filter(([id]) => !taken.has(id)).sort(([, a], [, b]) => b - a)[0]?.[0];
    let id = best;
    while (id === undefined || taken.has(id) || (best === undefined && Object.hasOwn(held, id)))
      id = newId();
    taken.add(id);
    return id;
  });
}

// If every existing key increases, all of them belong to the longest run.
function orderedKeyIndexes(keys: readonly (string | null)[]): Set<number> | null {
  const indexes = new Set<number>();
  let previous: string | null = null;
  for (const [index, key] of keys.entries()) {
    if (key === null) continue;
    if (previous !== null && previous >= key) return null;
    indexes.add(index);
    previous = key;
  }
  return indexes;
}

// The longest run of indexes, in order, whose keys increase.
function increasingKeys(keys: readonly (string | null)[]): Set<number> {
  const ordered = orderedKeyIndexes(keys);
  if (ordered) return ordered;
  const runs: number[][] = [];
  keys.forEach((key, index) => {
    if (key === null) return;
    let best: number[] = [];
    for (const run of runs) {
      const end = run.at(-1);
      if (end === undefined) throw new RangeError('A run of columns is never empty.');
      const last = requireDefined(keys[end], 'keys[end]');
      if (last < key && run.length > best.length) best = run;
    }
    runs.push([...best, index]);
  });
  return new Set(runs.reduce<number[]>((a, b) => (b.length > a.length ? b : a), []));
}

// The keys of the grid's columns: a column's own where the kept keys increase, else a new key
// between its neighbours'.
function keysOf(ids: readonly string[], held: TableColumns): string[] {
  const own = ids.map((id) =>
    Object.hasOwn(held, id) ? requireDefined(held[id], 'held[id]') : null,
  );
  const kept = increasingKeys(own);
  const keys: string[] = [];
  ids.forEach((_, index) => {
    if (kept.has(index)) {
      keys.push(requireDefined(own[index], 'own[index]'));
      return;
    }
    let next: string | null = null;
    for (let after = index + 1; after < ids.length && next === null; after += 1)
      if (kept.has(after)) next = requireDefined(own[after], 'own[after]');
    keys.push(keyBetween(keys.at(-1) ?? null, next));
  });
  return keys;
}

// The ids of a table that names no columns, made from its id and the cells of its first row, so
// writers who name them at once, each after a change of their own, name the columns they share
// alike.
function derivedIds(table: Node): string[] {
  const map = TableMap.get(table);
  const id = String(table.attrs.dataId ?? '');
  return Array.from({ length: map.width }, (_, column) => {
    const pos = requireDefined(map.map[column], 'map.map[column]');
    const cell: unknown = table.nodeAt(pos)?.attrs.dataId;
    const offset = column - map.findCell(pos).left;
    const by = isString(cell) && cell ? `${cell}:${String(offset)}` : String(column);
    return derivedId(`${id}:${COLUMNS_ATTR}:${by}`);
  });
}

/** How a table names its columns: its `columns`, and the column of each cell by its position. */
export interface NamedColumns {
  readonly columns: TableColumns | null;
  readonly cells: readonly { readonly pos: number; readonly column: string }[];
}

/**
 * The columns a table names when its columns and cells do not name each of its grid columns once
 * in order, and the cells whose column changes, by their position in the table's content; null
 * when they do. A table that names none takes ids made from its element id, the same for every
 * writer; a column a change adds takes a new one.
 */
export function namedColumns(
  table: Node,
  newId: () => string = createElementId,
): NamedColumns | null {
  const held = columnsOf(table);
  const grid = gridOf(table);
  const ids = held ? idsOfGrid(grid, held, newId) : derivedIds(table);
  const keys = keysOf(ids, held ?? {});
  // A table without columns names none, as the room reads it.
  if (ids.length === 0) return held === null ? null : { columns: null, cells: [] };
  const columns = orderedColumns(
    Object.fromEntries(
      ids.map((each, index) => [each, requireDefined(keys[index], 'keys[index]')]),
    ),
  );
  const cells = grid.cells
    .filter(({ node, left }) => columnOfCell(node) !== ids[left])
    .map(({ pos, left }) => ({ pos, column: requireDefined(ids[left], 'ids[left]') }));
  const same =
    held !== null &&
    Object.keys(held).length === ids.length &&
    ids.every((each, index) => held[each] === keys[index]);
  return same && cells.length === 0 ? null : { columns, cells };
}

const holdsTableParts = (content: Fragment): boolean => {
  let holds = false;
  content.descendants((node) => {
    holds ||= node.type.spec.tableRole !== undefined;
    return !holds && !node.isTextblock;
  });
  return holds;
};

/**
 * Whether a step adds, deletes or changes a table's rows or cells, which a step that adds no
 * element, such as a deleted column's, can; `before` is the document it applies to.
 */
export function changesTableParts(step: Step, before: Node): boolean {
  if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return false;
  const { from, to } = step;
  return holdsTableParts(step.slice.content) || holdsTableParts(before.slice(from, to).content);
}
