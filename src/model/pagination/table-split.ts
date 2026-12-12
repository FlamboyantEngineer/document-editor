// Splits a table only between closed groups of rows. Continuations share the source, row offsets
// and span boundaries. A callback can still read the entire continuation through node/measurement,
// but the built-in page loop needs only its height and row range until it places a visible slice.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isNumber } from '../../utils/value-guards.js';
import { firstRowColumnWidths } from '../schema/object-layout.js';
import type { ContainerMeasurement } from './container-split.js';
import { continuedCaptionOf, repeatCaption } from './held-split.js';
import type { LayoutBlock, SplitBlock, SplitContext } from './page-layout.js';
import { splitPartOf } from './split-part.js';
import { leadingHeaderRows, projectedHeaderRows } from './table-headers.js';

// The original table is immutable. A new row or cell produces a new table and fresh boundaries.
const boundaries = new WeakMap<ProseMirrorNode, readonly boolean[]>();

function closedRows(table: ProseMirrorNode) {
  const known = boundaries.get(table);
  if (known) return known;
  let open = -1;
  const closed = table.children.map((row, index) => {
    row.forEach((cell) => {
      const span: unknown = cell.attrs.rowspan;
      open = Math.max(open, index + (isNumber(span) && span > 1 ? span : 1) - 1);
    });
    return open <= index;
  });
  boundaries.set(table, closed);
  return closed;
}

interface TableRange {
  readonly source: LayoutBlock;
  readonly table: ProseMirrorNode;
  readonly caption: ProseMirrorNode | null;
  readonly measured: ContainerMeasurement;
  /** First body row of this part, in the original table. */
  readonly start: number;
  /** Number of leading header rows in this part, whether copied or original. */
  readonly headers: number;
  readonly part: number;
  /** Amount subtracted from the original row offsets below the headers. */
  readonly shift: number;
  readonly overhead: number;
  readonly continued: boolean;
}

const ranges = new WeakMap<LayoutBlock, TableRange>();

/** The original block, for type checks that need no copy of every remaining row. */
export function tableSource(block: LayoutBlock) {
  return block.breakBefore ? (ranges.get(block)?.source ?? block) : block;
}

function rangeOf(source: LayoutBlock, held: boolean): TableRange | null {
  const known = ranges.get(source);
  if (known) return known;
  const { node, measurement } = source;
  const table = held ? node.lastChild : node;
  if (!table || (held && node.childCount !== 2) || measurement?.kind !== 'container') return null;
  if (table.childCount !== measurement.children.length) return null;
  const headers =
    projectedHeaderRows(table) ?? measurement.tableHeaderRows ?? leadingHeaderRows(table);
  return {
    source,
    table,
    caption: held ? node.firstChild : null,
    measured: measurement,
    headers,
    start: headers,
    part: splitPartOf(table) ?? 0,
    shift: 0,
    overhead: Math.max(0, source.height - (measurement.children.at(-1)?.bottom ?? 0)),
    continued: false,
  };
}

// A group too tall even on an empty page goes there alone. A header spanning into the body is
// never repeated, since that would put two cells in the same slot of a continuation.
function endOf(range: TableRange, fitting: number, empty: boolean) {
  const { table, measured, start, shift, overhead } = range;
  const closed = closedRows(table);
  const limit = fitting - overhead + shift;
  let end = start;
  for (let i = start; i < table.childCount; i += 1) {
    const bottom = measured.children[i]?.bottom ?? Number.POSITIVE_INFINITY;
    if (bottom > limit && (!empty || end > start)) break;
    if (closed[i]) end = i + 1;
  }
  return end;
}

function continuation(range: TableRange, start: number, repeat: boolean): TableRange {
  const { table, measured, caption } = range;
  const headers = repeat && closedRows(table)[range.headers - 1] ? range.headers : 0;
  const headerSpan = measured.children[headers - 1]?.bottom ?? 0;
  const shift = (measured.children[start]?.top ?? 0) - headerSpan;
  // Only the first continuation changes the caption height. A later caption has the same suffix.
  const growth = headers ? continuedCaptionOf(measured) : -(measured.caption ?? 0);
  const overhead = range.overhead + (caption && !range.continued ? growth : 0);
  return { ...range, headers, shift, overhead, start, part: range.part + 1, continued: true };
}

function drawNode(range: TableRange, end: number) {
  const { table, start, headers, part, caption, source, continued } = range;
  const rows = table.children;
  const content = [...rows.slice(0, headers), ...rows.slice(start, end)];
  const node = table.type.create(
    {
      ...table.attrs,
      splitPartIndex: part,
      projectedColumnWidths: part ? firstRowColumnWidths(table).map((width) => width || 0) : null,
      projectedHeaderRows: continued ? headers : projectedHeaderRows(table),
    },
    content,
    table.marks,
  );
  if (!caption) return node;
  const holder = source.node;
  const line = continued ? repeatCaption(caption, headers > 0) : caption;
  return holder.type.create({ ...holder.attrs, splitPartIndex: part }, [line, node], holder.marks);
}

function drawRows(range: TableRange, end: number): ContainerMeasurement {
  const { measured, start, headers, shift } = range;
  const rows = measured.children;
  if (!range.continued) return { ...measured, children: rows.slice(0, end) };
  const children = rows.slice(0, headers);
  for (let i = start; i < end; i += 1) {
    const row = rows[i];
    if (row) children.push({ ...row, top: row.top - shift, bottom: row.bottom - shift });
  }
  return { kind: 'container', children, tableHeaderRows: headers };
}

function fragment(range: TableRange, end: number, pending: boolean): LayoutBlock {
  const { source, measured, shift, overhead } = range;
  const height = Math.max(0, overhead + (measured.children[end - 1]?.bottom ?? 0) - shift);
  const before = range.continued ? { breakBefore: true } : {};
  let node: ProseMirrorNode | undefined;
  let measurement: ContainerMeasurement | undefined;
  const block: LayoutBlock = {
    ...source,
    ...before,
    get node() {
      return (node ??= drawNode(range, end));
    },
    height,
    get measurement() {
      return (measurement ??= drawRows(range, end));
    },
  };
  if (pending) ranges.set(block, range);
  return block;
}

function tableSplit(repeat: boolean, held: boolean) {
  return (block: LayoutBlock, fitting: number, context?: SplitContext): SplitBlock | null => {
    const range = rangeOf(block, held);
    if (!range || range.table.childCount - range.start <= 1) return null;
    const empty = context !== undefined && context.remainingHeight >= context.pageHeight;
    const end = endOf(range, fitting, empty);
    if (end === range.start || end === range.table.childCount) return null;
    const next = continuation(range, end, repeat);
    return {
      head: fragment(range, end, false),
      tail: [fragment(next, range.table.childCount, true)],
    };
  };
}

/** Split a table between closed body rows, optionally repeating the leading header rows. */
export const splitTableWith = (repeatHeader: boolean) => tableSplit(repeatHeader, false);

/** Split a table with its caption, repeated only where the header rows repeat. */
export const splitTableFigureWith = (repeatHeader: boolean) => tableSplit(repeatHeader, true);
