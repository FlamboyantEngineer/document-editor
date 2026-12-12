// What a layout reads from each page it lays out: how much of its content height its blocks take,
// where each starts, and the room its header, footer and footnotes take (`onPage`).

import { type LayoutBlock, measureStackedHeight } from '../model/index.js';
import type { FittedFigure } from '../model/pagination/page-layout.js';
import type { Writable } from '../utils/writable.js';

/** A page as it was laid out: how much of its content height its blocks take. */
export interface PageMetric {
  /** The height its blocks take, facing margins collapsed, in unscaled CSS pixels. */
  readonly used: number;
  /** The height its blocks would take with every margin between them counted, none collapsed. */
  readonly stacked: number;
  /** The height it has for its blocks, beside its header, footer and footnotes. */
  readonly available: number;
  /** The height of each of its blocks, in order, without their margins. */
  readonly blocks: readonly number[];
  /** Where each of its blocks starts below the top of its content, in order. */
  readonly tops: readonly number[];
  /** The room its header and its footer take, with their margins. */
  readonly header: number;
  readonly footer: number;
  /** The room its footnote area takes. */
  readonly footnotes: number;
  /** A block or indivisible note exceeded the space on this sheet. */
  readonly overflow?: boolean;
  /** The actual room left for figures inside containers on this sheet. */
  readonly fittedFigures?: readonly FittedFigure[];
}

// Where each block starts below the top of the content, facing margins collapsed.
function blockTops(page: readonly LayoutBlock[]): number[] {
  let top = 0;
  return page.map((block, index) => {
    const previous = index > 0 ? page[index - 1] : undefined;
    if (previous && block.node.type.name !== 'page_break')
      top += Math.max(previous.marginBottom, block.marginTop, 0);
    const at = top;
    top += Math.max(0, block.height);
    return at;
  });
}

// The height blocks take with every margin between them counted.
function stackedWithMargins(page: readonly LayoutBlock[]): number {
  return page.reduce(
    (sum, block, index) =>
      sum +
      Math.max(0, block.height) +
      (index > 0 ? Math.max(0, block.marginTop) : 0) +
      (index < page.length - 1 ? Math.max(0, block.marginBottom) : 0),
    0,
  );
}

/** A page's metric, from its blocks and the room it has beside its header, footer and footnotes. */
export function pageMetric(
  page: readonly LayoutBlock[],
  room: Pick<PageMetric, 'available' | 'header' | 'footer' | 'footnotes'>,
): PageMetric {
  const used = measureStackedHeight(page);
  const figures = page.flatMap((block) => block.fittedFigures ?? []);
  const metric: Writable<PageMetric> = {
    used,
    stacked: stackedWithMargins(page),
    blocks: page.map((block) => block.height),
    tops: blockTops(page),
    ...room,
  };
  if (used > Math.round(room.available * 1000) / 1000) metric.overflow = true;
  if (figures.length) metric.fittedFigures = figures;
  return metric;
}
