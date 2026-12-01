// A text block drawn on its computed lines without a view (DOCE-PAGINATION-13.3): its content cut
// at its line marks' edges, each cut wrapped in the hooks of the marks that cover it, inside its
// own marks, as the pages' view draws the same marks as inline decorations.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { LabelPart, LineMark } from '../layout-engine/line-marks.js';
import { variablePieces } from '../layout-engine/variable-pieces.js';
import {
  isPrintElement,
  markedContent,
  type MarkedTrees,
  type NodeDrawing,
  nodeTree,
  printElement,
  type PrintTree,
} from './print-tree.js';

// The hooks of covering marks, merged as a view merges decorations on one node.
function hooksOf(marks: readonly LineMark[]) {
  if (!marks.length) return null;
  const styles = marks.flatMap((mark) => (mark.style ? [mark.style] : []));
  // Written as a view writes an element's style, each declaration ended.
  const style = styles.map((declaration) => `${declaration};`).join(' ');
  return { class: marks.map((mark) => mark.class).join(' '), style };
}

function inHooks(trees: PrintTree[], hooks: { class: string; style: string }): PrintTree[] {
  const attrs: Record<string, string> = { class: hooks.class };
  if (hooks.style) attrs.style = hooks.style;
  return [printElement('span', attrs, trees)];
}

// Adds hooks to a drawn inline node's own element, or wraps it in a span when it has none.
function withHooks(trees: PrintTree[], hooks: { class: string; style: string }): PrintTree[] {
  const [first] = trees;
  if (trees.length === 1 && first && isPrintElement(first)) {
    const own = first.attrs.get('class');
    first.attrs.set('class', own ? `${own} ${hooks.class}` : hooks.class);
    if (hooks.style) {
      const style = first.attrs.get('style');
      first.attrs.set(
        'style',
        style ? `${style.replace(/;?\s*$/u, ';')} ${hooks.style}` : hooks.style,
      );
    }
    return trees;
  }
  return inHooks(trees, hooks);
}

// A piece wrapped in a span of each inner mark covering it, as the view nests them.
function inInnerMarks(trees: PrintTree[], marks: readonly LineMark[]) {
  return marks.reduceRight<PrintTree[]>((inner, mark) => {
    if (!mark.inner) return inner;
    return inHooks(inner, { class: mark.class, style: mark.style ? `${mark.style};` : '' });
  }, trees);
}

// Line marks are already in drawing order, by starting offset. Scan them once across the block,
// retaining only marks that can still reach the next content offset.
function scanMarks(marks: readonly LineMark[]) {
  let index = 0;
  let active: LineMark[] = [];
  return (from: number) => {
    active = active.filter((mark) => mark.to > from);
    let next = marks[index];
    while (next && next.from <= from) {
      if (next.to > from) active.push(next);
      index += 1;
      next = marks[index];
    }
    return { active, next: next?.from ?? Infinity };
  };
}

// A text node cut at the marks' edges inside it, each piece in the hooks covering it.
function textPieces(text: string, at: number, scan: ReturnType<typeof scanMarks>): PrintTree[] {
  const pieces: PrintTree[] = [];
  const end = at + text.length;
  for (let from = at; from < end;) {
    const { active, next } = scan(from);
    let to = Math.min(end, next);
    for (const mark of active) to = Math.min(to, mark.to);
    const inner = inInnerMarks([{ text: text.slice(from - at, to - at) }], active);
    const hooks = hooksOf(active.filter((mark) => !mark.inner));
    pieces.push(...(hooks ? inHooks(inner, hooks) : inner));
    from = to;
  }
  return pieces;
}

// Accumulate marks in drawing order without copying earlier marks at the same position.
function addMark(groups: Map<number, LineMark[]>, position: number, mark: LineMark): void {
  const group = groups.get(position);
  if (group) group.push(mark);
  else groups.set(position, [mark]);
}

// An empty element of a mark's hooks.
const emptyMarkTree = (mark: LineMark) =>
  printElement('span', { class: mark.class, ...(mark.style ? { style: mark.style } : {}) });

// The marks drawn as empty elements, as a view draws their widgets: between two children or
// inside a text, as a line's end after an inline node and the spaces after it, or at the end, as
// a part's last line's.
const EMPTY_ELEMENTS: ReadonlySet<string> = new Set([
  'de-forced-lines__end',
  'de-forced-lines__indent',
  'de-forced-lines__part-end',
]);

/**
 * A text block's content drawn on its lines: its inline content in its marks, cut where the line
 * marks start and end, with each mark's hooks on the content it covers.
 */
export function linesContent(
  block: ProseMirrorNode,
  marks: readonly LineMark[],
  place: { readonly pos: number; readonly drawing: NodeDrawing },
): PrintTree[] {
  const items: MarkedTrees[] = [];
  const scan = scanMarks(marks);
  // The empty elements: a line's end after an inline node, between two children or after the
  // spaces that follow the node, and the indent of an empty line after a hard break.
  const empty = new Map<number, LineMark[]>();
  for (const mark of marks)
    if (mark.from === mark.to && EMPTY_ELEMENTS.has(mark.class)) addMark(empty, mark.from, mark);
  let before: MarkedTrees['marks'] = [];
  const addEmpty = (offset: number) => {
    const trees = (empty.get(offset) ?? []).map(emptyMarkTree);
    if (trees.length) items.push({ marks: before, trees });
  };
  block.forEach((child, offset) => {
    // A negative-side widget at a child boundary inherits the preceding content's marks.
    addEmpty(offset);
    before = child.marks;
    if (child.isText) {
      const text = child.text ?? '';
      const end = offset + text.length;
      const piece = (from: number, to: number) =>
        items.push({
          marks: child.marks,
          trees: textPieces(text.slice(from - offset, to - offset), from, scan),
        });
      // A text is cut where an empty element is drawn inside it, which takes the text's marks.
      let from = offset;
      const inside = [...empty.keys()].filter((key) => key > offset && key < end);
      for (const at of inside.sort((a, b) => a - b)) {
        piece(from, at);
        addEmpty(at);
        from = at;
      }
      piece(from, end);
      return;
    }
    const at = place.pos + 1 + offset;
    const drawn = nodeTree(child, place.drawing, { at, unmarked: true });
    // A box on the node, such as a page variable's, is drawn on its own element with the other
    // marks on its range, as the view draws them.
    const hooks = hooksOf(scan(offset).active.filter((mark) => mark.to >= offset + child.nodeSize));
    items.push({ marks: child.marks, trees: hooks ? withHooks(drawn, hooks) : drawn });
  });
  addEmpty(block.content.size);
  return markedContent(items);
}

/** What a caption draws on its lines that is not its content (DOCE-PAGINATION-11.2). */
interface ShownText {
  /** Its label's parts, where a line breaks inside the label or right after it. */
  readonly label?: readonly LabelPart[] | null | undefined;
  /** The text a later part's caption shows, with the marks that draw it on its lines. */
  readonly text?: { readonly text: string; readonly marks: readonly LineMark[] } | undefined;
  /** Whether the label is drawn and not read, as a heading's number is: its name is its text. */
  readonly unread?: boolean | undefined;
}

// A label's part as its text, each cluster of a reserved width in its box (DOCE-PAGINATION-12.4).
function partTrees({ text, reserved = [] }: LabelPart): PrintTree[] {
  const trees: PrintTree[] = [];
  let at = 0;
  for (const box of reserved) {
    if (box.from > at) trees.push({ text: text.slice(at, box.from) });
    const style = `--de-reserved-width: ${box.width.toFixed(3)}px;`;
    const cluster = { text: text.slice(box.from, box.to) };
    trees.push(printElement('span', { class: 'de-forced-lines__reserved', style }, [cluster]));
    at = box.to;
  }
  if (at < text.length || !trees.length) trees.push({ text: text.slice(at) });
  return trees;
}

/**
 * A caption's label on the lines its parts start (`de-forced-lines__label`), each part after the
 * first at its line's indent and each line it ends broken, and the text a later part's caption
 * shows on its lines (`de-forced-lines__text`): what the pages draw for a caption, before its
 * content, in place of the label and text the stylesheet draws, and for a heading whose number
 * holds a cluster of a reserved width, its number (DOCE-PAGINATION-12.4).
 */
export function shownTrees({ label, text, unread = false }: ShownText): PrintTree[] {
  const trees: PrintTree[] = [];
  if (label) {
    const parts = label.flatMap((part, index): PrintTree[] => {
      const text = partTrees(part);
      const own: PrintTree[] =
        index > 0 && part.style
          ? [
              printElement(
                'span',
                { class: 'de-forced-lines__start', style: `${part.style};` },
                text,
              ),
            ]
          : text;
      return part.breaks ? [...own, printElement('br')] : own;
    });
    const attrs: Record<string, string> = unread ? { 'aria-hidden': 'true' } : {};
    trees.push(printElement('span', { class: 'de-forced-lines__label', ...attrs }, parts));
  }
  if (text) {
    const pieces = textPieces(text.text, 0, scanMarks(text.marks));
    trees.push(printElement('span', { class: 'de-forced-lines__text' }, pieces));
  }
  return trees;
}

/** Where the forced lines break inside each variable's value: their marks, by position inside it. */
export function valueBreaks(
  blocks: readonly { readonly pos: number; readonly marks: readonly LineMark[] }[],
): ReadonlyMap<number, readonly LineMark[]> {
  const found = new Map<number, LineMark[]>();
  for (const block of blocks)
    for (const mark of block.marks) {
      if (mark.side === undefined) continue;
      const at = block.pos + 1 + mark.from;
      addMark(found, at, mark);
    }
  return found;
}

/** A reserved value row, with its line feed outside the fixed-width inline box. */
export function reservedValueTree(text: string, width: number): PrintTree {
  const feed = text.endsWith('\n');
  const box = printElement(
    'span',
    { class: 'de-forced-lines__reserved', style: `--de-reserved-width: ${width.toFixed(3)}px;` },
    [{ text: feed ? text.slice(0, -1) : text }],
  );
  return printElement('span', {}, feed ? [box, { text: '\n' }] : [box]);
}

/**
 * A value's word as its element, with the breaks of the lines that start inside it each at its
 * character (`LineMark.split`), so a word wider than its line breaks where the engine breaks it.
 */
export function valueWordTree(text: string, marks: readonly LineMark[] = []): PrintTree {
  const children: PrintTree[] = [];
  let from = 0;
  for (const mark of [...marks].sort((a, b) => (a.split ?? 0) - (b.split ?? 0))) {
    const at = Math.min(text.length, Math.max(from, mark.split ?? 0));
    if (at > from) children.push({ text: text.slice(from, at) });
    children.push(emptyMarkTree(mark));
    from = at;
  }
  if (from < text.length || !children.length) children.push({ text: text.slice(from) });
  return printElement('span', {}, children);
}

/**
 * A variable's value as the pages draw it inside the variable (DOCE-PAGINATION-9.5): word by word,
 * each word an element of its own, with each break or indent the forced lines draw among them
 * (`valueBreaks`) before the word whose side it precedes, and a justified line's gap after the
 * last word before the text following the value.
 */
export function valueTrees(value: string, breaks: readonly LineMark[] = []): PrintTree[] {
  const pieces = variablePieces(value);
  const last = pieces.at(-1)?.side ?? -1;
  const before = new Map<number, LineMark[]>();
  const boxes = new Map<number, NonNullable<LineMark['valueBox']>>();
  const splits = new Map<number, LineMark[]>();
  const after: PrintTree[] = [];
  for (const mark of breaks) {
    const { side, valueBox } = mark;
    if (side === undefined) continue;
    if (mark.split !== undefined) {
      addMark(splits, side, mark);
      continue;
    }
    if (valueBox) {
      boxes.set(side, valueBox);
      continue;
    }
    if (side > last) {
      after.push(emptyMarkTree(mark));
      continue;
    }
    addMark(before, side, mark);
  }
  const trees: PrintTree[] = [];
  for (let index = 0; index < pieces.length; index += 1) {
    const piece = pieces[index];
    if (!piece) break;
    const { text, side } = piece;
    for (const mark of before.get(side - 1) ?? []) trees.push(emptyMarkTree(mark));
    const box = boxes.get(side);
    if (!box) {
      trees.push(valueWordTree(text, splits.get(side)));
      continue;
    }
    const end = Math.min(pieces.length, Math.max(index + 1, Math.floor(box.through / 2) + 1));
    const row = pieces
      .slice(index, end)
      .map((word) => word.text)
      .join('');
    trees.push(reservedValueTree(row, box.width));
    index = end - 1;
  }
  return trees.concat(after);
}
