// A slice of a paged document as a slice of its content. Pages are how a view shows a section: a
// slice cut across them holds page nodes, the headers and footers between them and the parts of
// split blocks, and pasted as it is it would add a page to a section, which holds one page of
// whole blocks (DOCE-PAGINATION-6.1). Such a slice is taken as the blocks its pages hold, joined.

import { Fragment, type Node as ProseMirrorNode, type ResolvedPos, Slice } from 'prosemirror-model';
import { FRAGMENT_RULES, type FragmentRules, joinFragments } from './fragments.js';

const SECTION = 'page_section';
const PAGE = 'page';
const CONTENT = 'page_content';

// Whether sections or pages hold more than one page side by side, as only a view's pages do.
function crossesPages(fragment: Fragment): boolean {
  const nodes = fragment.content;
  if (nodes.filter((node) => node.type.name === PAGE).length > 1) return true;
  return nodes.some((node) => node.type.name === SECTION && crossesPages(node.content));
}

// The blocks of every page's content under sections and pages, in order.
function contentBlocks(fragment: Fragment): ProseMirrorNode[] {
  return fragment.content.flatMap((node) => {
    const { name } = node.type;
    if (name === CONTENT) return node.children;
    return name === SECTION || name === PAGE ? contentBlocks(node.content) : [];
  });
}

// How far above its blocks a slice's edge starts when it runs through a page's content down to
// them; null when the edge is in a header, a footer or the footnotes, which the blocks leave out.
function depthToBlocks(fragment: Fragment, side: 'firstChild' | 'lastChild'): number | null {
  let depth = 1;
  for (let node = fragment[side]; node; node = node[side], depth += 1) {
    const { name } = node.type;
    if (name === CONTENT) return depth;
    if (name !== SECTION && name !== PAGE) return null;
  }
  return null;
}

/**
 * A slice that crosses pages as a slice of the blocks their content holds, the parts of a split
 * block joined, open as far into its first and last block as it was; any other slice as it is.
 */
export function joinSliceContent(slice: Slice, rules: FragmentRules = FRAGMENT_RULES): Slice {
  if (!crossesPages(slice.content)) return slice;
  const open = (side: 'firstChild' | 'lastChild', depth: number) => {
    const above = depthToBlocks(slice.content, side);
    return above === null ? 0 : Math.max(0, depth - above);
  };
  const blocks = joinFragments(contentBlocks(slice.content), rules);
  return new Slice(
    Fragment.fromArray(blocks),
    open('firstChild', slice.openStart),
    open('lastChild', slice.openEnd),
  );
}

// Slicing drops earlier list items but keeps the list's original start. Follow the open
// left edge and start each clipped ordered list at its first selected item's visible number.
function numberFirstItems(
  node: ProseMirrorNode,
  $from: ResolvedPos,
  depth: number,
): ProseMirrorNode {
  if (depth > $from.depth || $from.node(depth).type !== node.type) return node;
  const first = node.firstChild;
  const child = first && depth < $from.depth ? numberFirstItems(first, $from, depth + 1) : first;
  const content = child && child !== first ? node.content.replaceChild(0, child) : node.content;
  const skipped = node.type.name === 'ordered_list' ? $from.index(depth) : 0;
  if (!skipped) return node.copy(content);
  const order = Number($from.node(depth).attrs.order ?? 1) + skipped;
  return node.type.create({ ...node.attrs, order }, content, node.marks);
}

// A selection's slice starts at the document root. Apply the numbering before stripping
// wrappers so the same depths work both within a section and across several.
function numberSlice(slice: Slice, $from?: ResolvedPos): Slice {
  const first = slice.content.firstChild;
  if (!$from || !first || !slice.openStart) return slice;
  const numbered = numberFirstItems(first, $from, 1);
  return numbered === first
    ? slice
    : new Slice(slice.content.replaceChild(0, numbered), slice.openStart, slice.openEnd);
}

/** A selection with clipped list numbers restored and only the bodies kept across sections. */
export function copiedSectionSlice(
  selection: Slice,
  $from?: ResolvedPos,
  rules: FragmentRules = FRAGMENT_RULES,
): Slice {
  const slice = numberSlice(selection, $from);
  const { content } = slice;
  if (
    content.childCount < 2 ||
    content.firstChild?.type.name !== SECTION ||
    content.lastChild?.type.name !== SECTION
  )
    return slice;
  const start = depthToBlocks(content, 'firstChild');
  const end = depthToBlocks(content, 'lastChild');
  if (start === null || end === null || slice.openStart < start || slice.openEnd < end)
    return slice;
  // Join fragments within each section. Loose blocks between sections keep their own place.
  const blocks = content.content.flatMap((node) =>
    node.type.name === SECTION ? joinFragments(contentBlocks(node.content), rules) : [node],
  );
  return new Slice(Fragment.fromArray(blocks), slice.openStart - start, slice.openEnd - end);
}
