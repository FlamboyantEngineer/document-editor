// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { katexTree } from '../../../test/math-layouts.js';
import { createMathJaxLayouter, MATH_LOAD_TIMEOUT, MATHJAX_LOADS } from './mathjax-layouter.js';

// The Cyrillic glyph range's chunk never arrives, as on a stalled network request.
const stalledCyrillic = {
  ...MATHJAX_LOADS,
  range: (name: string) =>
    name === 'cyrillic'
      ? new Promise<void>(() => {
          // Never settles.
        })
      : MATHJAX_LOADS.range(name),
};

afterEach(() => {
  vi.useRealTimers();
});

describe('DOCE-PAGINATION-12.12 math loads with a deadline', () => {
  it('DOCE-PAGINATION-12.9 DOCE-PAGINATION-14.4 leaves an equation whose glyph range never arrives in the reserved box', async () => {
    const math = createMathJaxLayouter(stalledCyrillic);
    const plain = katexTree('x^2', false);
    await math.prepare([plain]);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const tree = katexTree(String.raw`\text{Ж}`, false);
    const pending = math.prepare([tree]);
    expect(pending).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(MATH_LOAD_TIMEOUT);
    await pending;
    expect(math.prepare([tree])).toBeNull();
    expect(math.layout(tree, false, 16)).toBeNull();
    // Other math is laid out as before.
    expect(math.layout(plain, false, 16)?.width).toBeGreaterThan(0);
  });
});
