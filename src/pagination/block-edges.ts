// The blocks whose margin meets an edge the layout engine lays out without it (DOCE-PAGINATION-2.2):
// a page's first and last block, every block of a header or footer, a column's first and last
// block, and inside each of them the blocks whose margin passes through to that edge, at any depth.
// The engine counts none of those margins (`measureStackedHeight`, `layRegionBlock`, `layColumn`), so the
// pages draw each such block marked with its edges (`data-edge`: `start`, `end` or both), which a
// stylesheet zeroes whatever other rule gives the block a margin. The pages' view, the viewer and
// print draw the same marks, from the pages' document.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { Decoration, DecorationSet } from 'prosemirror-view';
import { isInlineTextOnly } from '../engine/transaction-kind.js';
import { isString } from '../utils/value-guards.js';
import { getPageMetrics, isPaginationTransaction } from './layout-marks.js';

/** The attribute that names the edges a block's margins do not cross. */
export const EDGE_ATTRIBUTE = 'data-edge';

type Edge = 'start' | 'end';

// The blocks a child's margin passes through to their own edge, as the engine stacks them with no
// padding or border (`NO_BOX` in the layout engine's containers): a checklist item keeps its
// children's margins inside, as its content is a flex item.
const PASSING: ReadonlySet<string> = new Set([
  'bullet_list',
  'ordered_list',
  'blockquote',
  'script_block',
  'embed',
  'dynamic_template',
]);

function passesMargins(node: ProseMirrorNode): boolean {
  if (node.type.name === 'list_item') return node.attrs.checked === null;
  return PASSING.has(node.type.name);
}

// A child a margin passes over to the next one, as it takes no room: a continued item's hidden
// placeholder (DOCE-PAGINATION-4.3) or an empty template block.
function takesNoRoom(node: ProseMirrorNode): boolean {
  if (node.type.name === 'page_break' || node.attrs.continuationPlaceholder === true) return true;
  return node.type.name === 'dynamic_template' && node.childCount === 0;
}

interface Placed {
  readonly node: ProseMirrorNode;
  readonly pos: number;
}

/** A block marked at its edges. */
interface EdgeBlock extends Placed {
  /** The edges, as the attribute's value: `start`, `end` or `start end`. */
  readonly edges: string;
}

function children({ node, pos }: Placed): Placed[] {
  const placed: Placed[] = [];
  node.forEach((child, offset) => placed.push({ node: child, pos: pos + 1 + offset }));
  return placed;
}

// Each marked block by position, with the edges it is marked at.
type EdgeMarks = Map<number, { readonly node: ProseMirrorNode; readonly edges: Set<Edge> }>;

// A block and each first or last block inside it its margin passes through to.
function markChain(marks: EdgeMarks, block: Placed | undefined, edge: Edge) {
  let current = block;
  while (current) {
    const marked = marks.get(current.pos) ?? { node: current.node, edges: new Set<Edge>() };
    marked.edges.add(edge);
    marks.set(current.pos, marked);
    if (!passesMargins(current.node)) return;
    const inside = children(current);
    if (edge === 'end') inside.reverse();
    current = inside.find((child) => !takesNoRoom(child.node));
  }
}

// A page break ends its page as a marker that takes no room, so the block before it is the last
// one, as the engine stacks them (`measureStackedHeight`).
const isPageBreak = ({ node }: Placed) => node.type.name === 'page_break';

// The first and last block of a page's content or a column, the last before a page break.
function markEnds(marks: EdgeMarks, container: Placed) {
  const inside = children(container);
  markChain(marks, inside[0], 'start');
  const last = inside.at(-1);
  const ended = last && isPageBreak(last) && inside.length > 1 ? inside.at(-2) : last;
  markChain(marks, ended, 'end');
}

// A page's regions: its content's ends and its columns' ends, and both ends of every header and
// footer block.
function markPage(marks: EdgeMarks, page: Placed) {
  for (const region of children(page)) {
    const name = region.node.type.name;
    if (name === 'page_content') {
      markEnds(marks, region);
      const sections = children(region).filter(({ node }) => node.type.name === 'layout_section');
      for (const column of sections.flatMap(children)) markEnds(marks, column);
    } else if (name === 'page_header' || name === 'page_footer') {
      for (const block of children(region)) {
        markChain(marks, block, 'start');
        markChain(marks, block, 'end');
      }
    }
  }
}

/** The blocks of a pages' document marked at the edges their margins do not cross, by position. */
export function edgeBlocks(doc: ProseMirrorNode): EdgeBlock[] {
  const marks: EdgeMarks = new Map();
  doc.descendants((node, pos) => {
    if (node.type.name !== 'page') return node.type.name === 'page_section';
    markPage(marks, { node, pos });
    return false;
  });
  return [...marks].map(([pos, { node, edges }]) => ({
    node,
    pos,
    edges: (['start', 'end'] as const).filter((edge) => edges.has(edge)).join(' '),
  }));
}

/** The plugin that marks the blocks at the pages' edges. */
const blockEdgesKey = new PluginKey<DecorationSet>('block-edges');

// A nested figure cannot rely on max-height: 100% of the page content like a top-level figure.
export function fittedFigures(state: Pick<EditorState, 'doc'>) {
  const figures: { pos: number; height: number }[] = [];
  const fitting = new Map<string, number>();
  for (const page of getPageMetrics(state) ?? []) {
    for (const figure of page.fittedFigures ?? []) fitting.set(figure.id, figure.height);
  }
  if (!fitting.size) return figures;
  state.doc.descendants((node, pos) => {
    if (node.type.name !== 'figure') return !node.isTextblock;
    const id: unknown = node.attrs.dataId;
    const height = isString(id) ? fitting.get(id) : undefined;
    if (height !== undefined) figures.push({ pos, height });
    return false;
  });
  return figures;
}

function decorate(state: Pick<EditorState, 'doc'>): DecorationSet {
  const { doc } = state;
  const decorations = edgeBlocks(doc).map(({ node, pos, edges }) =>
    Decoration.node(pos, pos + node.nodeSize, { [EDGE_ATTRIBUTE]: edges }),
  );
  for (const { pos, height } of fittedFigures(state)) {
    const figure = doc.nodeAt(pos);
    if (figure)
      decorations.push(
        Decoration.node(pos, pos + figure.nodeSize, {
          style: `--de-figure-room: ${String(height)}px`,
        }),
      );
  }
  return DecorationSet.create(doc, decorations);
}

/** Marks the blocks whose margins meet an edge the layout lays out without them (DOCE-PAGINATION-2.2). */
export function createBlockEdges(): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: blockEdgesKey,
    state: {
      init: (_config, state) => decorate(state),
      // Typing moves no block to or from an edge, off the keystroke's path (DOCE-EDITING-3.4).
      apply(tr, set) {
        if (isPaginationTransaction(tr)) return decorate(tr);
        if (!tr.docChanged) return set;
        return isInlineTextOnly(tr) ? set.map(tr.mapping, tr.doc) : decorate(tr);
      },
    },
    props: { decorations: (state) => blockEdgesKey.getState(state) ?? null },
  });
}
