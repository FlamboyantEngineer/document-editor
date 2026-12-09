// Where each anchor sits on its page, for the pages the browser skips (DOCE-COMMENTS-3.11): a page
// far from the viewport, under `content-visibility: auto`, is not laid out, and reading the boxes
// of an anchor on it lays the whole page out, about 1.5 ms a page. The margin measures only the
// anchors on the pages drawn, places the others from where they were last measured on their page,
// the page's own box being known without laying it out, and measures those it cannot place
// exactly a few at a time while the browser is idle.

import type { AnnotationRect } from '@flamboyantengineer/ui-components/annotation-layer';

// A page's content, which the browser skips with the page.
const PAGE_CONTENT = ':scope > .pm-page-content';

/**
 * Whether the browser skips drawing a page's content, so that reading a box inside it lays the
 * page out first. A browser that cannot tell draws every page.
 */
export function isSkippedPage(page: Element): boolean {
  const content = page.querySelector(PAGE_CONTENT);
  if (!content || !('checkVisibility' in content)) return false;
  return !content.checkVisibility({ contentVisibilityAuto: true });
}

/** A page's box, in the layer's coordinates. */
type PageBox = Pick<AnnotationRect, 'top' | 'left'>;

interface Place {
  readonly page: Element;
  // The anchor's rectangles from the page's top left corner.
  readonly rects: readonly AnnotationRect[];
  // When they were measured, against the changes below.
  readonly at: number;
}

const shift = (rects: readonly AnnotationRect[], by: PageBox, sign: 1 | -1) =>
  rects.map((rect) => ({
    ...rect,
    top: rect.top + sign * by.top,
    left: rect.left + sign * by.left,
  }));

/**
 * Where each anchor was last measured on its page, by annotation key, and which pages changed
 * since: an anchor on a page that kept its content keeps its place on it, wherever the page moved.
 */
export function createAnchorPlaces() {
  let clock = 0;
  let everything = 0;
  const changed = new WeakMap<Element, number>();
  const places = new Map<string, Place>();
  return {
    /**
     * Records that the content of these pages changed, or of every page (`all`, as a change of
     * the pages' width does), so the places on them are measured again.
     */
    touch(pages: Iterable<Element> | 'all') {
      clock += 1;
      if (pages === 'all') everything = clock;
      else for (const page of pages) changed.set(page, clock);
    },
    /** Records where an anchor measured on a page is, its rectangles in the layer's coordinates. */
    remember(
      key: string,
      { page, box, rects }: { page: Element; box: PageBox; rects: readonly AnnotationRect[] },
    ) {
      places.set(key, { page, rects: shift(rects, box, -1), at: clock });
    },
    /**
     * Where an anchor on a page that is not measured now is: from its place on that page, exact
     * while the page kept its content, else at the page's top until it is measured.
     */
    recall(key: string, page: Element, box: PageBox) {
      const place = places.get(key);
      if (place?.page !== page) {
        return { rects: [{ ...box, width: 0, height: 0 }], exact: false };
      }
      const exact = place.at >= everything && place.at >= (changed.get(page) ?? 0);
      return { rects: shift(place.rects, box, 1), exact };
    },
    /** Forgets the anchors no longer listed. */
    keep(keys: ReadonlySet<string>) {
      for (const key of places.keys()) if (!keys.has(key)) places.delete(key);
    },
  };
}

/** Where anchors sit on their pages, as `createAnchorPlaces` keeps them. */
export type AnchorPlaces = ReturnType<typeof createAnchorPlaces>;

/** Pages known to be skipped or drawn during one pass, each page asked about once. */
export function createSkippedPages(): (page: Element) => boolean {
  const known = new Map<Element, boolean>();
  return (page) => {
    let skipped = known.get(page);
    if (skipped === undefined) {
      skipped = isSkippedPage(page);
      known.set(page, skipped);
    }
    return skipped;
  };
}
