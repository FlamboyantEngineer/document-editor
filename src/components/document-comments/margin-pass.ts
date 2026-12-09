// One pass of the margin's measure after a change of the layer's content (DOCE-COMMENTS-3.7): the
// anchors the change can have moved, read on the pages the browser draws and placed on the pages it
// skips (DOCE-COMMENTS-3.11).

import {
  type ContentChange,
  type createBlockHeights,
  pagesOf,
  selectionBlock,
  targetsIn,
  withMeasured,
} from './anchor-changes.js';
import { type AnchorPlaces, createSkippedPages } from './anchor-places.js';
import {
  type AnchorTarget,
  isSameRects,
  layerFrame,
  type LayerMeasurement,
  measureLayer,
  type Measurement,
  type MeasureOptions,
  measureSome,
} from './anchor-rects.js';

// Measures again what a change inside `blocks` can have moved: the anchors in them, or, once one of
// them changed its height (`heights`), the anchors on their pages, whose lines after it moved;
// everything when a page changed its height or a block is on no page. The blocks of pages the
// browser skips are not read, which would lay those pages out: their anchors are placed.
function measureChanged(
  layer: HTMLElement,
  {
    change,
    heights,
    found,
  }: {
    change: ContentChange;
    heights: ReturnType<typeof createBlockHeights>;
    found: LayerMeasurement;
  },
  { targets, options }: { targets: ReadonlyMap<string, AnchorTarget>; options: MeasureOptions },
): Measurement {
  const blocks = change === 'whole' ? [] : [...change];
  const pages = change === 'whole' ? null : pagesOf(blocks);
  if (!pages || heights.moved(pages)) {
    heights.clear();
    return measureLayer(layer, targets, options);
  }
  const toLayer = layerFrame(layer);
  const drawn = drawnOf(blocks, options.skipped);
  const around = heights.moved(drawn) ? pages : drawn;
  const boxes = around.map((each) => toLayer(each.getBoundingClientRect()));
  const moved = targetsIn({ blocks, boxes }, targets, found.rects);
  if (moved.size === 0) return { ...found, pending: new Set() };
  const again = measureSome(layer, moved, options);
  return { ...withMeasured(found, again, isSameRects), pending: again.pending };
}

// The blocks on pages the browser draws.
const drawnOf = (blocks: readonly (Element | null)[], skipped: (page: Element) => boolean) =>
  blocks.filter((block): block is Element => {
    const page = block?.closest('.pm-page');
    return page !== null && page !== undefined && !skipped(page);
  });

// The blocks whose heights the next change is compared with, and their pages: those drawn.
function toRecord(
  blocks: readonly (Element | null)[],
  skipped: (page: Element) => boolean,
): Element[] {
  const drawn = drawnOf(blocks, skipped);
  return [...drawn, ...(pagesOf(drawn) ?? [])];
}

/**
 * One pass's measure of what a change can have moved, with the blocks it read recorded for the
 * next change and the anchors it placed without knowing their place added to `pending`.
 */
export function measureDue(
  layer: HTMLElement,
  change: ContentChange,
  {
    found,
    heights,
    places,
    pending,
    gap,
    targets,
  }: {
    found: LayerMeasurement;
    heights: ReturnType<typeof createBlockHeights>;
    places: AnchorPlaces;
    pending: Set<string>;
    gap: number | undefined;
    targets: ReadonlyMap<string, AnchorTarget>;
  },
): LayerMeasurement {
  if (change === 'whole') places.keep(new Set(targets.keys()));
  const skipped = createSkippedPages();
  const options = { gap, places, skipped };
  const measured = measureChanged(layer, { change, heights, found }, { targets, options });
  for (const key of measured.rects.keys()) {
    if (measured.pending.has(key)) pending.add(key);
    else pending.delete(key);
  }
  const block = selectionBlock(layer);
  heights.record(toRecord(change === 'whole' ? [block] : [...change, block], skipped));
  return { rects: measured.rects, offsets: measured.offsets };
}
