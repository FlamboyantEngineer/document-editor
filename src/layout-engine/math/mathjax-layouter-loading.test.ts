// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { katexTree } from '../../../test/math-layouts.js';
import { createMathJaxLayouter, MATHJAX_LOADS } from './mathjax-layouter.js';

// A layouter counting how many times it loaded MathJax.
function counted() {
  const loads = { mathJax: 0 };
  const math = createMathJaxLayouter({
    ...MATHJAX_LOADS,
    mathJax: () => {
      loads.mathJax += 1;
      return MATHJAX_LOADS.mathJax();
    },
  });
  return { math, loads };
}

describe('DOCE-PAGINATION-12.12 MathJax loaded with the first equation', () => {
  it('loads nothing for a document without math', async () => {
    const { math, loads } = counted();
    expect(math.prepare([])).toBeNull();
    expect(math.key).toMatch(/^mathjax-/u);
    await Promise.resolve();
    expect(loads.mathJax).toBe(0);
  });

  it('is pending until MathJax has loaded, then lays the equation out', async () => {
    const { math, loads } = counted();
    const tree = katexTree(String.raw`\frac{a}{b}`, true);
    expect(math.layout(tree, true, 16)).toBeNull();
    const pending = math.prepare([tree]);
    expect(pending).toBeInstanceOf(Promise);
    await pending;
    expect(loads.mathJax).toBe(1);
    expect(math.layout(tree, true, 16)?.width).toBeGreaterThan(0);
    expect(math.prepare([tree])).toBeNull();
  });
});
