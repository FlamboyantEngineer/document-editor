// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { katexTree } from '../../../test/math-layouts.js';
import { createMathJaxLayouter, MATH_LOAD_TIMEOUT, MATHJAX_LOADS } from './mathjax-layouter.js';

// MathJax's chunks never arrive, as on a stalled network request.
const stalled = {
  ...MATHJAX_LOADS,
  mathJax: () =>
    new Promise<never>(() => {
      // Never settles.
    }),
};

describe('DOCE-PAGINATION-12.9 MathJax that never loads', () => {
  it('DOCE-PAGINATION-14.4 stops waiting after the deadline and leaves math in the reserved box', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const math = createMathJaxLayouter(stalled);
      const tree = katexTree('x^2', false);
      const pending = math.prepare([tree]);
      await vi.advanceTimersByTimeAsync(MATH_LOAD_TIMEOUT);
      await pending;
      expect(math.key).toBe('reserved-math');
      expect(math.prepare([tree])).toBeNull();
      expect(math.layout(tree, false, 16)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
