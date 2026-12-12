// Tables that come and go whole in a version comparison. A table only one version holds, none of
// whose blocks the other holds, is one change, not one per cell: an insertion over the whole table
// in the newer version, or a deletion whose text holds a line per row, its cells separated.

import type { ResolvedPos } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';

/** The table a block is in: the outermost table, with its caption, by its element id. */
export interface VersionTable {
  readonly id: string;
  /** The table with its caption, in its version. */
  readonly from: number;
  readonly to: number;
  /** Where the row the block is in starts, or null for its caption. */
  readonly row: number | null;
}

const HOLDERS = new Set(['table_figure', 'table']);

/** The outermost table a position is in, or null outside every table or in one without an id. */
export function tableOf($pos: ResolvedPos): VersionTable | null {
  for (let depth = 1; depth <= $pos.depth; depth += 1) {
    const node = $pos.node(depth);
    if (!HOLDERS.has(node.type.name)) continue;
    let id: unknown = node.attrs.dataId;
    node.forEach((child) => {
      if (child.type.name === 'table') id ??= child.attrs.dataId;
    });
    if (!isString(id)) return null;
    let row: number | null = null;
    for (let inner = depth + 1; inner <= $pos.depth && row === null; inner += 1) {
      if ($pos.node(inner).type.name === 'table_row') row = $pos.before(inner);
    }
    return { id, from: $pos.before(depth), to: $pos.after(depth), row };
  }
  return null;
}

/** A block as a whole table's change reads it. */
interface TableBlock {
  readonly key: string;
  readonly text: string;
  readonly table: VersionTable | null;
}

/** Between a table's cells, in a whole table's text. */
const CELL_SEPARATOR = ' | ';

/** A whole table's text from its blocks: a line per row, its cells separated, its caption first. */
function tableText(blocks: readonly TableBlock[]): string {
  const lines = new Map<number | null, string[]>();
  for (const { text, table } of blocks) {
    const row = table?.row ?? null;
    const cells = lines.get(row);
    if (cells) cells.push(text);
    else lines.set(row, [text]);
  }
  return [...lines.values()]
    .flatMap((cells) => {
      const line = cells.join(CELL_SEPARATOR);
      return line.replaceAll(CELL_SEPARATOR, '').trim() ? [line] : [];
    })
    .join('\n');
}

// The texts of the tables of `blocks` that `other` holds no table of, nor any block of.
function onlyIn(blocks: readonly TableBlock[], other: readonly TableBlock[]): Map<string, string> {
  const otherTables = new Set(other.map((block) => block.table?.id));
  const otherKeys = new Set(other.map((block) => block.key));
  const whole = new Map<string, TableBlock[]>();
  const broken = new Set<string>();
  for (const block of blocks) {
    const { key, table } = block;
    if (!table || otherTables.has(table.id)) continue;
    if (otherKeys.has(key)) broken.add(table.id);
    const group = whole.get(table.id);
    if (group) group.push(block);
    else whole.set(table.id, [block]);
  }
  for (const id of broken) whole.delete(id);
  return new Map(Array.from(whole, ([id, group]) => [id, tableText(group)]));
}

/** The tables only the newer version holds whole, and those only the older one held whole. */
export function wholeTables(older: readonly TableBlock[], newer: readonly TableBlock[]) {
  return { inserted: onlyIn(newer, older), deleted: onlyIn(older, newer) };
}
