// The layout and input APIs the editor engine calls and jsdom does not implement: input events'
// target ranges, hit testing and range geometry (every rect is empty).

import { beforeAll } from 'vitest';

function emptyRect(): DOMRect {
  return new DOMRect(0, 0, 0, 0);
}

/** Fills in the browser APIs a rendered editor needs for the tests of one file. */
export function installEditorDom(): void {
  beforeAll(() => {
    if (!('getTargetRanges' in InputEvent.prototype))
      Object.assign(InputEvent.prototype, { getTargetRanges: () => [] });
    if (!('elementFromPoint' in Document.prototype))
      Object.assign(Document.prototype, { elementFromPoint: () => document.body });
    if (!('getClientRects' in Range.prototype))
      Object.assign(Range.prototype, {
        getClientRects: () => Object.assign([emptyRect()], { item: () => emptyRect() }),
      });
    if (!('getBoundingClientRect' in Range.prototype))
      Object.assign(Range.prototype, { getBoundingClientRect: emptyRect });
  });
}
