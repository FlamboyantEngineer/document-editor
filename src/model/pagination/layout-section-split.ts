// Splits a layout section across pages: each column splits at the same height, between or through
// its blocks, so the first fragment holds the top of every column and the second the rest. A
// column with nothing on one side holds an empty paragraph there, which joining drops. The editor
// measures where each column's blocks sit; this module only decides, so it reads no DOM.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { manualBreak } from './breaks.js';
import { type ChildLayout, containerOverhead, splitContainer } from './container-split.js';
import { continuationPlaceholder, isContinuationPlaceholder } from './fragments.js';
import type {
  BlockMeasurement,
  FittedFigure,
  LayoutBlock,
  SplitBlock,
  SplitContext,
} from './page-layout.js';
import { splitPartOf } from './split-part.js';

// One side of a split column: its blocks, and where they sit.
interface ColumnPart {
  readonly content: readonly ProseMirrorNode[];
  readonly height: number;
  readonly measurement: BlockMeasurement | undefined;
  readonly fittedFigures?: readonly FittedFigure[] | undefined;
}

interface ColumnSplit {
  readonly column: ProseMirrorNode;
  readonly head: ColumnPart | null;
  readonly tail: ColumnPart | null;
}

// A column's own height: its blocks' span and its padding, not the height a grid stretched it to
// beside a taller column.
function columnHeight({ top, bottom, measurement }: ChildLayout): number {
  if (measurement?.kind !== 'container') return bottom - top;
  // The gap above a trailing zero-height marker already belongs to the column's overhead.
  const last = measurement.children.findLast((child) => child.bottom > child.top);
  return (last?.bottom ?? 0) + containerOverhead(measurement);
}

function whole(column: ProseMirrorNode, layout: ChildLayout): ColumnPart {
  return {
    content: column.children,
    height: columnHeight(layout),
    measurement: layout.measurement,
  };
}

function part(block: LayoutBlock): ColumnPart {
  return {
    content: block.node.children,
    height: block.height,
    measurement: block.measurement,
    fittedFigures: block.fittedFigures,
  };
}

// A column split at the height the section has: whole on the first page when it fits, through its
// blocks when they split there, and otherwise whole on the next.
function splitColumn(
  { column, layout }: { column: ProseMirrorNode; layout: ChildLayout },
  room: number,
  context: SplitContext,
): ColumnSplit {
  const height = columnHeight(layout);
  const fitting = room - layout.top;
  if (height <= fitting && manualBreak(column) !== 'inside')
    return { column, head: whole(column, layout), tail: null };
  const block = { node: column, height, marginTop: 0, marginBottom: 0 };
  const parts = splitContainer({ ...block, measurement: layout.measurement }, fitting, context);
  const [tail] = parts?.tail ?? [];
  if (!parts) return { column, head: null, tail: whole(column, layout) };
  return { column, head: part(parts.head), tail: tail ? part(tail) : null };
}

// Whether one side of a split column holds a block of its own, beyond a split's empty paragraph.
function holdsBlock(side: ColumnPart | null): boolean {
  return Boolean(side?.content.some((block) => !isContinuationPlaceholder(block)));
}

// A column holding only the empty paragraph takes its padding, as the other side measured it.
function placeholderHeight(other: ColumnPart | null): number {
  return containerOverhead(other?.measurement);
}

function columnNode(column: ProseMirrorNode, content: readonly ProseMirrorNode[] | undefined) {
  const placeholder = continuationPlaceholder(column.type.schema);
  const children = content ?? (placeholder ? [placeholder] : []);
  return column.type.create(column.attrs, children, column.marks);
}

type Side = 'head' | 'tail';

// One fragment of the section: its columns' parts on that side, as tall as its tallest column.
function sectionPart(block: LayoutBlock, splits: readonly ColumnSplit[], side: Side): LayoutBlock {
  const { node } = block;
  const overhead = containerOverhead(block.measurement);
  const layouts: ChildLayout[] = splits.map((split) => {
    const own = split[side];
    const other = split[side === 'head' ? 'tail' : 'head'];
    const height = own?.height ?? placeholderHeight(other);
    const measurement = own?.measurement ?? {
      kind: 'container' as const,
      children: [{ top: 0, bottom: 0 }],
      overhead: height,
    };
    return { top: 0, bottom: height, measurement };
  });
  const figures = splits.flatMap((split) => split[side]?.fittedFigures ?? []);
  const content = splits.map((split) => columnNode(split.column, split[side]?.content));
  const index = (splitPartOf(node) ?? 0) + (side === 'tail' ? 1 : 0);
  return {
    ...block,
    fittedFigures: figures.length ? figures : undefined,
    node: node.type.create({ ...node.attrs, splitPartIndex: index }, content, node.marks),
    height: Math.max(1, Math.max(0, ...layouts.map((layout) => layout.bottom)) + overhead),
    measurement: { kind: 'container', children: layouts, overhead },
  };
}

/**
 * Splits a measured layout section (`ContainerMeasurement`: where each column sits, each with its
 * own blocks' layouts) by splitting every column at the height; null when no column has a block
 * of its own that fits there, or none has one left for the next page.
 */
export function splitLayoutSection(
  block: LayoutBlock,
  fitting: number,
  context: SplitContext,
): SplitBlock | null {
  const { node, measurement } = block;
  if (measurement?.kind !== 'container') return null;
  const columns = node.children;
  if (!columns.length || measurement.children.length !== columns.length) return null;
  const room = fitting - containerOverhead(measurement);
  const overhead = containerOverhead(measurement);
  const inside = {
    ...context,
    remainingHeight: context.remainingHeight - overhead,
    pageHeight: context.pageHeight - overhead,
  };
  const splits = columns.map((column, index) => {
    const layout = measurement.children[index] ?? { top: 0, bottom: 0 };
    return splitColumn({ column, layout }, room, inside);
  });
  // A side holding only the empty paragraphs of an earlier split places nothing: splitting it off
  // would leave the same section for the next page, page after page.
  if (!splits.some((split) => holdsBlock(split.head))) return null;
  if (!splits.some((split) => holdsBlock(split.tail))) {
    const head = sectionPart(block, splits, 'head');
    return head.height < block.height ? { head: { ...head, node }, tail: [] } : null;
  }
  const tail = sectionPart(block, splits, 'tail');
  return {
    head: sectionPart(block, splits, 'head'),
    tail: [{ ...tail, breakBefore: true }],
  };
}
