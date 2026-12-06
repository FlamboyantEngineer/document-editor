// How a figure or table sits across the content width: left, centered, right or fitted to the
// page width, and the column widths an aligned table renders at.

import type { Attrs, Node as ProseMirrorNode } from 'prosemirror-model';
import { isMissing, isString } from '../../utils/value-guards.js';
import {
  TABLE_BORDER_1PX_CLASS,
  TABLE_BORDER_HORIZONTAL_CLASS,
  TABLE_BORDER_NONE_CLASS,
} from './dom-attributes.js';

export type ObjectLayout = 'left' | 'center' | 'right' | 'fit-page-width';
export const OBJECT_LAYOUT_OPTIONS: readonly { value: ObjectLayout; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
  { value: 'right', label: 'Right' },
  { value: 'fit-page-width', label: 'Fit to page width' },
];

/** A stored or written object layout, or null for none or anything else. */
export function parseObjectLayout(value: string | null | undefined): ObjectLayout | null {
  return OBJECT_LAYOUT_OPTIONS.find((option) => option.value === value)?.value ?? null;
}

/** A figure's or table's object layout (its `objectLayout`), or null for none. */
export function objectLayoutOf(node: { readonly attrs: Attrs }): ObjectLayout | null {
  const value: unknown = node.attrs.objectLayout;
  return isString(value) ? parseObjectLayout(value) : null;
}

/** An aligned object's side margins, as CSS. */
interface ObjectLayoutStyle {
  marginLeft?: string;
  marginRight?: string;
}

export function objectLayoutStyle(layout: ObjectLayout | null): ObjectLayoutStyle {
  if (!layout) return {};
  return {
    marginLeft: layout === 'center' || layout === 'right' ? 'auto' : '0',
    marginRight: layout === 'center' || layout === 'left' ? 'auto' : '0',
  };
}

export function objectLayoutCss(value: string | null): string {
  const style = objectLayoutStyle(parseObjectLayout(value));
  return isMissing(style.marginLeft)
    ? ''
    : `margin-left:${style.marginLeft};margin-right:${style.marginRight}`;
}

function storedColumnWidth<V>(value: V): number {
  const width = Number(value);
  return Number.isFinite(width) && width > 0 ? width : 0;
}

/** The table's first-row widths, or the source table's widths when this is a continuation. */
export function firstRowColumnWidths(node: ProseMirrorNode): number[] {
  const projected: unknown = node.attrs.projectedColumnWidths;
  if (Array.isArray(projected)) return projected.map(storedColumnWidth);
  const widths: number[] = [];
  node.firstChild?.forEach((cell) => {
    const stored: unknown = cell.attrs.colwidth;
    const cellWidths: readonly unknown[] = Array.isArray(stored) ? stored : [];
    for (let index = 0; index < (Number(cell.attrs.colspan) || 1); index += 1) {
      widths.push(storedColumnWidth(cellWidths[index]));
    }
  });
  return widths;
}

/** The width of an unset column in an aligned table. */
export const ALIGNED_TABLE_COLUMN_WIDTH = 100;

export function tableObjectColumnWidths(node: ProseMirrorNode): number[] {
  return firstRowColumnWidths(node).map((width) => width || ALIGNED_TABLE_COLUMN_WIDTH);
}

/** Collapsed borders add one outer border to the sum of fixed column widths. */
export function tableColumnTotalCss(widths: number[], node: ProseMirrorNode): string {
  const border =
    node.attrs.tableBorderClass === TABLE_BORDER_NONE_CLASS ||
    node.attrs.tableBorderClass === TABLE_BORDER_HORIZONTAL_CLASS
      ? '0px'
      : node.attrs.tableBorderClass === TABLE_BORDER_1PX_CLASS
        ? '1px'
        : 'var(--doc-table-border-width, 1px)';
  return `calc(${widths.reduce((sum, width) => sum + width, 0)}px + ${border})`;
}

/** A table's width and side margins, as CSS. */
interface TableLayoutStyle extends ObjectLayoutStyle {
  width?: string;
}

export function tableObjectLayoutStyle(node: ProseMirrorNode): TableLayoutStyle {
  const layout = objectLayoutOf(node);
  if (!layout) return {};
  // The aligned wrapper includes the outer border so the page's content clip retains it.
  return {
    ...objectLayoutStyle(layout),
    width:
      layout === 'fit-page-width'
        ? '100%'
        : tableColumnTotalCss(tableObjectColumnWidths(node), node),
  };
}

/**
 * The caption line spans exactly its table, so the template's caption alignment is relative to
 * the table. An unaligned table renders at its column total once every column
 * has a width (prosemirror-tables), and at the content width otherwise.
 */
export function tableCaptionLineStyle(node: ProseMirrorNode): {
  width?: string;
  marginLeft?: string;
  marginRight?: string;
} {
  if (objectLayoutOf(node)) return tableObjectLayoutStyle(node);
  const widths = firstRowColumnWidths(node);
  return widths.length && widths.every((width) => width > 0)
    ? { width: tableColumnTotalCss(widths, node) }
    : {};
}
