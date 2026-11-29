import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { planCodeSplit } from './code-split.js';
import { joinFragments } from './fragments.js';
import { layoutPages } from './page-layout.js';

const LINE = 10;
const OVERHEAD = 6;

describe('code splits', () => {
  it('DOCE-PAGINATION-3.3 lays out many continuations without scanning their remaining lines', () => {
    const rows = 4_096;
    const rowsPerPage = 32;
    const width = 8;
    const source = 'x'.repeat(rows * width);
    const node = documentSchema.node('code_block', null, [documentSchema.text(source)]);
    let reads = 0;
    const lines = Array.from({ length: rows }, (_, index) => ({
      get from() {
        reads += 1;
        return index * width;
      },
      get height() {
        reads += 1;
        return LINE;
      },
    }));
    const block = {
      node,
      height: rows * LINE + OVERHEAD,
      marginTop: 0,
      marginBottom: 0,
      measurement: {
        kind: 'text' as const,
        offset: 0,
        overhead: OVERHEAD,
        lines: { lines },
        measure(from: number, to: number) {
          const count = (to - from) / width;
          return { lines: count, height: count * LINE };
        },
      },
    };
    const height = rowsPerPage * LINE + OVERHEAD;
    const pages = layoutPages([block], { pageHeight: height });
    const parts = pages.flat();
    expect(pages).toHaveLength(rows / rowsPerPage);
    expect(parts.map((part) => part.height)).toEqual(Array(pages.length).fill(height));
    expect(parts.slice(1).every((part) => part.node.attrs.codeLineContinued === true)).toBe(true);
    expect(joinFragments(parts.map((part) => part.node))[0]?.textContent).toBe(source);
    expect(reads).toBeLessThan(20_000);
  });

  it('DOCE-PAGINATION-3.3 starts a part of a long code line only where a paragraph could start one', () => {
    // A comparison inserts words at offset 16 and 24: a line starting among them (`side`) or
    // inside one (`inWord`) cannot start a part, since a part boundary cannot divide them.
    const plan = (marked: { side?: number; inWord?: true }) =>
      planCodeSplit({
        text: 'x'.repeat(40),
        height: 5 * LINE + OVERHEAD,
        fitting: 3 * LINE + OVERHEAD,
        wrapAtStart: true,
        measurement: {
          kind: 'text' as const,
          offset: 0,
          overhead: OVERHEAD,
          lines: {
            lines: [0, 8, 16, 24, 32].map((from) => ({
              from,
              height: LINE,
              ...(from === 24 ? marked : {}),
            })),
          },
          measure: () => ({ lines: 5, height: 5 * LINE }),
        },
      });
    expect(plan({})).toMatchObject({ end: 24, next: 24, headHeight: 3 * LINE + OVERHEAD });
    for (const marked of [{ side: 0 }, { inWord: true as const }])
      expect(plan(marked)).toMatchObject({ end: 16, next: 16, headHeight: 2 * LINE + OVERHEAD });
  });

  it('DOCE-PAGINATION-3.3 preserves the order of legacy wrapped line measurements', () => {
    const lines = [0, 24, 8, 16, 32].map((from) => ({ from, height: LINE }));
    const plan = planCodeSplit({
      text: 'x'.repeat(24),
      height: 3 * LINE + OVERHEAD,
      fitting: 2 * LINE + OVERHEAD,
      wrapAtStart: true,
      measurement: {
        kind: 'text' as const,
        offset: 8,
        overhead: OVERHEAD,
        lines: { lines },
        measure: () => ({ lines: 3, height: 3 * LINE }),
      },
    });
    expect(plan).toEqual({ end: 8, next: 8, headHeight: 26, tailHeight: 16 });
  });
});
