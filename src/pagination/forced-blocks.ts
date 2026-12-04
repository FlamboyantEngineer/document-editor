// The text blocks a page draws on forced lines (DOCE-PAGINATION-11.2): each paragraph, heading and
// code block directly in its content, and each in a table's cells, a list, a quote, a layout
// section's columns, a script's output, an embed or a code figure, the captions of figures, tables
// and code that the pages show, and linked code's code, on the
// lines the engine laid it out on with its container. The pages' decorations, the computed lines a
// test compares with, and the layout handed to a viewer or a print all read them from here; that
// layout leaves linked code out, since a static drawing draws it from its markup.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { linkedCodeFigure } from '../layout-engine/blocks/linked-code.js';
import type { ParagraphNumber } from '../layout-engine/numbers.js';
import { documentPages } from '../model/pagination/document-pages.js';
import { isContinuationPlaceholder } from '../model/pagination/fragments.js';
import { countPrefix } from '../utils/count-prefix.js';
import { isNumber, isString } from '../utils/value-guards.js';
import type { Writable } from '../utils/writable.js';
import type { InsertedTexts } from './inserted-texts.js';
import { isContinued } from './split-parts.js';
import type { DrawnLines, NestedLinesPlace, PagesTextEngine } from './text-engine-types.js';

/** The block types drawn on forced lines. */
const FORCED_TYPES: ReadonlySet<string> = new Set(['paragraph', 'heading', 'code_block']);

/** The captions drawn on forced lines, after the label the pages draw before their content. */
const CAPTION_TYPES: ReadonlySet<string> = new Set([
  'figure_caption',
  'table_caption',
  'code_caption',
]);

/** Whether a block is a caption, drawn after its label (`ForcedBlock.prefixed`). */
export const isCaption = (node: ProseMirrorNode) => CAPTION_TYPES.has(node.type.name);

/** The top-level blocks whose text blocks are drawn on forced lines, laid out with them. */
const NESTED_TYPES: ReadonlySet<string> = new Set([
  'figure',
  'table_figure',
  'table',
  'bullet_list',
  'ordered_list',
  'blockquote',
  'layout_section',
  'script_block',
  'embed',
  'code_figure',
]);

/** Why the browser draws a forced block on its own lines: the engine gave it none. */
export const NOT_LAID = { reason: 'not laid out by the engine' } as const;

/** A text block of a page and the lines it is drawn on, or why the browser draws it. */
export interface ForcedBlock {
  readonly node: ProseMirrorNode;
  /** Where it is in the pages' document. */
  readonly pos: number;
  /** Its lines; null when the browser draws it on its own lines. */
  readonly table: DrawnLines | null;
  /** A heading's number, drawn before its content. */
  readonly prefix?: string | undefined;
  /**
   * Whether the pages draw generated content before the block's content, its first line's indent
   * before it: a heading's number, or a caption's label.
   */
  readonly prefixed?: boolean | undefined;
  readonly reason?: string | undefined;
  /** Whether it is inside a top-level block, such as a table cell's paragraph. */
  readonly nested: boolean;
  /**
   * The atom whose view draws the block's lines, for a block laid out as a text block it is not:
   * linked code, whose `node` is then the code block it is laid out as.
   */
  readonly owner?: ProseMirrorNode | undefined;
  /** For a caption, what holds it with its object, such as a table's or code's holder. */
  readonly holder?: ProseMirrorNode | undefined;
}

/** Where a page content's child is, and what the pages draw it with. */
interface ForcedPlace {
  /** Its position in the pages' document. */
  readonly pos: number;
  readonly scope: string | null;
  readonly drawing: PagesDrawing;
}

/** What a drawing of the pages knows of their document, which a forced block's place reads. */
interface PagesDrawing {
  readonly headings: ReadonlyMap<number, string>;
  /** Each numbered paragraph's number, by position. */
  readonly paragraphs: ReadonlyMap<number, ParagraphNumber>;
  /** The words other plugins insert in the blocks, such as a comparison's deleted words. */
  readonly inserted: InsertedTexts;
  /** The labels the pages' captions show, a split part's copy's among them. */
  readonly labelOf?: ((caption: ProseMirrorNode) => string | undefined) | undefined;
  /** The parts of split blocks that a later part continues, by position (`continuingParts`). */
  readonly continuing: ContinuingParts;
}

/** A split text block's parts that a later part continues, by position, each with that part. */
export interface ContinuingParts extends ReadonlyMap<number, ProseMirrorNode> {
  /** Whether a part starts strictly between the given document positions. */
  hasBetween(from: number, to: number): boolean;
}

interface Continuing {
  readonly byPos: ContinuingParts;
  readonly byPart: ReadonlyMap<ProseMirrorNode, ProseMirrorNode>;
}

const continuingKept = new WeakMap<ProseMirrorNode, Continuing>();

// A split block's part, by its element id and part index.
const partKey = (node: ProseMirrorNode) => {
  const id: unknown = node.attrs.dataId;
  return isString(id) && id ? `${id}#${String(Number(node.attrs.splitPartIndex ?? 0))}` : null;
};

/**
 * The positions of the parts of split text blocks in a pages' document, at any depth, that a later
 * part continues on the next line (DOCE-PAGINATION-11.2), each with that part: the part with the
 * same element id and the next part index, unless that part starts at the hard break the split
 * moved to it, which ended this part's last line. Each is laid out with the part that continues it
 * (DOCE-PAGINATION-3.7).
 */
export function continuingParts(doc: ProseMirrorNode): ContinuingParts {
  return continuingOf(doc).byPos;
}

/** The parts that continue the split text blocks of a pages' document, by the part they continue. */
export function continuingByPart(
  doc: ProseMirrorNode,
): ReadonlyMap<ProseMirrorNode, ProseMirrorNode> {
  return continuingOf(doc).byPart;
}

function indexPositions(byPos: Map<number, ProseMirrorNode>): ContinuingParts {
  // Parts are paired in continuation order, which may differ from their starts' document order.
  const positions = [...byPos.keys()].sort((a, b) => a - b);
  return Object.assign(byPos, {
    hasBetween(from: number, to: number): boolean {
      const first = countPrefix(
        positions.length,
        (index) => (positions[index] ?? Infinity) <= from,
      );
      return (positions[first] ?? Infinity) < to;
    },
  });
}

// A page's split parts, by part key, each at its offset in the page, and the parts they are
// continued by, by the key of the part each continues.
interface PageParts {
  readonly parts: readonly (readonly [string, number, ProseMirrorNode])[];
  readonly continued: readonly (readonly [string, ProseMirrorNode])[];
}

const pageParts = new WeakMap<ProseMirrorNode, PageParts>();

function partsOf(page: ProseMirrorNode): PageParts {
  const known = pageParts.get(page);
  if (known) return known;
  const parts: [string, number, ProseMirrorNode][] = [];
  const continued: [string, ProseMirrorNode][] = [];
  page.descendants((node, offset) => {
    if (!node.isTextblock) return true;
    // A block no split made has no part to continue, nor is one: no key is made for it.
    if (node.attrs.splitPartIndex === null || node.attrs.splitPartIndex === undefined) return false;
    const key = partKey(node);
    if (!key) return false;
    parts.push([key, offset, node]);
    const part = Number(node.attrs.splitPartIndex ?? 0);
    // A code part continues its line before it only where the split cut that line
    // (`codeLineContinued`); otherwise the line before it ended at its line feed.
    const code = node.type.spec.code === true;
    if (
      part > 0 &&
      (code ? node.attrs.codeLineContinued === true : node.firstChild?.type.name !== 'hard_break')
    )
      continued.push([`${String(node.attrs.dataId)}#${String(part - 1)}`, node]);
    return false;
  });
  const found = { parts, continued };
  pageParts.set(page, found);
  return found;
}

// The document's parts, from each page's, kept by page node.
function continuingOf(doc: ProseMirrorNode): Continuing {
  const found = continuingKept.get(doc);
  if (found) return found;
  const parts = new Map<string, readonly [number, ProseMirrorNode]>();
  const continued = new Map<string, ProseMirrorNode>();
  for (const page of documentPages(doc)) {
    const own = partsOf(page.node);
    for (const [key, offset, node] of own.parts) parts.set(key, [page.pos + 1 + offset, node]);
    for (const [key, node] of own.continued) continued.set(key, node);
  }
  const byPos = new Map<number, ProseMirrorNode>();
  const byPart = new Map<ProseMirrorNode, ProseMirrorNode>();
  for (const [key, next] of continued) {
    const [pos, part] = parts.get(key) ?? [];
    if (pos === undefined || !part) continue;
    byPos.set(pos, next);
    byPart.set(part, next);
  }
  const continuing = { byPos: indexPositions(byPos), byPart };
  continuingKept.set(doc, continuing);
  return continuing;
}

/**
 * The parts that continue the split text blocks inside a container at `pos`, by part: each is
 * laid out with the part after it, as a top-level part is.
 */
function nestedNextParts(
  container: ProseMirrorNode,
  { pos, drawing: { continuing } }: ForcedPlace,
): ReadonlyMap<ProseMirrorNode, ProseMirrorNode> | undefined {
  if (!continuing.hasBetween(pos, pos + container.nodeSize)) return undefined;
  const next = new Map<ProseMirrorNode, ProseMirrorNode>();
  container.descendants((node, offset) => {
    const part = node.isTextblock ? continuing.get(pos + 1 + offset) : undefined;
    if (part) next.set(node, part);
    return !node.isTextblock;
  });
  return next;
}

function topLevel(engine: PagesTextEngine, node: ProseMirrorNode, at: ForcedPlace): ForcedBlock {
  const { pos, drawing } = at;
  const prefix =
    node.type.name !== 'heading' || isContinued(node) ? undefined : drawing.headings.get(pos);
  // A numbered paragraph's number is drawn before its first line, in the box the engine gave it.
  const number = drawing.paragraphs.get(pos);
  const inserted = drawing.inserted.byBlock.get(node);
  // A part a later part continues is laid out with it, on the whole block's lines: its last line
  // ends at the page break, where the whole block wraps it, justified and hyphenated as a wrapped
  // line (DOCE-PAGINATION-3.7).
  const next = drawing.continuing.get(pos);
  const table = engine.lines(node, { scope: at.scope, prefix, number, inserted, next });
  if (!table) return { node, pos, table, ...NOT_LAID, nested: false };
  return { node, pos, table, prefix, prefixed: Boolean(prefix ?? number), nested: false };
}

// A later part of a split table or code block.
function laterPart(holder: ProseMirrorNode | null): boolean {
  const part: unknown = holder?.attrs.splitPartIndex;
  if (isNumber(part) && part > 0) return true;
  return holder?.lastChild?.attrs.codeBlockContinued === true;
}

// Whether the pages draw nothing of a caption: one switched off, on its figure or on the table or
// code it holds, or a later part's that shows no caption, as one opening with a body row.
function hiddenCaption(node: ProseMirrorNode, holder: ProseMirrorNode | null): boolean {
  if (holder?.attrs.captionEnabled === false) return true;
  if (holder?.lastChild?.attrs.captionEnabled === false) return true;
  return laterPart(holder) && !isString(node.attrs.continuedText);
}

// A caption inside a container, on the lines the container's layout gave it: a later part's shows
// the first part's text and the continued suffix, laid out as text it holds (`LineTable.text`),
// and a label that a line breaks inside or after is drawn in its parts (`LineTable.label`). One
// the pages do not draw is left out.
function caption(
  node: ProseMirrorNode,
  { pos, holder, lines }: { pos: number; holder: ProseMirrorNode | null; lines: NestedLines },
): ForcedBlock | null {
  if (hiddenCaption(node, holder)) return null;
  const table = lines.get(node);
  const held = holder ? { holder } : {};
  if (!table) return { node, pos, table: null, ...NOT_LAID, nested: true, ...held };
  return { node, pos, table, prefixed: true, nested: true, ...held };
}

type NestedLines = ReadonlyMap<ProseMirrorNode, DrawnLines>;

// Linked code, drawn by its view on the lines of the code block it is laid out as
// (`linkedCodeFigure`), the lines a container's layout gave that code when it is inside one.
function linkedCode(
  engine: PagesTextEngine,
  owner: ProseMirrorNode,
  at: { pos: number; scope: string | null; nested?: ReadonlyMap<ProseMirrorNode, DrawnLines> },
): ForcedBlock | null {
  const code = linkedCodeFigure(owner)?.code;
  if (!code) return null;
  const nested = Boolean(at.nested);
  const table = (at.nested ? at.nested.get(code) : engine.lines(code, { scope: at.scope })) ?? null;
  const block: Writable<ForcedBlock> = { node: code, owner, pos: at.pos, table, nested };
  if (!table) block.reason = NOT_LAID.reason;
  return block;
}

function inside(engine: PagesTextEngine, container: ProseMirrorNode, at: ForcedPlace) {
  const next = nestedNextParts(container, at);
  const place: Writable<NestedLinesPlace> = {
    labelOf: at.drawing.labelOf,
    inserted: at.drawing.inserted,
  };
  if (next) place.next = next;
  const lines = engine.nestedLines(container, at.scope, place);
  const blocks: ForcedBlock[] = [];
  container.descendants((node, offset, parent) => {
    if (isCaption(node)) {
      const block = caption(node, { pos: at.pos + 1 + offset, holder: parent, lines });
      if (block) blocks.push(block);
      return false;
    }
    if (node.type.name === 'linked_code_block') {
      const pos = at.pos + 1 + offset;
      const block = linkedCode(engine, node, { pos, scope: at.scope, nested: lines });
      if (block) blocks.push(block);
      return false;
    }
    if (!FORCED_TYPES.has(node.type.name)) return !node.isTextblock;
    // A split's empty placeholder takes no room on the page (DOCE-PAGINATION-4.3).
    if (isContinuationPlaceholder(node)) return false;
    const pos = at.pos + 1 + offset;
    // A part a later part continues is laid out with it, at any depth, as a top-level one is.
    const table = lines.get(node) ?? null;
    const block: Writable<ForcedBlock> = { node, pos, table, nested: true };
    if (!table) block.reason = NOT_LAID.reason;
    blocks.push(block);
    return false;
  });
  return blocks;
}

/** The forced blocks of a child of a page's content: itself, or the text blocks inside it. */
export function forcedBlocksOf(
  engine: PagesTextEngine,
  child: ProseMirrorNode,
  at: ForcedPlace,
): ForcedBlock[] {
  const name = child.type.name;
  if (FORCED_TYPES.has(name)) return [topLevel(engine, child, at)];
  if (name === 'linked_code_block') {
    const block = linkedCode(engine, child, at);
    return block ? [block] : [];
  }
  return NESTED_TYPES.has(name) ? inside(engine, child, at) : [];
}
