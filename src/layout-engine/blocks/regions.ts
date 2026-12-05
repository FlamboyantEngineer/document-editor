// A page's header, footer and footnote area: a header or footer is its blocks without margins, at
// least the template's height and at most a third of the page's text height, what is beyond that
// cut off, apart from the content by its spacing; the footnote area is its
// entries under the separator, the template's spacing apart (DOCE-PAGINATION-10.6).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { ChildLayout, LayoutBlock } from '../../model/index.js';
import type { BlockContext } from './context.js';
import { stackBoxes } from './stack.js';
import { layTextBlock } from './text-blocks.js';
import type { EntryLayout, RegionGeometry } from './types.js';

type Lay = (node: ProseMirrorNode) => ReturnType<typeof layTextBlock>;

// A region's blocks stacked, before they are placed.
interface Stacked {
  readonly blocks: LayoutBlock[];
}

function stackedRegion(region: ProseMirrorNode, lay: Lay): Stacked | RegionGeometry {
  const blocks: LayoutBlock[] = [];
  for (let index = 0; index < region.childCount; index += 1) {
    const result = lay(region.child(index));
    if (!result.ok) return result;
    blocks.push({ ...result.block, marginTop: 0, marginBottom: 0 });
  }
  return { blocks };
}

const isGeometry = (value: Stacked | RegionGeometry): value is RegionGeometry => 'ok' in value;

const EMPTY: RegionGeometry = { ok: true, height: 0, gap: 0, children: [] };

/** A page header's or footer's height and the space between it and the content. */
export function layHeaderOrFooter(
  context: BlockContext,
  region: ProseMirrorNode,
  lay: Lay,
): RegionGeometry {
  if (!region.childCount) return EMPTY;
  const stacked = stackedRegion(region, lay);
  if (isGeometry(stacked)) return stacked;
  const { children, span } = stackBoxes(stacked.blocks);
  const own = region.type.name === 'page_header' ? context.metrics.header : context.metrics.footer;
  const height = Math.max(own.minHeight, Math.min(span, own.maxHeight));
  const geometry = { ok: true, height, gap: own.gap, children } as const;
  return span > height ? { ...geometry, clipped: true } : geometry;
}

/**
 * A page's footnote area: its entries under the separator, the template's spacing apart, each laid
 * out through `entry`, which may give back one laid out before.
 */
export function layFootnoteArea(
  context: BlockContext,
  area: ProseMirrorNode,
  entry: EntryLayout = (_node, lay) => lay(),
): RegionGeometry {
  if (!area.childCount) return EMPTY;
  const { separator, spacing, entrySpacing } = context.metrics.footnotes;
  const stacked = stackedRegion(area, (node) =>
    entry(node, () => layTextBlock({ ...context, parent: 'other' }, node)),
  );
  if (isGeometry(stacked)) return stacked;
  const children: ChildLayout[] = [];
  let bottom = 0;
  for (const block of stacked.blocks) {
    const top = children.length ? bottom + entrySpacing : 0;
    bottom = top + block.height;
    children.push({ top, bottom, measurement: block.measurement });
  }
  return {
    ok: true,
    height: separator + spacing + bottom,
    gap: 0,
    children,
  };
}
