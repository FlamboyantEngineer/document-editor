// Reading where each page's regions end (DOCE-LABS-8.14): a page's header, content, footnote area
// and footer stack down its sheet inside the sheet's margins, none drawn over the one above it, and
// the last ends at or above the bottom margin. A region the browser drew taller than planned pushes
// the regions below it, so a page drawn past its bottom margin shows as its last region's end. A
// page whose content is a single block may be taller than its sheet by design, as a figure taller
// than a page is (DOCE-PAGINATION-5.9): its block's planned height is the block geometry's to check.
// Lengths are unscaled CSS pixels, so the zoom does not matter.

import type { Page } from '@playwright/test';
import { GEOMETRY_TOLERANCE } from './block-geometry.js';

/** One page whose regions overlap or reach past its bottom margin. */
export interface PageEndMismatch {
  /** The page, counted from 0. */
  readonly page: number;
  /** `past`: the regions end below the bottom margin; `overlap`: a region starts above the one before it ends. */
  readonly kind: 'past' | 'overlap';
  /** The region that ends past the margin or starts too high, as its hook class. */
  readonly region: string;
  /** How far, in CSS pixels, rounded to 0.01. */
  readonly by: number;
}

/** Every page of the editor whose regions overlap or end past its bottom margin. It runs in the page. */
export function readPageEnds(page: Page): Promise<PageEndMismatch[]> {
  // Half a pixel, as the other geometry readers allow at a page's scale.
  return page.evaluate(({ slack: allowed, hundredths }) => {
    const round = (value: number) => Math.round(value * hundredths) / hundredths;
    // Change bars, overlays and the like are drawn beside what they mark, not in its stack.
    const besides = new Set(['absolute', 'fixed']);
    const stacked = (element: Element) =>
      !besides.has(getComputedStyle(element).position) &&
      element.getBoundingClientRect().height > 0;
    const found: PageEndMismatch[] = [];
    const pages = document.querySelectorAll<HTMLElement>(
      ':not(.de-document-viewer) > .de-document-editor__content .pm-page',
    );
    pages.forEach((sheet, index) => {
      const content = sheet.querySelector<HTMLElement>(':scope > .pm-page-content');
      if (!content) return;
      const scale =
        content.offsetWidth > 0 ? content.getBoundingClientRect().width / content.offsetWidth : 1;
      const box = sheet.getBoundingClientRect();
      const style = getComputedStyle(sheet);
      const top = box.top + Number.parseFloat(style.paddingTop) * scale;
      const bottom = box.bottom - Number.parseFloat(style.paddingBottom) * scale;
      const alone = [...content.children].filter(stacked).length === 1;
      let end = top;
      let last = '';
      for (const region of sheet.children) {
        if (!stacked(region)) continue;
        const rect = region.getBoundingClientRect();
        const name = [...region.classList].find((each) => each.startsWith('pm-page-')) ?? '';
        const over = (end - rect.top) / scale;
        if (over > allowed)
          found.push({ page: index, kind: 'overlap', region: name, by: round(over) });
        end = Math.max(end, rect.bottom);
        last = name;
      }
      const past = (end - bottom) / scale;
      if (past > allowed && !alone)
        found.push({ page: index, kind: 'past', region: last, by: round(past) });
    });
    return found;
  }, GEOMETRY_TOLERANCE);
}
