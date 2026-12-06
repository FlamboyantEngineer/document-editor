// Reading the rooms of a page's header, footer and footnote area the pages draw against the ones
// they were laid out with (DOCE-LABS-8.13): with the regression lab's `debug` query, each page
// carries its header's and footer's planned room with the spacing to the content
// (`data-debug-header`, `data-debug-footer`) and its footnote area's (`data-debug-footnotes`).
// Lengths are unscaled CSS pixels, so the zoom does not matter.

import type { Page } from '@playwright/test';
import { GEOMETRY_TOLERANCE } from './block-geometry.js';

/** A page region the engine plans a room for. */
export type RegionKind = 'header' | 'footer' | 'footnotes';

/** One page region drawn with another room than its plan. */
export interface RegionMismatch {
  /** The page, counted from 0. */
  readonly page: number;
  readonly region: RegionKind;
  readonly planned: number;
  readonly drawn: number;
}

/** Every page's header, footer and footnote area against their planned rooms. It runs in the page. */
export function readRegionGeometry(page: Page): Promise<RegionMismatch[]> {
  // Half a pixel, and one layout unit (1/64 px) for every 20 px, as block geometry allows.
  return page.evaluate(({ slack, pixelsPerUnit, hundredths }) => {
    const allowed = (length: number) => slack + Math.abs(length) / pixelsPerUnit;
    const round = (value: number) => Math.round(value * hundredths) / hundredths;
    const found: RegionMismatch[] = [];
    const pages = document.querySelectorAll<HTMLElement>(
      ':not(.de-document-viewer) > .de-document-editor__content .pm-page',
    );
    pages.forEach((sheet, index) => {
      const content = sheet.querySelector<HTMLElement>(':scope > .pm-page-content');
      if (!content || sheet.dataset.debugFootnotes === undefined) return;
      const scale =
        content.offsetWidth > 0 ? content.getBoundingClientRect().width / content.offsetWidth : 1;
      // A region's box and the margin that parts it from the content, in CSS pixels.
      const drawnRoom = (selector: string, side: 'marginBottom' | 'marginTop') => {
        const region = sheet.querySelector<HTMLElement>(`:scope > ${selector}`);
        if (!region) return 0;
        const style = getComputedStyle(region);
        if (style.display === 'none') return 0;
        return region.getBoundingClientRect().height / scale + Number.parseFloat(style[side]);
      };
      const rooms: [RegionKind, number, number][] = [
        [
          'header',
          Number(sheet.dataset.debugHeader ?? 0),
          drawnRoom('.pm-page-header', 'marginBottom'),
        ],
        [
          'footer',
          Number(sheet.dataset.debugFooter ?? 0),
          drawnRoom('.pm-page-footer', 'marginTop'),
        ],
        [
          'footnotes',
          Number(sheet.dataset.debugFootnotes ?? 0),
          drawnRoom('.pm-page-footnotes', 'marginTop'),
        ],
      ];
      for (const [region, planned, drawn] of rooms) {
        if (Math.abs(drawn - planned) > allowed(planned))
          found.push({ page: index, region, planned: round(planned), drawn: round(drawn) });
      }
    });
    return found;
  }, GEOMETRY_TOLERANCE);
}
