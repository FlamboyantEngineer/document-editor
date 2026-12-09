import { afterEach, describe, expect, it } from 'vitest';
import { pagesTouched } from './anchor-changes.js';
import { createAnchorPlaces, createSkippedPages, isSkippedPage } from './anchor-places.js';
import { type AnchorTarget, measureLayer } from './anchor-rects.js';

// Two pages, each holding one thread's anchor, the second far down the document.
function layer() {
  const root = document.createElement('div');
  root.innerHTML = `
    <div class="pm-page" id="near"><div class="pm-page-content">
      <p>Alpha <mark data-comment-id="t1">beta</mark></p>
    </div></div>
    <div class="pm-page" id="far"><div class="pm-page-content">
      <p>Gamma <mark data-comment-id="t2">delta</mark></p>
    </div></div>`;
  document.body.append(root);
  return root;
}

const byId = (root: Element, id: string) => {
  const found = root.querySelector(`#${id}`);
  if (!found) throw new Error(`No #${id}`);
  return found;
};

// The boxes an element's lines take, as a browser lists them.
class Rects extends Array<DOMRect> implements DOMRectList {
  item(index: number): DOMRect | null {
    return this[index] ?? null;
  }
}

// Has jsdom, which lays nothing out, give an element a box, as a browser would.
function giveBox(element: Element, box: { top: number; left?: number; height?: number }) {
  const rect = new DOMRect(box.left ?? 0, box.top, 100, box.height ?? 20);
  element.getBoundingClientRect = () => rect;
  element.getClientRects = () => {
    const rects = new Rects();
    rects.push(rect);
    return rects;
  };
}

// Has a page skip its content, as `content-visibility: auto` does far from the viewport, and
// counts the reads of its anchor's boxes, each of which would lay the page out.
function skip(page: Element, skipped: { value: boolean }) {
  const content = page.querySelector('.pm-page-content');
  if (!content) throw new Error('No content');
  content.checkVisibility = () => !skipped.value;
  const mark = page.querySelector('mark');
  const reads = { count: 0 };
  const read = mark?.getClientRects.bind(mark);
  if (mark && read) {
    mark.getClientRects = () => {
      reads.count += 1;
      return read();
    };
  }
  return reads;
}

const TARGETS = new Map<string, AnchorTarget>([
  ['t1', { kind: 'comment', id: 't1' }],
  ['t2', { kind: 'comment', id: 't2' }],
]);

afterEach(() => {
  document.body.replaceChildren();
});

describe('anchors on pages the browser skips', () => {
  it('DOCE-COMMENTS-3.11 tells a skipped page from a drawn one, each page asked once', () => {
    const root = layer();
    const far = byId(root, 'far');
    const skipped = { value: true };
    skip(far, skipped);
    expect(isSkippedPage(byId(root, 'near'))).toBe(false);
    expect(isSkippedPage(far)).toBe(true);
    const pass = createSkippedPages();
    expect(pass(far)).toBe(true);
    skipped.value = false;
    expect(pass(far)).toBe(true);
    expect(isSkippedPage(far)).toBe(false);
  });

  it('DOCE-COMMENTS-3.11 places an anchor on a skipped page without reading its boxes', () => {
    const root = layer();
    const near = byId(root, 'near');
    const far = byId(root, 'far');
    giveBox(near, { top: 0, height: 1000 });
    giveBox(far, { top: 1000, height: 1000 });
    giveBox(near.querySelector('mark') ?? near, { top: 100 });
    giveBox(far.querySelector('mark') ?? far, { top: 1300 });
    const skipped = { value: false };
    const reads = skip(far, skipped);
    const places = createAnchorPlaces();
    // Drawn, the far anchor is measured, and its place on its page remembered.
    const drawn = measureLayer(root, TARGETS, { places, skipped: createSkippedPages() });
    expect(drawn.rects.get('t2')?.[0]?.top).toBe(1300);
    expect(drawn.pending).toEqual(new Set());
    expect(reads.count).toBe(1);
    // A page added above moves the far page down; skipped now, its anchor moves with it, unread.
    skipped.value = true;
    giveBox(far, { top: 2000, height: 1000 });
    const moved = measureLayer(root, TARGETS, { places, skipped: createSkippedPages() });
    expect(moved.rects.get('t2')?.[0]?.top).toBe(2300);
    expect(moved.rects.get('t1')?.[0]?.top).toBe(100);
    expect(moved.pending).toEqual(new Set());
    expect(reads.count).toBe(1);
  });

  it('DOCE-COMMENTS-3.11 leaves an anchor pending when its skipped page changed or is new', () => {
    const root = layer();
    const far = byId(root, 'far');
    const near = byId(root, 'near');
    giveBox(near.querySelector('mark') ?? near, { top: 100 });
    giveBox(far, { top: 1000, height: 1000 });
    giveBox(far.querySelector('mark') ?? far, { top: 1300 });
    const skipped = { value: true };
    const reads = skip(far, skipped);
    const places = createAnchorPlaces();
    // Never measured: at the top of its page until it is.
    const first = measureLayer(root, TARGETS, { places, skipped: createSkippedPages() });
    expect(first.rects.get('t2')).toEqual([{ top: 1000, left: 0, width: 0, height: 0 }]);
    expect(first.pending).toEqual(new Set(['t2']));
    // Measured while idle, it is placed exactly; until the page's content changes.
    measureLayer(root, TARGETS, { places, skipped: () => false });
    expect(reads.count).toBe(1);
    expect(measureLayer(root, TARGETS, { places, skipped: createSkippedPages() }).pending).toEqual(
      new Set(),
    );
    const observer = new MutationObserver(() => undefined);
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    far.querySelector('p')?.append(' more');
    const touched = pagesTouched(observer.takeRecords());
    observer.disconnect();
    expect(touched).toEqual(new Set([far]));
    places.touch(touched);
    const changed = measureLayer(root, TARGETS, { places, skipped: createSkippedPages() });
    expect(changed.rects.get('t2')?.[0]?.top).toBe(1300);
    expect(changed.pending).toEqual(new Set(['t2']));
    // A change of width moves every page's lines.
    measureLayer(root, TARGETS, { places, skipped: () => false });
    places.touch('all');
    expect(measureLayer(root, TARGETS, { places, skipped: createSkippedPages() }).pending).toEqual(
      new Set(['t2']),
    );
    expect(reads.count).toBe(2);
  });
});
