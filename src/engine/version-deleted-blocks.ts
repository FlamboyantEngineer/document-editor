// Where the blocks an older version held and a newer one lost show in the newer one: between its
// blocks, never inside one, each of its own kind. A deleted block goes with the outermost container
// it was alone in, such as its list item or its table row, and shows in the newer version where
// that container's own containers still are; the containers the newer version lost around it there
// go with it, so a deleted list item after its list shows in a list of its own.

import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from 'prosemirror-model';
import { isString } from '../utils/value-guards.js';
import type { VersionBlock } from './version-collect.js';

/** Deleted blocks as they show in the newer version: between its blocks, each of its own kind. */
export interface DeletedBlock {
  /**
   * Where they show: a position between the newer version's blocks, or inside a cell for a cell
   * merged away.
   */
  readonly pos: number;
  /**
   * What shows: the older version's blocks deleted there, in the containers the newer version
   * does not hold there, without their review marks.
   */
  readonly content: Fragment;
}

// The marks that record a review rather than what a deleted block held.
const REVIEW_MARKS = new Set([
  'comment_highlight',
  'insertion',
  'deletion',
  'format_change',
  'contributor',
]);

function withoutReview(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) return node.mark(node.marks.filter((mark) => !REVIEW_MARKS.has(mark.type.name)));
  if (!node.childCount) return node;
  const children: ProseMirrorNode[] = [];
  node.forEach((child) => children.push(withoutReview(child)));
  return node.copy(Fragment.from(children));
}

// A deleted block as it shows: without review marks, and, held with an empty caption (a code
// block's or a table's), with its caption turned off, as a deleted block shows no number and an
// empty caption would show nothing but its band.
function shownDeleted(node: ProseMirrorNode): ProseMirrorNode {
  const shown = withoutReview(node);
  if (shown.type.spec.unstored !== true) return shown;
  let empty = false;
  shown.forEach((child) => {
    if (!child.type.spec.attrs?.captionEnabled) empty ||= child.content.size === 0;
  });
  if (!empty) return shown;
  const children: ProseMirrorNode[] = [];
  shown.forEach((child) =>
    children.push(
      child.type.spec.attrs?.captionEnabled
        ? child.type.create({ ...child.attrs, captionEnabled: false }, child.content, child.marks)
        : child,
    ),
  );
  return shown.copy(Fragment.from(children));
}

const idOf = (node: ProseMirrorNode): string | null =>
  isString(node.attrs.dataId) ? node.attrs.dataId : null;

// Whether a newer container is an older one: of its type, with its element id.
const sameContainer = (older: ProseMirrorNode, newer: ProseMirrorNode) =>
  older.type.name === newer.type.name && idOf(older) === idOf(newer);

// The depth of the content area a position is in, where deleted blocks are placed from.
function contentDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if ($pos.node(depth).type.name === 'page_content') return depth;
  return 0;
}

/** The positions of the older version's blocks the newer one still holds, in order. */
type KeptPositions = readonly number[];

// Whether a range of the older version holds a block the newer version still holds.
function holdsKept(kept: KeptPositions, from: number, to: number): boolean {
  let low = 0;
  let high = kept.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((kept[middle] ?? 0) < from) low = middle + 1;
    else high = middle;
  }
  return low < kept.length && (kept[low] ?? 0) < to;
}

// The outermost node a deleted block was alone in, at most its content area's child: where it
// starts in the older version and its depth there.
function outermostDeleted(older: ProseMirrorNode, from: number, kept: KeptPositions) {
  const $at = older.resolve(from);
  for (let depth = contentDepth($at) + 1; depth <= $at.depth; depth += 1) {
    if (depth > 0 && !holdsKept(kept, $at.before(depth), $at.after(depth)))
      return { pos: $at.before(depth), depth };
  }
  return { pos: from, depth: $at.depth + 1 };
}

/** The newer version's blocks around deleted ones: the one before them and the one after. */
interface DeletionNeighbours {
  readonly before: VersionBlock | undefined;
  readonly after: VersionBlock | undefined;
}

// Where an older node at a depth shows beside a newer block: how many of its containers the newer
// block sits in too, and the position beside the newer block's container below them.
function besideBlock(
  newer: ProseMirrorNode,
  { $older, depth }: { $older: ResolvedPos; depth: number },
  { block, after }: { block: VersionBlock; after: boolean },
) {
  const part = after ? block.parts.at(-1) : block.parts[0];
  if (!part) return null;
  const $newer = newer.resolve(part.from);
  let matched = 0;
  const most = Math.min(depth - 1, $newer.depth);
  while (matched < most && sameContainer($older.node(matched + 1), $newer.node(matched + 1)))
    matched += 1;
  const edge = after ? part.to : part.from;
  if (matched === $newer.depth) return { matched, pos: edge, within: null };
  // The newer block's container below the matched ones, and where its content ends or starts.
  const within = {
    container: $newer.node(matched + 1),
    pos: after ? $newer.end(matched + 1) : $newer.start(matched + 1),
  };
  return { matched, pos: after ? $newer.after(matched + 1) : $newer.before(matched + 1), within };
}

const isCell = (node: ProseMirrorNode) =>
  node.type.spec.tableRole === 'cell' || node.type.spec.tableRole === 'header_cell';

// A deleted node placed in the newer version: beside the neighbour that keeps more of its
// containers, the next one when both keep as many, wrapped in those the newer one lost there; a
// cell's blocks inside the cell beside it in its row.
function placeDeleted(
  versions: { older: ProseMirrorNode; newer: ProseMirrorNode },
  outer: { pos: number; depth: number },
  neighbours: DeletionNeighbours,
): DeletedBlock | null {
  const $older = versions.older.resolve(outer.pos);
  const node = versions.older.nodeAt(outer.pos);
  if (!node) return null;
  const at = { $older, depth: outer.depth };
  const next =
    neighbours.after && besideBlock(versions.newer, at, { block: neighbours.after, after: false });
  const previous =
    neighbours.before && besideBlock(versions.newer, at, { block: neighbours.before, after: true });
  const place = previous && (!next || previous.matched > next.matched) ? previous : next;
  if (!place) return null;
  // A cell deleted from a row the newer version keeps, such as one merged away, has no column of
  // its own there: its blocks show inside the cell beside it, which took its place.
  if (
    isCell(node) &&
    place.matched === outer.depth - 1 &&
    place.within &&
    isCell(place.within.container)
  )
    return { pos: place.within.pos, content: withoutReview(node).content };
  let content = Fragment.from(shownDeleted(node));
  for (let depth = outer.depth - 1; depth > place.matched; depth -= 1)
    content = Fragment.from($older.node(depth).copy(content));
  return { pos: place.pos, content };
}

/**
 * Where each of a run of deleted blocks, in the older version's order, shows in the newer version,
 * by block: deleted blocks of one container show together, once.
 */
export function placeDeletedBlocks(
  versions: { older: ProseMirrorNode; newer: ProseMirrorNode },
  {
    deleted,
    kept,
    neighbours,
  }: {
    deleted: readonly VersionBlock[];
    kept: KeptPositions;
    neighbours: DeletionNeighbours;
  },
): Map<VersionBlock, DeletedBlock> {
  const placed = new Map<VersionBlock, DeletedBlock>();
  const byOuter = new Map<number, DeletedBlock | null>();
  for (const block of deleted) {
    const from = block.parts[0]?.from;
    if (from === undefined) continue;
    const outer = outermostDeleted(versions.older, from, kept);
    if (!byOuter.has(outer.pos)) byOuter.set(outer.pos, placeDeleted(versions, outer, neighbours));
    const shown = byOuter.get(outer.pos);
    if (shown) placed.set(block, shown);
  }
  return placed;
}
