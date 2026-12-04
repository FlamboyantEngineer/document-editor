// A word processing document's table read into a stored table: its grid's column widths, cells
// spanning columns (`gridSpan`) and rows (`vMerge`), header rows (`tblHeader`), each cell's
// vertical alignment and shading, and the blocks in each cell.

import type { StoredMark, StoredNode } from '../../model/format/document-format.js';
import { storedCaption } from '../../model/schema/caption-content.js';
import { MAX_SPAN } from '../../model/schema/table-nodes.js';
import { childElement, childElements, childValue, type XmlElement } from '../xml-read.js';
import type { OutputBudget } from './docx-checks.js';
import { isOn } from './docx-styles.js';

/** Twentieths of a point per CSS pixel. */
const TWIPS_PER_PIXEL = 15;

const VERTICAL: ReadonlySet<string> = new Set(['top', 'bottom']);

interface Cell {
  readonly type: string;
  readonly attrs: Record<string, unknown>;
  readonly content: StoredNode[];
}

// The grid columns a cell spans: a whole number from 1 to the columns the grid has left, or to the
// most a cell may span when the table states no grid.
function spanOf(value: string | null, columnsLeft: number): number {
  const span = Math.trunc(Number(value ?? 1));
  const most = columnsLeft > 0 ? Math.min(columnsLeft, MAX_SPAN) : MAX_SPAN;
  return Number.isFinite(span) ? Math.min(most, Math.max(1, span)) : 1;
}

// The cell a `w:tc` starts, or null when it continues a cell above (`vMerge` without restart).
function cellOf(
  tc: XmlElement,
  { header, widths }: { header: boolean; widths: (number | null)[] },
  column: number,
) {
  const tcPr = childElement(tc, 'w:tcPr');
  const span = spanOf(childValue(tcPr, 'w:gridSpan'), widths.length - column);
  const merge = childElement(tcPr, 'w:vMerge');
  const continues = !!merge && merge.attrs['w:val'] !== 'restart';
  const colwidth = widths.slice(column, column + span);
  const align = childValue(tcPr, 'w:vAlign');
  const vertical = align !== null && VERTICAL.has(align) ? align : null;
  const fill = childValue(tcPr, 'w:shd', 'w:fill');
  const attrs = {
    ...(span > 1 ? { colspan: span } : {}),
    ...(colwidth.length === span && colwidth.every((width) => width) ? { colwidth } : {}),
    ...(vertical ? { verticalAlign: vertical } : {}),
    ...(fill && /^[0-9a-f]{6}$/i.test(fill) ? { background: `#${fill.toLowerCase()}` } : {}),
  } satisfies Record<string, unknown>;
  return { span, continues, attrs, type: header ? 'tableHeader' : 'tableCell' };
}

// The elements of a name among a table's or row's children, through the content controls and
// custom markup that wrap them, as Word writes for repeating sections and form fields.
function wrapped(parent: XmlElement | null, name: string): XmlElement[] {
  return childElements(parent).flatMap((child) => {
    if (child.name === name) return [child];
    if (child.name === 'w:sdt') return wrapped(childElement(child, 'w:sdtContent'), name);
    return child.name === 'w:customXml' ? wrapped(child, name) : [];
  });
}

function shrinkRowspan(cell: Cell): void {
  const rowspan = Number(cell.attrs.rowspan) - 1;
  if (rowspan > 1) cell.attrs.rowspan = rowspan;
  else delete cell.attrs.rowspan;
}

/** How a table's rows and cells are read. */
interface TableReading {
  /** Whether a row is read, and the suggestion mark its cells' content takes, if any. */
  readonly readRow: (tr: XmlElement) => { read: boolean; mark: StoredMark | null };
  /** A cell's blocks, in a header row or not, with its row's suggestion mark. */
  readonly readCell: (
    tc: XmlElement,
    row: { header: boolean; mark: StoredMark | null },
  ) => StoredNode[];
  readonly budget: OutputBudget;
}

interface Grid {
  readonly widths: (number | null)[];
  /** The cell each grid column's last row started, which a cell merged down extends. */
  readonly above: Map<number, Cell>;
}

// The cells a row starts, extending the cells above that its merged cells continue; a row whose
// cells all continue those above gives none, and they span one row less.
function readRowCells(tr: XmlElement, grid: Grid, reading: TableReading): Cell[] {
  const row = reading.readRow(tr);
  if (!row.read) return [];
  const header = isOn(childElement(childElement(tr, 'w:trPr'), 'w:tblHeader'));
  const cells: Cell[] = [];
  const extended: Cell[] = [];
  let column = Number(childValue(childElement(tr, 'w:trPr'), 'w:gridBefore') ?? 0);
  for (const tc of wrapped(tr, 'w:tc')) {
    const read = cellOf(tc, { header, widths: grid.widths }, column);
    const started = grid.above.get(column);
    if (read.continues && started && (Number(started.attrs.rowspan) || 1) < MAX_SPAN) {
      started.attrs.rowspan = (Number(started.attrs.rowspan) || 1) + 1;
      extended.push(started);
    } else {
      // A cell's widths are counted before its content is read, so a cell spanning many columns
      // in each of many rows is refused before they are all made.
      reading.budget.charge({ type: read.type, attrs: read.attrs });
      const content = reading.readCell(tc, { header, mark: row.mark });
      const cell = {
        type: read.type,
        attrs: read.attrs,
        content: content.length ? content : [{ type: 'paragraph' }],
      };
      cells.push(cell);
      grid.above.set(column, cell);
    }
    column += read.span;
  }
  if (!cells.length) for (const cell of extended) shrinkRowspan(cell);
  return cells;
}

/**
 * A `w:tbl` as a stored table (DOCE-IMPORT-2.4), reading each cell's blocks with `readCell` and
 * counting each cell against `budget`; null for a table with no cell. Rows and cells in content
 * controls or custom markup are read as the table's own, and a row `readRow` refuses is left out.
 * A cell merged down takes the rows it covers as its `rowspan`; a row left with no cell of its
 * own is left out.
 */
export function readTable(tbl: XmlElement, reading: TableReading): StoredNode | null {
  const widths = childElements(childElement(tbl, 'w:tblGrid'), 'w:gridCol').map((column) => {
    const twips = Number(column.attrs['w:w']);
    return twips > 0 ? Math.round(twips / TWIPS_PER_PIXEL) : null;
  });
  const grid: Grid = { widths, above: new Map() };
  const rows: StoredNode[] = [];
  for (const tr of wrapped(tbl, 'w:tr')) {
    const cells = readRowCells(tr, grid, reading);
    if (cells.length) rows.push({ type: 'tableRow', content: cells });
  }
  if (!rows.length) return null;
  return {
    type: 'table',
    content: [
      storedCaption(''),
      ...rows.map((row) => ({
        ...row,
        content: (row.content ?? []).map((cell) =>
          Object.keys(cell.attrs ?? {}).length
            ? cell
            : { type: cell.type, content: cell.content ?? [] },
        ),
      })),
    ],
  };
}
