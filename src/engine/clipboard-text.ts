// The clipboard's plain text. Copied text carries the numbers the reader sees, which the stylesheet
// draws and the document's text does not hold: heading numbers, list numbers and bullets, and the
// rows of a list of contents with their leaders collapsed to a tab. Each block is one line, and
// pasted text reads each line as a block, so an empty line stays an empty paragraph.

import { Fragment, type Node as ProseMirrorNode, type ResolvedPos, Slice } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { CellSelection, TableMap } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { catalogDocument, findRegionAt, getRegionKind, type TemplateFile } from '../model/index.js';
import { isBoolean } from '../utils/value-guards.js';
import { isReviewMark } from './clipboard-copies.js';
import { contentsRowsAt } from './contents.js';
import { shownText } from './search-text.js';
import { typingMarks } from './typing-marks.js';

const headingKinds = { headings: { nodes: ['heading'] } };

const bullet = '•';

// A list of contents' rows as text: a tab and the page stand for the leader and the page number.
function contentsText(state: EditorState, pos: number): string[] {
  const rows = contentsRowsAt(state, pos);
  return rows.entries.map((entry) => {
    const text = entry.number ? `${entry.number} ${entry.text}` : entry.text;
    return rows.showPage ? `${text}\t${String(entry.page)}` : text;
  });
}

// Where the template numbers headings, each heading's number by its position.
function headingNumbers(state: EditorState, template: (() => TemplateFile) | undefined) {
  const numbers = new Map<number, string>();
  if (!template) return numbers;
  for (const entry of catalogDocument(state.doc, template(), headingKinds).headings ?? []) {
    if (entry.number) numbers.set(entry.pos, entry.number);
  }
  return numbers;
}

// The marker a list draws before a list item's first block, indented by a tab for each list the
// list sits in; empty for any other block.
function listMarker($block: ResolvedPos): string {
  const depth = $block.depth;
  if (depth < 2 || $block.parent.type.name !== 'list_item' || $block.index() !== 0) return '';
  const list = $block.node(depth - 1);
  const index = $block.index(depth - 1);
  let nesting = 0;
  for (let level = depth - 2; level > 0; level -= 1) {
    if ($block.node(level).type.name === 'list_item') nesting += 1;
  }
  const { checked } = $block.parent.attrs;
  const box = isBoolean(checked) ? (checked ? '\u2612' : '\u2610') : null;
  const marker =
    list.type.name === 'ordered_list'
      ? `${String(Number(list.attrs.order ?? 1) + index)}.`
      : (box ?? bullet);
  return `${'\t'.repeat(nesting)}${marker} `;
}

// Plain text needs the same visible mention label as the editor, even when only an id was stored.
function copiedLeaf(node: ProseMirrorNode): string {
  if (node.type.name === 'hard_break') return '\n';
  if (node.type.name === 'mention') return shownText(node, {});
  return node.type.spec.leafText?.(node) ?? '';
}

/** What copying text needs from the editor. */
interface CopiedTextOptions {
  /** The resolved template, which numbers headings. */
  readonly template?: (() => TemplateFile) | undefined;
}

/**
 * The plain text of the selection (DOCE-EDITING-5.4): within one block, its text; else one line for
 * each block, each heading and list item that starts in it led by its number or bullet, and a list
 * of contents as its rows, each `number text<tab>page`.
 */
export function copiedText(state: EditorState, options: CopiedTextOptions = {}): string {
  if (state.selection instanceof CellSelection) return cellsText(state.selection);
  const { $from, $to, ranges: selected } = state.selection;
  // Text copied from within one block, such as a word, is only that text.
  if (selected.length === 1 && $from.sameParent($to) && $from.parent.isTextblock) {
    return $from.parent.textBetween($from.parentOffset, $to.parentOffset, '', copiedLeaf);
  }
  const headings = headingNumbers(state, options.template);
  const ranges = [...selected].sort((one, other) => one.$from.pos - other.$from.pos);
  return ranges.flatMap((range) => copiedLines(state, range, headings)).join('\n');
}

/**
 * The plain text of selected cells, as a spreadsheet reads it: a line for each row, a tab between
 * its cells, and a cell's blocks joined by spaces. A merged cell's text stands in its first place,
 * the others it covers left empty, so every line has as many cells as the selection is wide.
 */
function cellsText(selection: CellSelection): string {
  const table = selection.$anchorCell.node(-1);
  const start = selection.$anchorCell.start(-1);
  const map = TableMap.get(table);
  const rect = map.rectBetween(selection.$anchorCell.pos - start, selection.$headCell.pos - start);
  // Each selection range starts just inside a cell. Use it once, at the first grid position
  // the cell covers, instead of searching the whole table again for each position.
  const remaining = new Map<number, string>();
  for (const { $from } of selection.ranges) {
    const cell = $from.parent;
    const text = cell.textBetween(0, cell.content.size, ' ', copiedLeaf);
    remaining.set($from.pos - start - 1, text.replaceAll(/[\t\n]/g, ' '));
  }
  const lines: string[] = [];
  for (let row = rect.top; row < rect.bottom; row += 1) {
    const cells: string[] = [];
    for (let column = rect.left; column < rect.right; column += 1) {
      const offset = map.map[row * map.width + column] ?? 0;
      cells.push(remaining.get(offset) ?? '');
      remaining.delete(offset);
    }
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

function copiedLines(
  state: EditorState,
  { $from, $to }: { $from: ResolvedPos; $to: ResolvedPos },
  headings: ReadonlyMap<number, string>,
): string[] {
  const from = $from.pos;
  const to = $to.pos;
  const bodyOnly =
    $from.index(0) !== $to.index(0) &&
    findRegionAt($from)?.kind === 'content' &&
    findRegionAt($to)?.kind === 'content';
  const lines: string[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    const kind = bodyOnly && getRegionKind(node);
    if (kind && kind !== 'content') return false;
    if (node.type.name === 'toc_block') {
      lines.push(...contentsText(state, pos));
      return false;
    }
    if (!node.isTextblock) return true;
    const start = Math.max(from, pos + 1) - pos - 1;
    const end = Math.min(to, pos + node.nodeSize - 1) - pos - 1;
    const text = node.textBetween(start, end, '', copiedLeaf);
    const number = headings.get(pos);
    const prefix =
      start > 0 ? '' : `${listMarker(state.doc.resolve(pos))}${number ? `${number} ` : ''}`;
    lines.push(prefix + text);
    return false;
  });
  return lines;
}

// A projected view and its canonical view share an editor element and the same paste pipeline.
const unformattedPastes = new WeakSet<HTMLElement>();

/**
 * Pastes text into the view as a plain paste the writer asked for (DOCE-EDITING-5.6): the lines
 * become paragraphs where they may, as any pasted text does, without the formatting marks at the
 * paste position.
 */
export function pasteUnformattedText(view: EditorView, text: string): void {
  const { dom } = view;
  const pending = unformattedPastes.has(dom);
  unformattedPastes.add(dom);
  try {
    view.pasteText(text);
  } finally {
    if (pending) unformattedPastes.add(dom);
    else unformattedPastes.delete(dom);
  }
}

/**
 * Pasted plain text as paragraphs, one for each line, empty lines kept (DOCE-EDITING-5.3), with
 * the formatting marks at the paste position, unless the writer asked for an unformatted paste:
 * the text is new, so it joins no comment and no suggestion there, and is not left out as text a
 * suggestion deletes.
 */
export function parsePastedText(text: string, $context: ResolvedPos, view: EditorView): Slice {
  const { schema } = $context.doc.type;
  // A drop can land away from the caret where the writer toggled formatting.
  const { selection, storedMarks } = view.state;
  const held = selection.empty && selection.$from.pos === $context.pos ? storedMarks : null;
  const marks = unformattedPastes.delete(view.dom)
    ? []
    : (held ?? typingMarks($context) ?? $context.marks()).filter((mark) => !isReviewMark(mark));
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return new Slice(Fragment.from(schema.text(text, marks)), 0, 0);
  const blocks = text
    .split(/\r\n?|\n/)
    .map((line) => paragraph.create(null, line ? schema.text(line, marks) : null));
  return new Slice(Fragment.fromArray(blocks), 1, 1);
}
