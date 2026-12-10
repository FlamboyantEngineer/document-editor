// Tables: the table with its border, alignment and caption, its rows, and cells with their own
// alignment, height and colours, on top of the table nodes of `prosemirror-tables`.

import type { RichTextExtension } from '@flamboyantengineer/ui-components/rich-text-editor/kit';
import type { AttributeSpec, Node as ProseMirrorNode, NodeSpec } from 'prosemirror-model';
import { tableNodes } from 'prosemirror-tables';
import { type Fields, isNumber } from '../../utils/value-guards.js';
import type { Writable } from '../../utils/writable.js';
import { proportionColumns } from '../layout/column-widths.js';
import { type DomAttributes, TABLE_BORDER_CLASSES } from './dom-attributes.js';
import { DOCUMENT_NODE_ORDER } from './node-order.js';
import {
  firstRowColumnWidths,
  type ObjectLayout,
  objectLayoutCss,
  objectLayoutOf,
  parseObjectLayout,
  tableColumnTotalCss,
  tableObjectColumnWidths,
} from './object-layout.js';

type OutputSpec = ReturnType<NonNullable<NodeSpec['toDOM']>>;
type CellName = 'table_cell' | 'table_header';
type ColumnSizing = 'fixed' | 'mixed' | 'fit' | null;

// `(paragraph | block)+` admits exactly what `block+` does, but lists `paragraph` first, so a new
// row, column or split cell gets an empty paragraph rather than the first block type in order.
const baseNodes = tableNodes({
  tableGroup: 'block',
  cellContent: '(paragraph | block)+',
  cellAttributes: {},
});

/** A table's rows, header and footer rows included, as one body to parse. */
export function tableContentElement(dom: HTMLElement): HTMLElement {
  if (dom.tagName.toLowerCase() !== 'table') return dom;
  const body = dom.ownerDocument.createElement('tbody');
  // The table's head, bodies and foot in that order, as `tHead`, `tBodies` and `tFoot` give them.
  const parts = [...dom.children];
  const named = (name: string) => parts.filter((part) => part.localName === name);
  const sections = [named('thead')[0], ...named('tbody'), named('tfoot')[0]];
  for (const section of sections) {
    for (const row of section?.children ?? [])
      if (row.localName === 'tr') body.append(row.cloneNode(true));
  }
  if (!body.children.length) {
    for (const row of Array.from(dom.querySelectorAll(':scope > tr'))) {
      body.append(row.cloneNode(true));
    }
  }
  return body.children.length ? body : dom;
}

function readBorderClass(dom: HTMLElement): string {
  return [...TABLE_BORDER_CLASSES].find((name) => dom.classList.contains(name)) ?? '';
}

function readTableAttrs(dom: HTMLElement) {
  return {
    tableBorderClass: readBorderClass(dom),
    objectLayout: parseObjectLayout(dom.getAttribute('data-object-layout')),
    captionEnabled: dom.getAttribute('data-caption-enabled') !== 'false',
  };
}

/**
 * The column group that sizes a table's columns: an aligned table's columns always, an unaligned
 * table's columns that have a width. Every table has one, as column resizing expects.
 */
function columnGroup(widths: readonly number[], sizing: ColumnSizing) {
  const total = widths.reduce((sum, width) => sum + (width || 0), 0);
  const fixed = sizing === 'mixed' ? widths.filter((width) => width > 0).length : 0;
  const proportions = sizing === 'fixed' || sizing === 'fit' ? proportionColumns(widths, 100) : [];
  const columns = widths.map((width, index) => {
    if (!width) return ['col'];
    if (sizing === 'mixed') {
      // Limit fixed columns proportionally, leaving an equal share for each unset column.
      const share = (width * fixed) / (total * widths.length);
      const cap = `calc(var(--doc-table-column-room) * ${String(share)})`;
      return [
        'col',
        {
          style: `width:var(--doc-table-column-width, ${String(width)}px);--doc-table-column-cap:min(${String(width)}px, ${cap})`,
        },
      ];
    }
    const proportion = `${String(proportions[index])}%`;
    if (sizing === 'fit') return ['col', { style: `width:${proportion}` }];
    return [
      'col',
      {
        style: `width:var(--doc-table-column-width, ${String(width)}px);--doc-table-column-proportion:${proportion}`,
      },
    ];
  });
  return ['colgroup', ...columns];
}

function columnSizing(layout: ObjectLayout | null, widths: readonly number[]): ColumnSizing {
  if (layout === 'fit-page-width') return 'fit';
  if (widths.length && widths.every((width) => width > 0)) return 'fixed';
  return widths.some((width) => width > 0) ? 'mixed' : null;
}

function renderTable(node: ProseMirrorNode): OutputSpec {
  const attrs: DomAttributes = {};
  const layout = objectLayoutOf(node);
  const widths = layout ? tableObjectColumnWidths(node) : firstRowColumnWidths(node);
  const sizing = columnSizing(layout, widths);
  if (layout) attrs['data-object-layout'] = layout;
  if (sizing === 'fit' || sizing === 'fixed') {
    const alignment = layout ? `${objectLayoutCss(layout)};` : '';
    const width = sizing === 'fit' ? '100%' : tableColumnTotalCss(widths, node);
    attrs.style = `${alignment}width:${width};max-width:100%`;
  }
  if (sizing === 'fixed' || sizing === 'mixed') attrs['data-table-columns'] = sizing;
  if (node.attrs.captionEnabled === false) attrs['data-caption-enabled'] = 'false';
  const borderClass = String(node.attrs.tableBorderClass || '');
  if (TABLE_BORDER_CLASSES.has(borderClass)) attrs.class = borderClass;
  return ['table', attrs, columnGroup(widths, sizing), ['tbody', 0]];
}

// A table sits in its `table_figure`, after its caption, so it is in no group of its own.
const { group: _group, ...tableSpec } = baseNodes.table;

const table: NodeSpec = {
  ...tableSpec,
  attrs: {
    tableBorderClass: { default: '' },
    objectLayout: { default: null },
    captionEnabled: { default: true },
    projectedColumnWidths: { default: null },
    projectedHeaderRows: { default: null },
    // Its columns' ids and order (DOCE-TABLES-1.8), which a shared document reads its rows by.
    columns: { default: null },
  },
  parseDOM: [{ tag: 'table', contentElement: tableContentElement, getAttrs: readTableAttrs }],
  toDOM: (node) => renderTable(node),
};

/** A colour from a stored attribute, without the characters that would end a style. */
function safeColor<V>(value: V): string {
  return String(value).replaceAll(/[;"<>]/g, '');
}

// The alignments a cell takes. A cell's alignment is written into its style, so any other text,
// which could carry declarations of its own, reads and writes as the default.
const TEXT_ALIGNMENTS = ['left', 'center', 'right', 'justify'];
const VERTICAL_ALIGNMENTS = ['top', 'middle', 'bottom'];

const textAlignOf = <V>(value: V) => TEXT_ALIGNMENTS.find((each) => each === value) ?? 'left';
const verticalAlignOf = <V>(value: V) =>
  VERTICAL_ALIGNMENTS.find((each) => each === value) ?? 'middle';

/** The most rows or columns a cell spans: the most columns HTML lets a cell span. */
export const MAX_SPAN = 1000;

/**
 * A stored cell's span as a writer of stored content reads it: a whole number up to `MAX_SPAN`, or
 * 1. A writer takes a stored file as it is, without the reader's checks, so a span past the limit
 * must not make it build a row that long.
 */
export const storedSpan = <V>(value: V): number =>
  isNumber(value) && Number.isInteger(value) && value > 1 ? Math.min(MAX_SPAN, value) : 1;

// A span from markup: a whole number within the limits, or 1 when it is not a number.
function readSpan(dom: HTMLElement, name: 'colspan' | 'rowspan'): number {
  const span = Math.trunc(Number(dom.getAttribute(name)));
  return Number.isFinite(span) ? Math.min(MAX_SPAN, Math.max(1, span)) : 1;
}

// Refuses a span a table cannot hold. A table's column group and its cell map take an entry for
// each row and column a cell spans, so a stored or synced span without a limit would hang the
// editor of everyone who opens the document.
const checkSpan: Exclude<AttributeSpec['validate'], string | undefined> = (value) => {
  if (!isNumber(value) || !Number.isInteger(value) || value < 1 || value > MAX_SPAN) {
    throw new RangeError(`a cell spans 1 to ${String(MAX_SPAN)} rows or columns`);
  }
};

function readColumnWidths(dom: HTMLElement): number[] | null {
  const value = dom.getAttribute('data-colwidth');
  if (!value) return null;
  const parsed = value.split(',').map((part) => Number.parseInt(part, 10));
  return parsed.some((width) => Number.isNaN(width)) ? null : parsed;
}

function readRowHeight(dom: HTMLElement): number | null {
  const value = dom.getAttribute('data-row-height') || dom.style.height;
  if (!value) return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function readCellAttrs(dom: HTMLElement) {
  return {
    colspan: readSpan(dom, 'colspan'),
    rowspan: readSpan(dom, 'rowspan'),
    colwidth: readColumnWidths(dom),
    textAlign: textAlignOf(dom.getAttribute('data-text-align') || dom.style.textAlign),
    verticalAlign: verticalAlignOf(
      dom.getAttribute('data-vertical-align') || dom.style.verticalAlign,
    ),
    rowHeight: readRowHeight(dom),
    textColor: dom.getAttribute('data-text-color') || dom.style.color || null,
    backgroundColor: dom.getAttribute('data-background-color') || dom.style.backgroundColor || null,
  };
}

function cellStyle(node: ProseMirrorNode, hasHeight: boolean): string {
  const { textAlign, verticalAlign, rowHeight, textColor, backgroundColor } = node.attrs;
  const parts = [
    `text-align: ${textAlignOf(textAlign)}`,
    `vertical-align: ${verticalAlignOf(verticalAlign)}`,
  ];
  if (hasHeight) parts.push(`height: ${String(rowHeight)}px`, `min-height: ${String(rowHeight)}px`);
  if (textColor) parts.push(`color: ${safeColor(textColor)}`);
  if (backgroundColor) parts.push(`background-color: ${safeColor(backgroundColor)}`);
  return parts.join('; ');
}

function renderCell(node: ProseMirrorNode, tag: 'td' | 'th'): OutputSpec {
  const { colspan, rowspan, colwidth, rowHeight, textColor, backgroundColor } = node.attrs;
  const hasHeight = Number.isFinite(rowHeight) && Number(rowHeight) > 0;
  const attrs: Writable<Fields> = {
    colspan,
    rowspan,
    'data-text-align': textAlignOf(node.attrs.textAlign),
    'data-vertical-align': verticalAlignOf(node.attrs.verticalAlign),
    style: cellStyle(node, hasHeight),
  };
  if (Array.isArray(colwidth)) attrs['data-colwidth'] = colwidth.join(',');
  if (hasHeight) attrs['data-row-height'] = String(rowHeight);
  if (textColor) attrs['data-text-color'] = textColor;
  if (backgroundColor) attrs['data-background-color'] = backgroundColor;
  return [tag, attrs, 0];
}

function tableCell(name: CellName): NodeSpec {
  const tag = name === 'table_header' ? 'th' : 'td';
  return {
    ...baseNodes[name],
    attrs: {
      ...baseNodes[name].attrs,
      colspan: { default: 1, validate: checkSpan },
      rowspan: { default: 1, validate: checkSpan },
      textAlign: { default: 'left' },
      verticalAlign: { default: 'middle' },
      rowHeight: { default: null },
      textColor: { default: null },
      backgroundColor: { default: null },
      // The id of the table column the cell starts in (DOCE-TABLES-1.8).
      column: { default: null },
    },
    parseDOM: [{ tag, getAttrs: readCellAttrs }],
    toDOM: (node) => renderCell(node, tag),
  };
}

/** Tables, their rows, cells and header cells. */
export const tableNodesExtension: RichTextExtension = {
  name: 'table-nodes',
  nodes: [
    { name: 'table', spec: table, order: DOCUMENT_NODE_ORDER.table },
    { name: 'table_row', spec: baseNodes.table_row, order: DOCUMENT_NODE_ORDER.table_row },
    { name: 'table_cell', spec: tableCell('table_cell'), order: DOCUMENT_NODE_ORDER.table_cell },
    {
      name: 'table_header',
      spec: tableCell('table_header'),
      order: DOCUMENT_NODE_ORDER.table_header,
    },
  ],
};
