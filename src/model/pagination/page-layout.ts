// Lays a section's measured blocks out on pages. The editor measures each block; this module only
// decides which blocks go on which page, so it reads no DOM. A block that does not fit is split by
// its type's split, which the editor provides because splitting measures text.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { isFunction } from '../../utils/value-guards.js';
import { continuations, endOfBlock, headingGroup, headingLevel, manualBreak } from './breaks.js';
import { splitCode } from './code-split.js';
import {
  type ContainerMeasurement,
  splitContainer,
  splitList,
  splitListItem,
} from './container-split.js';
import { type RowsMeasurement, splitContents } from './contents-split.js';
import { splitHeldWith } from './held-split.js';
import { imageBox } from './image-box.js';
import { splitLayoutSection } from './layout-section-split.js';
import { advanceBlock, type PageCursor, peekBlock } from './page-cursor.js';
import { measureSignature } from './signature-size.js';
import { checkedSplit, registerBuiltIn } from './split-progress.js';
import { searchSplit } from './split-search.js';
import { splitTableFigureWith, splitTableWith, tableSource } from './table-split.js';
import { splitParagraph, type TextMeasurement } from './text-split.js';

/** What the layout engine laid a block out as, by its `kind`, for its split to read. */
export type BlockMeasurement = TextMeasurement | ContainerMeasurement | RowsMeasurement;

/** A nested figure constrained to the room inside a projected container. */
export interface FittedFigure {
  readonly id: string;
  readonly height: number;
}

/** A block with the measurements its page layout needs, in CSS pixels. */
export interface LayoutBlock {
  readonly node: ProseMirrorNode;
  /** Its height without margins. */
  readonly height: number;
  readonly marginTop: number;
  readonly marginBottom: number;
  /** Whether it starts a new page, as the fragments after a split's first do. */
  readonly breakBefore?: boolean | undefined;
  readonly measurement?: BlockMeasurement | undefined;
  readonly fittedFigures?: readonly FittedFigure[] | undefined;
}

/**
 * Where a block that does not fit is being split: the page only through its heights, so a page
 * reused at another index keeps the splits made for it (DOCE-PAGINATION-5.5).
 */
export interface SplitContext {
  /** The page's content height. */
  readonly pageHeight: number;
  /** The height left on the page below the blocks already on it. */
  readonly remainingHeight: number;
  readonly rules: LayoutRules;
  /** The host or editor value passed as `PageLayoutOptions.context`. */
  readonly context: unknown;
}

/** A split block: the fragment that fits, and the fragments that follow it. */
export interface SplitBlock {
  head: LayoutBlock;
  tail: LayoutBlock[];
}

/** Text a size rule measures, in the template's paragraph or code block typography. */
export interface SizeTextOptions {
  /** The template style the text is set in; `paragraph` by default. */
  readonly block?: 'paragraph' | 'code_block' | undefined;
}

/**
 * Text measured as the pages lay it out: the layout engine's own line breaking, in the fonts the
 * host serves, never the browser's (DOCE-PAGINATION-14.1).
 */
export interface SizeText {
  /** One line's width. */
  width(text: string, options?: SizeTextOptions): number;
  /** The text wrapped at a width: how many lines it takes and how tall they are. */
  lines(
    text: string,
    options: SizeTextOptions & { readonly width: number },
  ): { readonly count: number; readonly height: number };
}

/** What a rule sizes a node from: the node alone, the room it is given and the served fonts. */
export interface SizeInput {
  readonly node: ProseMirrorNode;
  /** The width a block is given, or the width of the line an inline node sits on. */
  readonly width: number;
  /** The template section it is in; null for the template's own. */
  readonly scope: string | null;
  readonly text: SizeText;
  /** The language the pages are laid out in (a BCP 47 tag); empty for none. */
  readonly language: string;
  /** How the pages show suggestions: all of them, or the document as it would be or was. */
  readonly markup: 'all' | 'final' | 'original';
}

/** A node's box from its rule: a height, and an inline node's width and baseline. */
export interface RuleSize {
  readonly height: number;
  /** An inline node's width; a block takes its whole width. */
  readonly width?: number | undefined;
  /** An inline node's baseline from its top; its bottom by default. */
  readonly baseline?: number | undefined;
}

/** How one node type is laid out. */
export interface LayoutRule {
  /**
   * A host node's box, worked out from the node before it is drawn (DOCE-PAGINATION-14.1): pure and
   * synchronous, so the pages are laid out once and alike everywhere. The node's view is drawn in
   * that box, clipped. A sized block is moved whole, never split.
   */
  readonly size?: ((input: SizeInput) => RuleSize) | undefined;
  /** Changes when `size` would give other sizes for the same nodes, so none is kept stale. */
  readonly sizeKey?: string | number | undefined;
  /**
   * Whether a heading before the block stays on the block's page. The heading stays when the block
   * fits after it whole, or its split places a first fragment there: the block's lead.
   */
  readonly keepsWithHeading?: boolean | undefined;
  /** Whether the page ends after the block, as a page break's does. */
  readonly endsPage?: boolean | undefined;
  /**
   * A block that cannot split, alone on a page with less room than it takes, fit to that room;
   * placed as it is, past the room, without one. A figure's image gives way (DOCE-PAGINATION-10.4).
   */
  readonly fit?: ((block: LayoutBlock, height: number) => LayoutBlock) | undefined;
  /**
   * A positive safe integer measuring the source left in this fragment. Defaults to nodeSize.
   * A host split must reduce the total units in its tails, even for equal-looking fragments.
   */
  readonly splitUnits?: ((block: LayoutBlock) => number) | undefined;
  /** The block split to fit a height, or null when it cannot split there; never with `size`. */
  readonly split?:
    ((block: LayoutBlock, height: number, context: SplitContext) => SplitBlock | null) | undefined;
}

/** Layout rules by node type name. */
export type LayoutRules = Readonly<Record<string, LayoutRule>>;

/** A page's content height, which may depend on the blocks that would be on it. */
export type PageHeight = number | ((blocks: readonly LayoutBlock[], pageIndex: number) => number);

/** What a page layout is built from beside the blocks. */
export interface PageLayoutOptions {
  pageHeight: PageHeight;
  rules?: LayoutRules | undefined;
  context?: unknown;
}

const KEEPS_WITH_HEADING: LayoutRule = { keepsWithHeading: true };
const CODE: LayoutRule = { keepsWithHeading: true, split: splitCode };
const LIST: LayoutRule = { keepsWithHeading: true, split: splitList };
const CONTAINER: LayoutRule = { keepsWithHeading: true, split: splitContainer };

// A block fit to the room a page has for it: as tall as that room, the stylesheet drawing it there
// (a figure's image giving way to its caption).
const fitToRoom = (block: LayoutBlock, height: number): LayoutBlock =>
  block.height <= height ? block : { ...block, height: Math.max(0, height) };

/** What the layout rules follow from a document's template. */
export interface LayoutRuleOptions {
  /** Whether a split table's later parts repeat its header rows; by default they do. */
  repeatTableHeader?: boolean | undefined;
}

/**
 * The layout rules of the document schema's block types. A block splits when the editor measured
 * it: a text block's text (`TextMeasurement`), or where a container's children sit
 * (`ContainerMeasurement`).
 */
export function createLayoutRules({
  repeatTableHeader = true,
}: LayoutRuleOptions = {}): LayoutRules {
  return registerBuiltIn({
    paragraph: { keepsWithHeading: true, split: splitParagraph },
    heading: KEEPS_WITH_HEADING,
    blockquote: CONTAINER,
    script_block: CONTAINER,
    dynamic_template: CONTAINER,
    layout_section: { keepsWithHeading: true, split: splitLayoutSection },
    bullet_list: LIST,
    ordered_list: LIST,
    list_item: { split: splitListItem },
    figure: { keepsWithHeading: true, fit: fitToRoom },
    embed: CONTAINER,
    math_display: KEEPS_WITH_HEADING,
    table: { keepsWithHeading: true, split: splitTableWith(repeatTableHeader) },
    table_figure: { keepsWithHeading: true, split: splitTableFigureWith(repeatTableHeader) },
    code_block: CODE,
    code_figure: { keepsWithHeading: true, split: splitHeldWith(splitCode) },
    linked_code_block: CODE,
    toc_block: { split: splitContents },
    page_break: { endsPage: true },
    signature: { size: measureSignature },
    image: { size: imageBox },
  });
}

/** The layout rules with the default options. */
export const LAYOUT_RULES: LayoutRules = createLayoutRules();

// Measurements are compared at a thousandth of a pixel, so sums of fractional heights stay stable.
const snap = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.round(value * 1000) / 1000) : 0;

function ruleFor(rules: LayoutRules, node: ProseMirrorNode): LayoutRule {
  const rule = (Object.hasOwn(rules, node.type.name) ? rules[node.type.name] : undefined) ?? {};
  // A block its rule sizes is a box moved whole, never split (DOCE-PAGINATION-14.1).
  return rule.size ? { ...rule, split: undefined } : rule;
}

// A page break is a marker that ends its page: the block before it is the page's last, so no
// margin parts them (DOCE-PAGINATION-2.2).
function gapBefore(last: LayoutBlock | undefined, block: LayoutBlock): number {
  if (!last || tableSource(block).node.type.name === 'page_break') return 0;
  return Math.max(0, last.marginBottom, block.marginTop);
}

/**
 * The height blocks take stacked, with each pair's margins collapsed and no outer margins; a page
 * break after a block leaves that block's bottom margin outer.
 */
function stackedHeight(blocks: readonly LayoutBlock[]): number {
  let height = 0;
  blocks.forEach((block, index) => {
    height += gapBefore(blocks[index - 1], block) + Math.max(0, block.height);
  });
  return height;
}

export function measureStackedHeight(blocks: readonly LayoutBlock[]): number {
  return snap(stackedHeight(blocks));
}

function resolvePageHeight(page: PageFill, counted: readonly LayoutBlock[]) {
  const { pageHeight } = page.options;
  const height = isFunction(pageHeight)
    ? pageHeight([...page.blocks, ...counted], page.index)
    : pageHeight -
      (page.notes?.height(page.pending ? [...page.pending, ...counted] : counted) ?? 0);
  return Number.isFinite(height) && height > 0 ? height : 1;
}

/** Internal page reservations, updated only when a block is actually placed. */
interface PageNotes {
  height(candidates: readonly LayoutBlock[]): number;
  accept(block: LayoutBlock): void;
}

interface PageFill {
  used: number;
  readonly notes?: PageNotes | undefined;
  readonly pending?: readonly LayoutBlock[];
  readonly blocks: LayoutBlock[];
  readonly index: number;
  readonly options: PageLayoutOptions;
  readonly rules: LayoutRules;
  /**
   * The split last made on the page, with the blocks above it, so the block a heading keeps with,
   * split to test it, is not split again to place it.
   */
  readonly tested: {
    split?: { block: LayoutBlock; above: LayoutBlock[]; parts: SplitBlock | null };
  };
}

// Whether two lists hold the same blocks, in order.
const sameBlocks = (one: readonly LayoutBlock[], other: readonly LayoutBlock[]) =>
  one.length === other.length && one.every((block, index) => block === other[index]);

// The height left on the page below its blocks and the gap before the next one, with the page's
// height asked for its blocks and the ones that would join them (`counted`, all the candidates by
// default).
function remainingHeight(
  page: PageFill,
  candidates: readonly LayoutBlock[],
  counted: readonly LayoutBlock[] = candidates,
) {
  const [next] = candidates;
  const pageHeight = resolvePageHeight(page, counted);
  const used = page.used + (next ? gapBefore(page.blocks.at(-1), next) : 0);
  return {
    pageHeight,
    remaining: Math.max(0, pageHeight - used),
    fits: (height: number) => snap(used + height) <= snap(pageHeight),
  };
}

function splitContext(page: PageFill, pageHeight: number, remaining: number): SplitContext {
  return {
    pageHeight,
    remainingHeight: remaining,
    rules: page.rules,
    context: page.options.context,
  };
}

// A block split to the room its head leaves itself: the page's height is asked for the head that
// would be on it, not the whole block, so the footnotes of its tail take no room here
// (DOCE-PAGINATION-2.7). Split at the room the page has with none of the block's footnotes; while
// the head's own footnotes leave it too little, split at what they leave, and otherwise look for
// the tallest head that fits between the heights known to give none. Null when the block does not
// split at the page's room.
function splitToRoom(page: PageFill, block: LayoutBlock): SplitBlock | null {
  // The block a heading keeps with was split to test it with the same blocks above it.
  const known = page.tested.split;
  if (known?.block === block && sameBlocks(known.above, page.blocks)) return known.parts;
  const parts = splitToFit(page, block);
  page.tested.split = { block, above: [...page.blocks], parts };
  return parts;
}

// The split itself, as above.
function splitToFit(page: PageFill, block: LayoutBlock): SplitBlock | null {
  if (!ruleFor(page.rules, tableSource(block).node).split) return null;
  const open = remainingHeight(page, [block], []);
  const context = splitContext(page, open.pageHeight, open.remaining);
  const at = (height: number) => (height > 0 ? checkedSplit(block, height, context) : null);
  // With fixed room the splitter already knows the largest fragment it can place.
  if (!page.notes && !isFunction(page.options.pageHeight)) return at(open.remaining);
  return searchSplit({
    top: open.remaining,
    body: block.height,
    empty: page.blocks.length === 0,
    everyNote: remainingHeight(page, [block]).remaining,
    at,
    roomFor: (head) => remainingHeight(page, [block], [head]).remaining,
  });
}

// Whether the block a heading keeps with leaves no lead below the headings: it neither fits whole
// nor splits with a first fragment there, so the split's own limits, such as a paragraph's two
// lines on each side or a table's header and first row, decide.
function leadMissing(page: PageFill, headings: readonly LayoutBlock[], block: LayoutBlock) {
  const first = headings[0];
  const used =
    page.used + (first ? gapBefore(page.blocks.at(-1), first) : 0) + stackedHeight(headings);
  const placed = { ...page, used, pending: headings, blocks: [...page.blocks, ...headings] };
  if (remainingHeight(placed, [block]).fits(block.height)) return false;
  return !splitToRoom(placed, block);
}

// Whether a heading, and what it keeps with, would leave the page for the next one.
function headingMovesOn(page: PageFill, cursor: PageCursor, block: LayoutBlock): boolean {
  if (!page.blocks.length || headingLevel(block.node) === null) return false;
  const group = headingGroup(cursor, page.rules);
  if (remainingHeight(page, group).fits(stackedHeight(group))) return false;
  const last = group.at(-1);
  if (!last || headingLevel(last.node) !== null) return true;
  const headings = group.slice(0, -1);
  return (
    !remainingHeight(page, headings).fits(stackedHeight(headings)) ||
    leadMissing(page, headings, last)
  );
}

function accept(page: PageFill, block: LayoutBlock) {
  page.used += gapBefore(page.blocks.at(-1), block) + Math.max(0, block.height);
  page.blocks.push(block);
  page.notes?.accept(block);
}

// EndsPage applies after the whole block, never as permission to overfill a page.
function placeNext(page: PageFill, cursor: PageCursor, block: LayoutBlock): boolean {
  const rule = ruleFor(page.rules, tableSource(block).node);
  const room = remainingHeight(page, [block]);
  const forced = manualBreak(tableSource(block).node);
  const end = endOfBlock(block, rule.endsPage);
  const ends = Boolean(end) || forced === 'end';
  if (forced !== 'inside' && (room.fits(block.height) || (block.height === 0 && ends))) {
    accept(page, block);
    advanceBlock(cursor);
    return !ends;
  }
  const parts = splitToRoom(page, block);
  if (parts) {
    accept(page, parts.head);
    advanceBlock(cursor, continuations(parts.tail, end));
    return parts.tail.length > 0 || !ends;
  }
  if (page.blocks.length) return false;
  accept(page, rule.fit ? rule.fit(block, room.remaining) : block);
  advanceBlock(cursor);
  return !ends;
}

/** Internal page fill with incremental note reservations. The public callback receives full pages. */
export function fillPage(
  cursor: PageCursor,
  pageIndex: number,
  options: PageLayoutOptions & { notes?: PageNotes | undefined },
): LayoutBlock[] {
  const page: PageFill = {
    blocks: [],
    used: 0,
    notes: options.notes,
    index: pageIndex,
    options,
    rules: options.rules ?? LAYOUT_RULES,
    tested: {},
  };
  for (;;) {
    const block = peekBlock(cursor);
    if (!block || (page.blocks.length && block.breakBefore)) break;
    if (headingMovesOn(page, cursor, block) || !placeNext(page, cursor, block)) break;
  }
  return page.blocks;
}

/** Fills one page from the front of the queue, replacing split blocks with their continuations. */
export function layoutNextPage(
  queue: LayoutBlock[],
  pageIndex: number,
  options: PageLayoutOptions,
): LayoutBlock[] {
  const cursor: PageCursor = { blocks: queue, start: 0, head: [] };
  const page = fillPage(cursor, pageIndex, options);
  queue.splice(0, cursor.start, ...cursor.head);
  return page;
}

/** A section's blocks laid out on pages in order. */
export function layoutPages(
  blocks: readonly LayoutBlock[],
  options: PageLayoutOptions,
): LayoutBlock[][] {
  const cursor: PageCursor = { blocks, start: 0, head: [] };
  const pages: LayoutBlock[][] = [];
  while (peekBlock(cursor)) pages.push(fillPage(cursor, pages.length, options));
  return pages;
}
