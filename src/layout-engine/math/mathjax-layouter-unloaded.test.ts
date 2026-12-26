// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { katexTree } from '../../../test/math-layouts.js';
import { createMathJaxLayouter, MATHJAX_LOADS } from './mathjax-layouter.js';

// A chunk of MathJax's that fails to load, as on a network error.
const unloaded = {
  ...MATHJAX_LOADS,
  mathJax: () => Promise.reject(new Error('chunk failed to load')),
};

describe('DOCE-PAGINATION-12.9 MathJax that cannot load', () => {
  it('DOCE-PAGINATION-12.12 leaves math in the reserved box, under the reserved key', async () => {
    const math = createMathJaxLayouter(unloaded);
    const tree = katexTree('x^2', false);
    await math.prepare([tree]);
    expect(math.key).toBe('reserved-math');
    expect(math.prepare([tree])).toBeNull();
    expect(math.layout(tree, false, 16)).toBeNull();
  });
});
