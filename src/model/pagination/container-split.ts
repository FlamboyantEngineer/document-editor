// Splits a block that holds other blocks (a list, a list item, a quote or a script block's output)
// at a child boundary, or through the child that crosses the page's foot when that child splits
// itself. The editor measures where each child sits; this module only decides, so it reads no DOM.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type Fields, isString } from '../../utils/value-guards.js';
import { keepsHeading, manualBreak } from './breaks.js';
import { continuationPlaceholder, isContinuationPlaceholder } from './fragments.js';
import type {
  BlockMeasurement,
  FittedFigure,
  LayoutBlock,
  SplitBlock,
  SplitContext,
} from './page-layout.js';
import { splitPartOf } from './split-part.js';
import { checkedSplit } from './split-progress.js';
import { splitParagraphWith } from './text-split.js';

/** Where a child sits, measured from the top of its container fragment's first child. */
export interface ChildLayout {
  readonly top: number;
  readonly bottom: number;
  /** The child's own measurement, for its split. */
  readonly measurement?: BlockMeasurement | undefined;
}

/** What the editor measured a container's layout from: one layout per child, in order. */
export interface ContainerMeasurement {
  readonly kind: 'container';
  readonly children: readonly ChildLayout[];
  /**
   * The height the container takes beyond its children's span, such as its padding, which each of
   * its fragments takes again; 0 by default.
   */
  readonly overhead?: number | undefined;
  /**
   * For a table held with its caption, the caption's box, which a later part opening with a body
   * row does not show; 0 by default.
   */
  readonly caption?: number | undefined;
  /**
   * For an object held with its caption, how much taller a later part's caption is, showing the
   * caption's text and the continued suffix, than the caption: the room a later part takes beyond
   * the first's (DOCE-PAGINATION-11.2); 0 by default.
   */
  readonly continuedCaption?: number | undefined;
  /** A continuation's actual repeated header rows, including zero when it repeats none. */
  readonly tableHeaderRows?: number | undefined;
}

/** The height a measured container takes beyond its children's span; 0 for any other block. */
export function containerOverhead(measurement: BlockMeasurement | undefined): number {
  const overhead = (measurement?.kind === 'container' && measurement.overhead) || 0;
  return Number.isFinite(overhead) ? Math.max(0, overhead) : 0;
}

type ChildSplit = (block: LayoutBlock, height: number, context: SplitContext) => SplitBlock | null;

interface ChildrenSplit {
  /** The number of whole children placed, including a child fitted without a tail. */
  index: number;
  /** The child split in two, when it split. */
  splitChild: ProseMirrorNode | null;
  head: ProseMirrorNode[];
  headLayouts: ChildLayout[];
  tail: ProseMirrorNode[];
  tailLayouts: ChildLayout[];
  /** The second fragment's height. */
  tailHeight: number;
  fittedFigures?: readonly FittedFigure[] | undefined;
}

function shift(layouts: readonly ChildLayout[], by: number): ChildLayout[] {
  return layouts.map((layout) => ({ ...layout, top: layout.top - by, bottom: layout.bottom - by }));
}

// A custom fragment may carry an explicit cursor outside its node and measurement. Keep that
// fragment through shifts so the next nested split resumes from the cursor we validated.
interface ContinuedChild extends ChildLayout {
  readonly continued?: LayoutBlock;
}

function stack(blocks: readonly LayoutBlock[], context: SplitContext): ContinuedChild[] {
  let top = 0;
  return blocks.map((block) => {
    const layout = { top, bottom: top + block.height, measurement: block.measurement };
    top = layout.bottom;
    return context.rules[block.node.type.name]?.splitUnits
      ? { ...layout, continued: block }
      : layout;
  });
}

interface SplitRequest {
  readonly block: LayoutBlock;
  readonly fitting: number;
  readonly context: SplitContext;
}

// A continuation carries the custom splitter's cursor as well as the measured size.
function childToSplit(child: ProseMirrorNode, layout: ContinuedChild): LayoutBlock {
  return (
    layout.continued ?? {
      node: child,
      height: layout.bottom - layout.top,
      marginTop: 0,
      marginBottom: 0,
      measurement: layout.measurement,
    }
  );
}

// The paragraph a continued list item needs for the schema occupies no space on the page.
function firstVisibleIndex(node: ProseMirrorNode): number {
  return isContinuationPlaceholder(node.firstChild) ? 1 : 0;
}

// Splits through the child that crosses the page's foot, keeping its first fragment on the page.
function splitThroughChild(request: SplitRequest, index: number, splitChild: ChildSplit) {
  const children = request.block.node.children;
  const { measurement } = request.block;
  const layouts = measurement?.kind === 'container' ? measurement.children : [];
  const child = children[index];
  const layout: ContinuedChild | undefined = layouts[index];
  if (!child || !layout || request.fitting - layout.top <= 0) return null;
  const childBlock = childToSplit(child, layout);
  const overhead = containerOverhead(measurement);
  const context = {
    ...request.context,
    pageHeight: request.context.pageHeight - overhead,
    remainingHeight: request.context.remainingHeight - overhead - Math.max(0, layout.top),
  };
  const available = request.fitting - layout.top;
  const parts = splitChild(childBlock, available, context);
  if (!parts) {
    if (context.remainingHeight < context.pageHeight) return null;
    if (childBlock.height <= context.pageHeight) return null;
    return firstAlone({ ...request, fitting: available }, index, childBlock);
  }
  const tailLayouts = stack(parts.tail, context);
  const tailHeight = tailLayouts.at(-1)?.bottom ?? 0;
  const headLayout = {
    top: layout.top,
    bottom: layout.top + parts.head.height,
    measurement: parts.head.measurement,
  };
  const offset = parts.tail.length
    ? layout.bottom - tailHeight
    : (layouts[index + 1]?.top ?? layout.bottom);
  return {
    // A fitted item placed whole advances the ordered list just like a cut between items.
    index: parts.tail.length ? index : index + 1,
    splitChild: child,
    head: [...children.slice(0, index), parts.head.node],
    headLayouts: [...layouts.slice(0, index), headLayout],
    tail: [...parts.tail.map((part) => part.node), ...children.slice(index + 1)],
    tailLayouts: [...tailLayouts, ...shift(layouts.slice(index + 1), offset)],
    tailHeight: request.block.height - offset,
    fittedFigures: parts.head.fittedFigures,
  };
}

// A child that cannot split on an empty sheet gets its fit rule. Otherwise isolate just that
// child, allowing later siblings to continue normally.
function firstAlone(
  request: SplitRequest,
  index: number,
  first: LayoutBlock,
): ChildrenSplit | null {
  if (index !== firstVisibleIndex(request.block.node)) return null;
  const { node } = first;
  const fit = request.context.rules[node.type.name]?.fit;
  const fitted = fit?.(first, request.fitting) ?? first;
  const smaller = fitted.height < first.height;
  if (!smaller && request.block.node.childCount === index + 1) return null;
  // A marker immediately after this child ends its page even when the child overflows it.
  const marker = request.block.node.maybeChild(index + 1)?.type.name === 'page_break';
  const result = cutBefore(request.block, index + (marker ? 2 : 1));
  if (!result) return null;
  if (smaller) {
    result.head[index] = fitted.node;
    result.headLayouts[index] = { top: 0, bottom: fitted.height, measurement: fitted.measurement };
    const id: unknown = node.attrs.dataId;
    if (node.type.name === 'figure' && isString(id))
      result.fittedFigures = [{ id, height: fitted.height }];
  }
  return result;
}

function cutBefore(block: LayoutBlock, index: number): ChildrenSplit | null {
  if (block.measurement?.kind !== 'container' || !index) return null;
  const layouts = block.measurement.children;
  const children = block.node.children;
  const top = layouts[index]?.top ?? block.height;
  return {
    index,
    splitChild: null,
    head: children.slice(0, index),
    headLayouts: layouts.slice(0, index),
    tail: children.slice(index),
    tailLayouts: shift(layouts.slice(index), top),
    tailHeight: block.height - top,
  };
}

function withHeadings(request: SplitRequest, index: number) {
  const { children } = request.block.node;
  let start = index;
  while (start > 0) {
    const before = children[start - 1];
    const after = children[start];
    if (!before || !after || !keepsHeading(before, after, request.context.rules)) break;
    start -= 1;
  }
  // A group bigger than an empty page must be allowed to break.
  const first = firstVisibleIndex(request.block.node);
  return start === first && request.context.remainingHeight >= request.context.pageHeight
    ? index
    : start;
}

function splitChildren(request: SplitRequest, splitChild: ChildSplit): ChildrenSplit | null {
  const { block, fitting } = request;
  const children = block.node.children;
  if (block.measurement?.kind !== 'container') return null;
  const layouts = block.measurement.children;
  if (layouts.length !== children.length) return null;
  const room = fitting - containerOverhead(block.measurement);
  for (const [index, child] of children.entries()) {
    const layout = layouts[index];
    if (!layout) return null;
    const forced = manualBreak(child);
    if (child.type.name === 'page_break') {
      if (index + 1 === children.length) return null;
      return cutBefore(block, index + 1);
    }
    if (layout.bottom > room || forced === 'inside') {
      const through = splitThroughChild({ ...request, fitting: room }, index, splitChild);
      return through ?? cutBefore(block, withHeadings(request, index));
    }
    if (forced === 'end' && index + 1 < children.length) return cutBefore(block, index + 1);
  }
  return null;
}

type Attrs = Fields;

// The container's two fragments as layout blocks: the first ends with the last child it keeps, the
// second takes the rest of the height and starts a page.
function fragments(
  request: SplitRequest,
  split: ChildrenSplit,
  attrs: { head: Attrs; tail: Attrs },
): SplitBlock {
  const { block } = request;
  const { node } = block;
  const part = splitPartOf(node) ?? 0;
  const overhead = containerOverhead(block.measurement);
  const last = split.head.at(-1)?.type.name === 'page_break' ? -2 : -1;
  const headHeight = (split.headLayouts.at(last)?.bottom ?? 0) + overhead;
  const fitted = split.fittedFigures ? { fittedFigures: split.fittedFigures } : {};
  if (!split.tail.length) return { head: { ...block, ...fitted, height: headHeight }, tail: [] };
  return {
    head: {
      ...block,
      ...fitted,
      node: node.type.create(
        { ...node.attrs, ...attrs.head, splitPartIndex: part },
        split.head,
        node.marks,
      ),
      height: Math.max(0, headHeight),
      measurement: { kind: 'container', children: split.headLayouts, overhead },
    },
    tail: [
      {
        ...block,
        node: node.type.create(
          { ...node.attrs, ...attrs.tail, splitPartIndex: part + 1 },
          split.tail,
          node.marks,
        ),
        height: Math.max(1, split.tailHeight),
        breakBefore: true,
        measurement: { kind: 'container', children: split.tailLayouts, overhead },
      },
    ],
  };
}

/**
 * Splits a measured block of blocks, such as a quote or a script block's output, between or through
 * its children.
 */
export function splitContainer(
  block: LayoutBlock,
  fitting: number,
  context: SplitContext,
): SplitBlock | null {
  const request = { block, fitting, context };
  const split = splitChildren(request, checkedSplit);
  return split ? fragments(request, split, { head: {}, tail: {} }) : null;
}

// A paragraph's second fragment in a list item keeps at least three lines, one more than elsewhere
// (DOCE-PAGINATION-4.2); it is laid out and drawn at the item's own indent.
const splitParagraphInItem = splitParagraphWith(3);

const splitItemChild: ChildSplit = (block, height, context) =>
  block.node.type.name === 'paragraph'
    ? splitParagraphInItem(block, height)
    : checkedSplit(block, height, context);

/** Splits a measured list item between or through its children. */
export function splitListItem(
  block: LayoutBlock,
  fitting: number,
  context: SplitContext,
): SplitBlock | null {
  const request = { block, fitting, context };
  const split = splitChildren(request, splitItemChild);
  if (!split || !split.head.some((child) => !isContinuationPlaceholder(child))) return null;
  if (!split.tail.length) return fragments(request, split, { head: {}, tail: {} });
  if (!split.tail.some((child) => !isContinuationPlaceholder(child))) return null;
  const opensWithParagraph = split.tail[0]?.type.name === 'paragraph';
  if (!opensWithParagraph) {
    const placeholder = continuationPlaceholder(block.node.type.schema);
    if (!placeholder) return null;
    split.tail.unshift(placeholder);
    split.tailLayouts.unshift({ top: 0, bottom: 0 });
  }
  const continued = !opensWithParagraph || split.splitChild?.type.name === 'paragraph';
  return fragments(request, split, {
    head: {},
    tail: continued ? { orphanedListContinuation: true } : {},
  });
}

function listStart(node: ProseMirrorNode): number {
  const start = Number(node.attrs.order);
  return Number.isInteger(start) && start > 0 ? start : 1;
}

/** Splits a measured list between or through its items; an ordered list's second part numbers on. */
export function splitList(
  block: LayoutBlock,
  fitting: number,
  context: SplitContext,
): SplitBlock | null {
  const request = { block, fitting, context };
  const split = splitChildren(request, checkedSplit);
  if (!split) return null;
  const ordered = block.node.type.name === 'ordered_list';
  const tail = ordered ? { order: listStart(block.node) + split.index } : {};
  return fragments(request, split, { head: {}, tail });
}
