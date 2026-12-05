// The rectangle lists a test draws an element's lines with, where jsdom draws none.

// A list of rectangles as `getClientRects` returns them.
class RectList extends Array<DOMRect> implements DOMRectList {
  item(index: number): DOMRect | null {
    return this[index] ?? null;
  }
}

/** The rectangles as the list `getClientRects` returns. */
export function rectList(...rects: readonly DOMRect[]): DOMRectList {
  const list = new RectList();
  list.push(...rects);
  return list;
}
