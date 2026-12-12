// The decoration sets of the forced lines (DOCE-PAGINATION-11.2): a forced block's line marks and
// its element attributes, and a container's set built from its children's kept sets, which the
// view compares by identity, so a keystroke rebuilds only the sets on the path to what it changed.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { Decoration, type DecorationAttrs, DecorationSet } from 'prosemirror-view';
import { shownTrees } from '../document/print-lines.js';
import { printNodes, type PrintTree } from '../document/print-tree.js';
import { insertedKey } from '../layout-engine/inserted-text.js';
import {
  drawnBlock,
  emptyLineIndent,
  firstLineIndent,
  labelParts,
  type LineMark,
  lineMarks,
  linesHeight,
} from '../layout-engine/line-marks.js';
import type { ParagraphNumber } from '../layout-engine/numbers.js';
import type { TextDirection } from '../model/index.js';
import type { Heads } from './drawn-heads.js';
import { type ContinuingParts, isCaption } from './forced-blocks.js';
import type { InsertedTexts } from './inserted-texts.js';
import { makeSet } from './page-sets.js';
import { partId } from './part-ids.js';
import type { DrawnLines, PagesTextEngine } from './text-engine-types.js';

/** What the sets are built with, and the sets kept from the last build. */
export interface Builder {
  readonly engine: PagesTextEngine;
  readonly version: number;
  /** Each heading's number, by position. */
  readonly headings: ReadonlyMap<number, string>;
  /** Each numbered paragraph's number, by position. */
  readonly paragraphs: ReadonlyMap<number, ParagraphNumber>;
  /** The labels the pages' captions show, and all of them as one key. */
  readonly labelOf?: ((caption: ProseMirrorNode) => string | undefined) | undefined;
  readonly labels?: string | undefined;
  /** The document's direction, every forced block's (DOCE-PAGINATION-9.12). */
  readonly direction: TextDirection;
  /** The parts of split blocks that a later part continues, by position, each with that part. */
  readonly continuing: ContinuingParts;
  readonly blocks: WeakMap<ProseMirrorNode, { key: string; set: DecorationSet }>;
  readonly inserted: InsertedTexts;
  /** The sets of the containers holding nested forced blocks, by the lines drawn in them. */
  readonly nested: WeakMap<ProseMirrorNode, NestedSet>;
}

interface NestedSet {
  readonly heads?: Heads;
  readonly scope: string | null;
  readonly key: string;
  readonly set: DecorationSet;
}

/** The measured list data a page's contents drawing depends on. */
export interface ContentsInput {
  readonly node: ProseMirrorNode;
  readonly key: string;
}

/** A page's kept set, with the inputs that can change while its node stays the same. */
export interface KeptPage {
  readonly heads: Heads;
  readonly scope: string | null;
  readonly lists: readonly ContentsInput[];
  readonly set: DecorationSet;
}

/** Reuses a page while its scope and the measured inputs of its lists match. */
export function findKeptPage(
  kept: KeptPage | undefined,
  scope: string | null,
  engine: PagesTextEngine,
): KeptPage | undefined {
  if (kept?.scope !== scope) return undefined;
  const matches = kept.lists.every(({ node, key }) => key === engine.contentsKeyOf(node));
  return matches ? kept : undefined;
}

/** The scope, heading or paragraph number, continuation and inserted words a top-level block was drawn with. */
export function topLevelBlockKey(
  builder: Builder,
  node: ProseMirrorNode,
  { pos, scope, prefix }: { pos: number; scope: string | null; prefix: string | undefined },
): string {
  // A part a later part continues is laid out with that part (DOCE-PAGINATION-3.7).
  const next = builder.continuing.get(pos);
  const continued = next ? `c${String(partId(next))}` : '';
  const numbered = builder.paragraphs.get(pos);
  const number = numbered ? `${numbered.continued ? '+' : ''}${numbered.label}` : '';
  return `${JSON.stringify(scope)}|${prefix ?? ''}|${number}|${continued}|${insertedKey(builder.inserted.byBlock.get(node))}`;
}

// A break, or an indent, drawn among the words inserted at a position, such as a comparison's
// deleted words (DOCE-PAGINATION-11.11): an empty element between two of them.
// A decoration's attributes, with the style when there is one.
function styled(attrs: DecorationAttrs, style: string | undefined): DecorationAttrs {
  if (style) attrs.style = style;
  return attrs;
}

function breakWidget(
  pos: number,
  mark: { side: number; class: string; style?: string | undefined },
) {
  const key = `${mark.class}|${String(mark.side)}|${mark.style ?? ''}`;
  return Decoration.widget(
    pos,
    (view) => {
      const element = view.dom.ownerDocument.createElement('span');
      element.className = mark.class;
      if (mark.style) element.setAttribute('style', mark.style);
      return element;
    },
    { side: mark.side, key },
  );
}

// What a caption draws before its content that the stylesheet would draw otherwise
// (`shownTrees`): its label on the lines its parts start, and a later part's shown text, each a
// widget at the content's start, the label first; and a heading's wrapped number or one that
// holds a reserved cluster, drawn and not read.
function shownWidgets(
  node: ProseMirrorNode,
  table: DrawnLines,
  { marks, key }: { marks: readonly LineMark[]; key: string },
): Decoration[] {
  const label = labelParts(table);
  const text = table.text === undefined ? undefined : { text: table.text, marks };
  const unread = node.type.name === 'heading';
  // Typing can change where a heading number breaks while the number itself stays the same.
  const shownKey = unread && label ? JSON.stringify(label) : key;
  return [
    ...(label ? [shownTrees({ label, unread })] : []),
    ...(text ? [shownTrees({ text })] : []),
  ].map((trees: PrintTree[], index, all) =>
    Decoration.widget(
      0,
      (view) =>
        printNodes(view.dom.ownerDocument, trees)[0] ??
        view.dom.ownerDocument.createElement('span'),
      {
        side: index - all.length,
        key: `shown|${String(index)}|${shownKey}`,
        ignoreSelection: true,
      },
    ),
  );
}

// Where each inline node other than text ends in a block's content, by where it starts: a range
// that is exactly one of them is drawn on its own element. Read once per block drawn.
function atomEnds(node: ProseMirrorNode): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  node.forEach((child, start) => {
    if (!child.isText) ends.set(start, start + child.nodeSize);
  });
  return ends;
}

// Where the inline node other than text that holds a content offset inside it starts, or null.
function holderOf(atoms: ReadonlyMap<number, number>, at: number): number | null {
  for (const [start, end] of atoms) if (start < at && at < end) return start;
  return null;
}

// A forced block's own decorations, relative to its content, kept by node and number.
export function blockSet(
  builder: Builder,
  node: ProseMirrorNode,
  drawn: { table: DrawnLines; key: string; prefixed: boolean },
) {
  const { table, key, prefixed } = drawn;
  const kept = builder.blocks.get(node);
  if (kept?.key === key) return kept.set;
  // An inner mark is an element of its own, and the view nests each later level around the one
  // before: the first other mark on an inner mark's range starts the element around it, which the
  // marks after it on that range join, as a static drawing nests them.
  // A later part's caption draws its lines over the text it shows (`LineTable.text`).
  const marks = lineMarks(drawnBlock(node, table), table, { prefixed });
  const shown = shownWidgets(node, table, { marks, key });
  const content = table.text === undefined ? marks : [];
  const atoms = atomEnds(node);
  // A break inside a node, as among a variable's words, is drawn in the node's own set.
  const inside: Decoration[][] = [];
  const own = content.flatMap(({ from, to, inner, side, valueBox, ...attrs }, index) => {
    // The page variables draw this row, and a break inside a value's word, from the block's table.
    if (valueBox || attrs.split !== undefined) return [];
    if (side !== undefined) {
      const holder = holderOf(atoms, from);
      if (holder === null) return [breakWidget(from, { side, ...attrs })];
      (inside[holder] ??= []).push(breakWidget(from - holder - 1, { side, ...attrs }));
      return [];
    }
    const before = content[index - 1];
    const around = !inner && before?.inner && before.from === from && before.to === to;
    // A mark on an inline node other than text, such as math, is drawn on the node's own element:
    // a view draws an inline decoration only on text. A box on one, such as a page variable's, is
    // drawn on it too, with the marks on its range: the stylesheet draws its value in the box.
    if (atoms.get(from) === to)
      return [Decoration.node(from, to, styled({ class: attrs.class }, attrs.style))];
    return [
      Decoration.inline(
        from,
        to,
        styled(
          inner || around ? { nodeName: 'span', class: attrs.class } : { class: attrs.class },
          attrs.style,
        ),
      ),
    ];
  });
  const decorations = [...shown, ...own];
  const children = inside.flatMap((widgets, start) => {
    const end = atoms.get(start);
    return widgets && end !== undefined ? [start, end, makeSet(widgets, [])] : [];
  });
  const set =
    decorations.length || children.length ? makeSet(decorations, children) : DecorationSet.empty;
  builder.blocks.set(node, { key, set });
  return set;
}

// The element attributes of a forced block: its line count, and a heading's number, with the first
// line's indent where generated content is drawn before the content (a number, a caption's label).
export function blockAttrs(
  table: DrawnLines,
  {
    prefix,
    prefixed = Boolean(prefix),
    dir,
    ownLines = true,
  }: {
    prefix?: string | undefined;
    prefixed?: boolean;
    dir: string;
    /**
     * Whether the element's content is its lines alone, as a paragraph's: a code block's view draws
     * a gutter beside them and linked code its caption, so neither is sized by them.
     */
    ownLines?: boolean;
  },
): DecorationAttrs {
  const attrs: DecorationAttrs = {
    class: 'de-forced-lines',
    'data-lines': String(table.lines.length),
    dir,
  };
  if (prefix) attrs['data-number'] = prefix;
  // An empty block draws its line's indent as its own, where the caret is drawn.
  const indent = prefixed ? firstLineIndent(table) : emptyLineIndent(table);
  // The lines' planned height, which the block is drawn at at every zoom (DOCE-PAGINATION-10.10).
  const height = ownLines ? linesHeight(table) : null;
  const style = [indent, height].filter(Boolean).join('; ');
  if (style) attrs.style = style;
  return attrs;
}

// What a nested block's decorations are drawn from: a cell's lines can move while its node stays
// the same, as when another cell's content widens a column.
function linesKey(table: DrawnLines): string {
  const lines = table.lines.map(
    (line) =>
      `${String(line.from)}-${String(line.to)}:${String(line.width)}@${String(line.left)}${line.end}:${String(line.side ?? '')}+${String(line.wordOffset ?? '')}`,
  );
  const reserved =
    table.reserved || table.valueBoxes ? JSON.stringify([table.reserved, table.valueBoxes]) : '';
  // What a caption shows that it does not hold, its label's parts and a later part's text.
  const shown = `${table.label ?? ''}|${table.text ?? ''}`;
  return `${String(table.width)}${table.justify ? 'j' : ''}|${lines.join(',')}|${reserved}|${shown}`;
}

// A container's set, such as a table's, a row's or a cell's, kept by node and by the lines of the
// forced text blocks in it, and of linked code by its own node: each marked, with its lines inside
// it, from the container's content start. Built from its children's kept sets, so a keystroke in
// one cell leaves every other row's and cell's set as it was, unless their lines moved.
export function containerSet(
  builder: Builder,
  container: ProseMirrorNode,
  {
    lines: forced,
    scope,
    pos = -1,
  }: { lines: ReadonlyMap<ProseMirrorNode, DrawnLines>; scope: string | null; pos?: number },
): NestedSet {
  const keys: string[] = [];
  const locals: Decoration[] = [];
  const children: (number | DecorationSet)[] = [];
  container.forEach((child, offset) => {
    const end = offset + child.nodeSize;
    const table = forced.get(child);
    const at = pos < 0 ? -1 : pos + 1 + offset;
    if (table) {
      // Every block is drawn in the document's direction (DOCE-PAGINATION-9.12).
      const dir = builder.direction;
      const key = `${JSON.stringify(scope)}|${linesKey(table)}|${dir}`;
      keys.push(key);
      // A caption is drawn after its label.
      const prefixed = isCaption(child);
      // The lines go with the block's element too, for a node view that draws beside them, such
      // as a code block's gutter of line numbers.
      const ownLines = !child.isLeaf && child.type.spec.code !== true;
      const attrs = blockAttrs(table, { prefixed, dir, ownLines });
      locals.push(Decoration.node(offset, end, attrs, { forcedLines: table }));
      // An atom, such as linked code, draws its lines in its own view.
      if (child.isLeaf) return;
      const set = blockSet(builder, child, { table, key, prefixed });
      if (set !== DecorationSet.empty) children.push(offset, end, set);
      return;
    }
    if (child.isTextblock || child.isLeaf) return;
    const inner = containerSet(builder, child, { lines: forced, pos: at, scope });
    keys.push(inner.key);
    if (inner.set !== DecorationSet.empty) children.push(offset, end, inner.set);
  });
  const key = keys.join(';');
  const kept = builder.nested.get(container);
  if (kept?.scope === scope && kept.key === key) return kept;
  const set = locals.length || children.length ? makeSet(locals, children) : DecorationSet.empty;
  const made = { scope, key, set };
  builder.nested.set(container, made);
  return made;
}
