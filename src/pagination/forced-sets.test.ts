import { describe, expect, it } from 'vitest';
import type { TextLine } from '../layout-engine/line-table.js';
import { blockAttrs } from './forced-sets.js';
import type { DrawnLines } from './text-engine-types.js';

const line = (from: number, to: number, top: number, height: number): TextLine => ({
  from,
  to,
  width: 80,
  left: 0,
  top,
  height,
  end: to === 9 ? 'end' : 'wrap',
});

// Two lines, the second grown by an image: 18 and 55.65625 px tall.
const table: DrawnLines = {
  width: 200,
  lines: [line(0, 4, 0, 18), line(4, 9, 18, 55.65625)],
  height: 73.65625,
  overhead: 0,
  justify: false,
};

describe('blockAttrs', () => {
  it('DOCE-PAGINATION-10.10 gives a forced block its lines and their planned height, exact to the layout unit', () => {
    expect(blockAttrs(table, { dir: 'ltr' })).toEqual({
      class: 'de-forced-lines',
      'data-lines': '2',
      dir: 'ltr',
      style: '--de-lines-height: 73.65625px',
    });
  });

  it('DOCE-PAGINATION-10.10 keeps the first line indent of a block drawn after its number beside the height', () => {
    const indented = {
      ...table,
      lines: [{ ...line(0, 4, 0, 18), left: 12 }, line(4, 9, 18, 55.65625)],
    };
    const attrs = blockAttrs(indented, { prefix: '1.2 ', dir: 'ltr' });
    expect(attrs['data-number']).toBe('1.2 ');
    expect(attrs.style).toBe('--de-first-indent: 12.000px; --de-lines-height: 73.65625px');
  });

  it("DOCE-PAGINATION-10.10 leaves a code block's height to its view, which draws a gutter beside its lines", () => {
    expect(blockAttrs(table, { dir: 'ltr', ownLines: false })).toEqual({
      class: 'de-forced-lines',
      'data-lines': '2',
      dir: 'ltr',
    });
  });
});
