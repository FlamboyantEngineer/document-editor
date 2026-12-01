import { renderHook } from '@testing-library/react';
import type { EditorView } from 'prosemirror-view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useDocumentPlace } from './document-place.js';

// Resize observers the test calls back by hand.
let observed: (() => void)[] = [];
class TestResizeObserver {
  constructor(private readonly callback: () => void) {
    observed.push(() => this.callback());
  }
  observe() {}
  disconnect() {}
}
const resized = () => observed.forEach((callback) => callback());

const originalObserver = window.ResizeObserver;
beforeEach(() => {
  window.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
});
afterEach(() => {
  window.ResizeObserver = originalObserver;
  observed = [];
  document.body.replaceChildren();
});

/**
 * A document in an area `width` wide and 400 high, at `frame.top` on screen: two pages 600 by
 * 800 centred in content 1000 wide, all scaled by `frame.zoom`.
 */
function documentIn(width: number) {
  const frame = { top: 0, zoom: 1, width };
  const scroller = document.body.appendChild(document.createElement('div'));
  scroller.style.overflowY = 'auto';
  const offsets = { top: 0, left: 0 };
  const size = () => ({ height: 1600 * frame.zoom, width: 1000 * frame.zoom });
  Object.defineProperties(scroller, {
    clientHeight: { get: () => 400 },
    clientWidth: { get: () => frame.width },
    scrollWidth: { get: () => Math.max(size().width, frame.width) },
    scrollTop: {
      get: () => offsets.top,
      set: (value: number) => {
        offsets.top = Math.min(Math.max(value, 0), size().height - 400);
      },
    },
    scrollLeft: {
      get: () => offsets.left,
      set: (value: number) => {
        offsets.left = Math.min(Math.max(value, 0), Math.max(size().width - frame.width, 0));
      },
    },
  });
  scroller.getBoundingClientRect = () => new DOMRect(0, frame.top, frame.width, 400);
  const dom = scroller.appendChild(document.createElement('div'));
  dom.getBoundingClientRect = () =>
    new DOMRect(-offsets.left, frame.top - offsets.top, size().width, size().height);
  const section = dom.appendChild(document.createElement('div'));
  section.className = 'pm-section';
  for (const index of [0, 1]) {
    const page = section.appendChild(document.createElement('div'));
    page.className = 'pm-page';
    page.getBoundingClientRect = () =>
      new DOMRect(
        200 * frame.zoom - offsets.left,
        frame.top + 800 * index * frame.zoom - offsets.top,
        600 * frame.zoom,
        800 * frame.zoom,
      );
  }
  const view = { dom } as unknown as EditorView;
  return { view, scroller, frame };
}

describe("the reader's place", () => {
  it('DOCE-EDITOR-6.35 shows the page in view centred, or from its left edge in a narrow view', () => {
    const wide = documentIn(800);
    renderHook(() => useDocumentPlace(wide.view, 1));
    resized();
    // The page's middle, at 500, in the middle of the 800 shown.
    expect(wide.scroller.scrollLeft).toBe(100);
    document.body.replaceChildren();
    observed = [];
    const narrow = documentIn(400);
    renderHook(() => useDocumentPlace(narrow.view, 1));
    resized();
    expect(narrow.scroller.scrollLeft).toBe(200);
  });

  it('DOCE-EDITOR-6.35 DOCE-EDITOR-6.4 keeps the line in the middle of the view through a zoom step', () => {
    const { view, scroller, frame } = documentIn(800);
    const { rerender } = renderHook(({ zoom }) => useDocumentPlace(view, zoom), {
      initialProps: { zoom: 1 },
    });
    resized();
    scroller.scrollTop = 1000;
    scroller.dispatchEvent(new Event('scroll'));
    frame.zoom = 1.5;
    rerender({ zoom: 1.5 });
    // The middle line, 1200 down the document, is now 1800 down it.
    expect(scroller.scrollTop).toBe(1600);
    // The page, now 900 wide in the 800 shown, from its left edge.
    expect(scroller.scrollLeft).toBe(300);
  });

  it('DOCE-EDITOR-6.35 keeps the text still on screen as the area that scrolls it moves', () => {
    const { view, scroller, frame } = documentIn(800);
    renderHook(() => useDocumentPlace(view, 1));
    resized();
    scroller.scrollTop = 500;
    scroller.dispatchEvent(new Event('scroll'));
    frame.top = 33;
    resized();
    expect(scroller.scrollTop).toBe(533);
    frame.top = 0;
    resized();
    expect(scroller.scrollTop).toBe(500);
    // At the document's top, as it opens with the chrome settling, the top keeps showing.
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    frame.top = 24;
    resized();
    expect(scroller.scrollTop).toBe(0);
  });

  it('DOCE-EDITOR-6.35 leaves the pages where the reader scrolled them sideways', () => {
    const { view, scroller, frame } = documentIn(800);
    const { rerender } = renderHook(({ zoom }) => useDocumentPlace(view, zoom), {
      initialProps: { zoom: 1 },
    });
    resized();
    scroller.scrollLeft = 40;
    scroller.dispatchEvent(new Event('scroll'));
    frame.width = 700;
    resized();
    expect(scroller.scrollLeft).toBe(40);
    // A zoom step scales the sideways offset around the middle too: (40 + 350) * 2 - 350.
    frame.zoom = 2;
    rerender({ zoom: 2 });
    expect(scroller.scrollLeft).toBe(430);
  });
});
