// Reading the block geometry the pages draw against the one they were laid out with
// (DOCE-LABS-8.10): with the regression lab's `debug` query, each top-level block of a page carries
// its planned height and top (`data-debug-height`, `data-debug-top`) and each page its room
// (`data-debug-used` plus `data-debug-free`). The reader compares each block's drawn box with its
// plan, the gap before it with the planned gap, the margin the last block draws below it with none,
// and the lowest drawn bottom with the page's room. The pages draw each block on the engine's lines
// at the lines' planned height (`--de-lines-height`, DOCE-PAGINATION-10.10), so the reader also lays
// each such block, nested ones too, out without it and compares the height its lines take by
// themselves with the plan: a line the browser draws taller than planned is not hidden by it.
// Lengths are unscaled CSS pixels, so the zoom does not matter.

import type { Page } from '@playwright/test';

/**
 * What differs: a block's height, the gap above it, the margin a page's last block draws below it
 * (planned as none, DOCE-PAGINATION-2.2), a page's content reaching past its room, or the height a
 * block's lines take drawn by themselves (`lines`).
 */
export type GeometryKind = 'height' | 'gap' | 'end' | 'overflow' | 'lines';

/** One place where the drawn geometry is not the planned one. */
export interface GeometryMismatch {
  /** The page, counted from 0. */
  readonly page: number;
  /**
   * The block, as `type n#part`: its node type, the how-manieth top-level block of that type it is
   * in the document (from 1, a split block counted once) and its split part; `page` for an
   * overflow.
   */
  readonly block: string;
  readonly kind: GeometryKind;
  readonly planned: number;
  readonly drawn: number;
  /** Whether the block holds an image that never loaded. */
  readonly brokenImage?: boolean;
}

/**
 * How far a drawn length may differ from its plan: half a pixel, and one layout unit (1/64 px) for
 * every 20 px, as Chromium rounds each line box to layout units; lengths are reported to hundredths.
 */
export const GEOMETRY_TOLERANCE = { slack: 0.5, pixelsPerUnit: 1280, hundredths: 100 } as const;

/** The pages' geometry against their plan, in the order drawn. It runs in the page. */
export function readBlockGeometry(page: Page): Promise<GeometryMismatch[]> {
  return page.evaluate(({ slack, pixelsPerUnit, hundredths }) => {
    const allowed = (length: number) => slack + Math.abs(length) / pixelsPerUnit;
    const round = (value: number) => Math.round(value * hundredths) / hundredths;
    // The margin a block draws below it, its last children's passed through as the browser
    // collapses them: through a block box with no padding or border at its end that is no flow root.
    const endMargin = (element: Element): number => {
      const style = getComputedStyle(element);
      const own = Number.parseFloat(style.marginBlockEnd) || 0;
      const open =
        ['block', 'list-item'].includes(style.display) &&
        style.overflowY === 'visible' &&
        (Number.parseFloat(style.paddingBlockEnd) || 0) === 0 &&
        (Number.parseFloat(style.borderBlockEndWidth) || 0) === 0;
      const last = [...element.children]
        .reverse()
        .find((child) => getComputedStyle(child).display !== 'none');
      return open && last ? Math.max(own, endMargin(last)) : own;
    };
    const PAGES = ':not(.de-document-viewer) > .de-document-editor__content .pm-page';
    const found: GeometryMismatch[] = [];
    // Each block drawn at its lines' planned height, laid out without it: its lines' own height.
    // A line grown by an image, math or another font takes the fonts' ascents and descents
    // rounded to whole device pixels, so away from one device pixel per CSS pixel each line may
    // differ from its plan by a device pixel above its baseline and one below; at one, by nothing
    // beyond the slack.
    const unpinned = document.createElement('style');
    unpinned.textContent = '.de-forced-lines[data-lines] { block-size: auto !important; }';
    document.head.append(unpinned);
    document
      .querySelectorAll<HTMLElement>(`${PAGES} .de-forced-lines[data-lines]`)
      .forEach((element) => {
        const planned = Number.parseFloat(element.style.getPropertyValue('--de-lines-height'));
        if (!Number.isFinite(planned)) return;
        const style = getComputedStyle(element);
        const scale = element.currentCSSZoom;
        const edges = [
          'paddingTop',
          'paddingBottom',
          'borderTopWidth',
          'borderBottomWidth',
        ] as const;
        const inner = edges.reduce((sum, edge) => sum + (Number.parseFloat(style[edge]) || 0), 0);
        const drawn = element.getBoundingClientRect().height / scale - inner;
        const device = scale * window.devicePixelRatio;
        const rounding =
          Math.abs(device - 1) < 0.001 ? 0 : (2 * Number(element.dataset.lines)) / device;
        if (Math.abs(drawn - planned) <= allowed(planned) + rounding) return;
        const pageOf = element.closest('.pm-page');
        const pages = [...document.querySelectorAll(PAGES)];
        found.push({
          page: pageOf ? pages.indexOf(pageOf) : -1,
          block: `${element.dataset.id ?? element.tagName.toLowerCase()}#${element.dataset.splitPartIndex ?? '0'}`,
          kind: 'lines',
          planned: round(planned),
          drawn: round(drawn),
        });
      });
    unpinned.remove();
    const counts = new Map<string, number>();
    const pages = document.querySelectorAll<HTMLElement>(PAGES);
    pages.forEach((sheet, index) => {
      const content = sheet.querySelector<HTMLElement>(':scope > .pm-page-content');
      if (!content || !sheet.dataset.debugUsed) return;
      const box = content.getBoundingClientRect();
      // A fractional page width rounds in offsetWidth and would scale every measured height.
      const scale = content.currentCSSZoom;
      const room = Number(sheet.dataset.debugUsed) + Number(sheet.dataset.debugFree);
      let plannedBottom = 0;
      let drawnBottom = 0;
      let lowest = 0;
      let blocks = 0;
      let last: { readonly element: HTMLElement; readonly block: string } | null = null;
      for (const element of content.querySelectorAll<HTMLElement>(':scope > [data-debug-height]')) {
        const type = element.dataset.debugType ?? '';
        const part = Number(element.dataset.splitPartIndex ?? 0);
        if (part === 0) counts.set(type, (counts.get(type) ?? 0) + 1);
        const block = `${type} ${String(counts.get(type) ?? 1)}#${String(part)}`;
        const rect = element.getBoundingClientRect();
        const height = Number(element.dataset.debugHeight);
        const top = Number(element.dataset.debugTop);
        const drawnHeight = rect.height / scale;
        const drawnTop = (rect.top - box.top) / scale;
        // The last block's margin below it is planned as none, unless it has no height: the plan
        // counts the margin above a block of no height, such as a page break, as a gap.
        last = height < 0.5 ? null : { element, block };
        // A block with no height, such as an empty template block whose margins collapse through
        // it, has no top of its own to check: the next block's gap is read from the block before.
        if (height < 0.5 && drawnHeight < 0.5) continue;
        const gap = top - plannedBottom;
        const drawnGap = drawnTop - drawnBottom;
        const wrongHeight = Math.abs(drawnHeight - height) > allowed(height);
        const wrongGap = Math.abs(drawnGap - gap) > allowed(0);
        if (wrongHeight || wrongGap) {
          const brokenImage = Array.from(
            element.querySelectorAll<HTMLImageElement>('img:not(.ProseMirror-separator)'),
          ).some((image) => image.complete && image.naturalWidth === 0);
          if (wrongHeight)
            found.push({
              page: index,
              block,
              kind: 'height',
              planned: round(height),
              drawn: round(drawnHeight),
              brokenImage,
            });
          if (wrongGap)
            found.push({
              page: index,
              block,
              kind: 'gap',
              planned: round(gap),
              drawn: round(drawnGap),
              brokenImage,
            });
        }
        plannedBottom = top + height;
        drawnBottom = drawnTop + drawnHeight;
        lowest = Math.max(lowest, drawnBottom);
        blocks += 1;
      }
      const end = last ? endMargin(last.element) : 0;
      if (last && end > allowed(0))
        found.push({ page: index, block: last.block, kind: 'end', planned: 0, drawn: round(end) });
      // A page holding a single block taller than the page overflows by design (DOCE-PAGINATION-5.9).
      if (blocks > 1 && lowest - room > 1)
        found.push({
          page: index,
          block: 'page',
          kind: 'overflow',
          planned: round(room),
          drawn: round(lowest),
        });
    });
    return found;
  }, GEOMETRY_TOLERANCE);
}

/** The pages whose content the browser drew past their room, by index. */
export async function overflowingPages(page: Page): Promise<number[]> {
  const found = await readBlockGeometry(page);
  return found.filter((each) => each.kind === 'overflow').map((each) => each.page);
}
