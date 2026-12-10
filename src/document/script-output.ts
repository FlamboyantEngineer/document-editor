// Builders for what a script produces: stored blocks a host's script runner returns, so a script
// writes headings, paragraphs, lists, tables, figures, code and equations, and their combinations,
// without knowing the stored format's names.

import type { StoredMark, StoredNode } from '../model/index.js';
import { storedCaption } from '../model/schema/caption-content.js';
import { MAX_SPAN } from '../model/schema/table-nodes.js';
import { isString } from '../utils/value-guards.js';

// A stored node's or mark's attributes, as the schema reads them.
type NodeAttrs = NonNullable<StoredNode['attrs']>;

/** A run of text a script writes, with its marks. */
export interface ScriptTextRun {
  text: string;
  bold?: boolean | undefined;
  italic?: boolean | undefined;
  strike?: boolean | undefined;
  /** Set as code. */
  code?: boolean | undefined;
  /** The address the run links to. */
  href?: string | undefined;
  /** Whether the link opens elsewhere, as a new tab, with no access back to the document. */
  newTab?: boolean | undefined;
}

/** An inline equation a script writes in its text, as LaTeX. */
export interface ScriptMathRun {
  math: string;
}

/**
 * A part of a script's text: plain text, a run with marks, an inline equation, or an inline node
 * the host builds in the stored format, such as a reference to one of its records or a signature.
 */
export type ScriptInline = string | ScriptTextRun | ScriptMathRun | StoredNode;

/** Text a script writes: one part, or parts one after another. */
export type ScriptText = ScriptInline | readonly ScriptInline[];

// The stored marks of a run, in the order the stored format writes them.
function runMarks(run: ScriptTextRun): StoredMark[] {
  const marks: StoredMark[] = [];
  if (run.bold) marks.push({ type: 'bold' });
  if (run.italic) marks.push({ type: 'italic' });
  if (run.strike) marks.push({ type: 'strike' });
  if (run.code) marks.push({ type: 'code' });
  if (run.href) {
    const attrs: NodeAttrs = { href: run.href };
    if (run.newTab) attrs.target = '_blank';
    marks.push({ type: 'link', attrs });
  }
  return marks;
}

const isList = (text: ScriptText): text is readonly ScriptInline[] => Array.isArray(text);

// The stored node of one part, or none for an empty one.
function inlineNode(part: ScriptInline): StoredNode | null {
  if (isString(part)) return part ? { type: 'text', text: part } : null;
  if ('math' in part) {
    const node: StoredNode = { type: 'math' };
    if (part.math) node.attrs = { source: part.math };
    return node;
  }
  if ('type' in part) return part;
  if (!part.text) return null;
  const marks = runMarks(part);
  const built: StoredNode = { type: 'text', text: part.text };
  if (marks.length) built.marks = marks;
  return built;
}

/** The stored inline content of a script's text; empty runs are left out. */
export function buildScriptText(text: ScriptText): StoredNode[] {
  return (isList(text) ? text : [text]).flatMap((part) => inlineNode(part) ?? []);
}

/** A paragraph holding the text. */
export function buildScriptParagraph(text: ScriptText): StoredNode {
  const content = buildScriptText(text);
  const node: StoredNode = { type: 'paragraph' };
  if (content.length) node.content = content;
  return node;
}

/**
 * A heading of the level given, 1 to 6, holding the text; one not `numbered` takes no number and
 * moves no counter (DOCE-SCHEMA-3.10).
 */
export function buildScriptHeading(
  text: ScriptText,
  {
    level = 1,
    numbered = true,
  }: { level?: number | undefined; numbered?: boolean | undefined } = {},
): StoredNode {
  const content = buildScriptText(text);
  const clamped = Math.min(6, Math.max(1, Math.round(level) || 1));
  const attrs: NodeAttrs = {};
  if (clamped !== 1) attrs.level = clamped;
  if (!numbered) attrs.numbered = numbered;
  const node = nodeWith('heading', attrs);
  if (content.length) node.content = content;
  return node;
}

/** A list with an item for each text, numbered when `ordered`. */
export function buildScriptList(
  items: readonly ScriptText[],
  { ordered = false }: { ordered?: boolean | undefined } = {},
): StoredNode {
  return {
    type: ordered ? 'orderedList' : 'bulletList',
    content: items.map((item) => ({ type: 'listItem', content: [buildScriptParagraph(item)] })),
  };
}

/**
 * A captioned object's caption: its text, which the template's label and number lead; none when
 * the script gives none, and a hidden caption when it gives `false`.
 */
export type ScriptCaption = string | false | undefined;

// A captioned object's stored caption for a script's caption, its first child: empty when the
// script gives no text.
const storedCaptionFor = (caption: ScriptCaption): StoredNode =>
  storedCaption(isString(caption) ? caption : '');

// A hidden caption's attribute; the caption text is the object's first child.
function hideCaption(attrs: NodeAttrs, caption: ScriptCaption | undefined): void {
  if (caption === false) attrs.captionEnabled = false;
}

// A node of the type, with its attributes when it has any.
function nodeWith(type: string, attrs: NodeAttrs): StoredNode {
  const node: StoredNode = { type };
  if (Object.keys(attrs).length) node.attrs = attrs;
  return node;
}

/** How a table's lines are drawn: every line, the lines between rows only, or none. */
export type ScriptTableRules = 'all' | 'horizontal' | 'none';

/** How a cell's text is aligned across it. */
export type ScriptCellAlign = 'left' | 'center' | 'right';

/** A table cell of one or more paragraphs, such as a line and the line under it, as it spans. */
export interface ScriptCell {
  readonly paragraphs: readonly ScriptText[];
  /** The columns it spans, 1 by default. */
  readonly colspan?: number | undefined;
  readonly align?: ScriptCellAlign | undefined;
}

/** A table cell a script writes: its text, in one paragraph, or a `ScriptCell`. */
export type ScriptTableCell = ScriptText | ScriptCell;

/** How a script's table is set out. */
export interface ScriptTableOptions {
  /** The first row is a header row. */
  readonly header?: boolean | undefined;
  /** The first cell of each row is a header cell, naming the row. */
  readonly stub?: boolean | undefined;
  /** Each column's alignment, by column; a cell's own wins. */
  readonly align?: readonly (ScriptCellAlign | undefined)[] | undefined;
  /** Each column's width in pixels, by column, kept as the columns' proportions. */
  readonly widths?: readonly (number | undefined)[] | undefined;
  /** The lines drawn; the template's own when left out. */
  readonly rules?: ScriptTableRules | undefined;
  /** Fitted to the content width (`fit`, the default) or at its columns' widths (`natural`). */
  readonly fit?: 'fit' | 'natural' | undefined;
  readonly caption?: ScriptCaption;
}

// The stored border class of a table's rules.
const RULES: Readonly<Record<ScriptTableRules, string>> = {
  all: 'table-border-1px',
  horizontal: 'table-border-horizontal',
  none: 'table-border-none',
};

const isCell = (cell: ScriptTableCell): cell is ScriptCell =>
  typeof cell === 'object' && 'paragraphs' in cell;

// The stored attributes of the cell starting at a column, and the columns it spans.
function cellAttrs(
  { colspan, align }: { colspan: number; align: ScriptCellAlign | undefined },
  { column, widths }: { column: number; widths: ScriptTableOptions['widths'] },
): NodeAttrs {
  const spanned = widths?.slice(column, column + colspan) ?? [];
  const known = spanned.length === colspan && spanned.every((width) => (width ?? 0) > 0);
  const attrs: NodeAttrs = {};
  if (colspan > 1) attrs.colspan = colspan;
  if (align && align !== 'left') attrs.align = align;
  if (known) attrs.colwidth = spanned.map((width) => Math.round(width ?? 0));
  return attrs;
}

// A row's cells, each a header cell in a header row or as the row's stub.
function tableRow(
  cells: readonly ScriptTableCell[],
  { header, options }: { header: boolean; options: ScriptTableOptions },
): StoredNode {
  let column = 0;
  const content = cells.map((cell, index): StoredNode => {
    const {
      paragraphs,
      colspan: span = 1,
      align: own,
    } = isCell(cell) ? cell : { paragraphs: [cell] };
    const colspan = Math.min(MAX_SPAN, Math.max(1, Math.round(span) || 1));
    const align = own ?? options.align?.[column];
    const attrs = cellAttrs({ colspan, align }, { column, widths: options.widths });
    column += colspan;
    const node = nodeWith(
      header || (options.stub && index === 0) ? 'tableHeader' : 'tableCell',
      attrs,
    );
    node.content = paragraphs.map(buildScriptParagraph);
    return node;
  });
  return { type: 'tableRow', content };
}

/**
 * A table with a row for each list of cells (`ScriptTableCell`), set out as the options say
 * (`ScriptTableOptions`): fitted to the content width by default, its columns keeping their
 * proportions, with its caption (`ScriptCaption`).
 */
export function buildScriptTable(
  rows: readonly (readonly ScriptTableCell[])[],
  options: ScriptTableOptions = {},
): StoredNode {
  const { header = false, rules, fit = 'fit', caption } = options;
  const attrs: NodeAttrs = {};
  if (fit === 'fit') attrs.layout = 'fit-page-width';
  if (rules) attrs.border = RULES[rules];
  hideCaption(attrs, caption);
  const table = nodeWith('table', attrs);
  table.content = [
    storedCaptionFor(caption),
    ...rows.map((cells, index) => tableRow(cells, { header: header && index === 0, options })),
  ];
  return table;
}

/** A display equation, as LaTeX. */
export function buildScriptEquation(latex: string): StoredNode {
  const node: StoredNode = { type: 'mathBlock' };
  if (latex) node.attrs = { source: latex };
  return node;
}

/** A figure a script shows: an image by its address, at its size, and its caption. */
export interface ScriptFigure {
  readonly src: string;
  readonly alt?: string | undefined;
  readonly caption?: ScriptCaption;
  /** Its width and height in pixels, which every figure has (DOCE-SCHEMA-3.14). */
  readonly width: number;
  readonly height: number;
}

/** A figure showing an image at its size, with its caption (`ScriptCaption`). */
export function buildScriptFigure({ src, alt, caption, width, height }: ScriptFigure): StoredNode {
  const attrs: NodeAttrs = { src };
  if (alt) attrs.alt = alt;
  hideCaption(attrs, caption);
  attrs.width = width;
  attrs.height = height;
  return { type: 'figure', attrs, content: [storedCaptionFor(caption)] };
}

/** A code block holding the code, in its language, with its caption (`ScriptCaption`). */
export function buildScriptCode(
  code: string,
  { language, caption }: { language?: string | undefined; caption?: ScriptCaption } = {},
): StoredNode {
  const attrs: NodeAttrs = {};
  if (language) attrs.language = language;
  hideCaption(attrs, caption);
  const text = code ? [{ type: 'text', text: code }] : [];
  const block = nodeWith('codeBlock', attrs);
  block.content = [storedCaptionFor(caption), ...text];
  return block;
}
