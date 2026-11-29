// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LineMark } from '../layout-engine/line-marks.js';
import { valueTrees } from './print-lines.js';
import { isPrintElement, type PrintTree } from './print-tree.js';

// Each element's class, or the text it holds, in order.
const shown = (trees: PrintTree[]) =>
  trees.map((tree) =>
    isPrintElement(tree)
      ? (tree.attrs.get('class') ??
        tree.children.map((child) => ('text' in child ? child.text : '')).join(''))
      : '',
  );

describe('valueTrees', () => {
  it('DOCE-PAGINATION-11.2 draws a justified line’s gaps after a value’s words, its last one too', () => {
    const gap = (side: number): LineMark => ({
      from: 4,
      to: 4,
      side,
      class: 'de-forced-lines__gap',
      style: '--de-word-gap: 2.000px',
    });
    expect(shown(valueTrees('aa bb ', [gap(1), gap(3)]))).toEqual([
      'aa ',
      'de-forced-lines__gap',
      'bb ',
      'de-forced-lines__gap',
    ]);
  });
});
