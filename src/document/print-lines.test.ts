// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LineMark } from '../layout-engine/line-marks.js';
import { valueBreaks, valueTrees } from './print-lines.js';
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

  it('DOCE-PAGINATION-13.3 reads each of a long value’s marks once per indexing pass', () => {
    const length = 384;
    let sides = 0;
    const marks = Array.from({ length }, (_, index) => ({
      from: 4,
      to: 4,
      get side() {
        sides += 1;
        return 2 * (length - index) - 1;
      },
      class: 'de-forced-lines__gap',
    }));
    const indexed = valueBreaks([{ pos: 12, marks }]);
    expect(indexed.get(17)).toHaveLength(length);
    const trees = valueTrees('word '.repeat(length), indexed.get(17));
    expect(shown(trees)).toEqual(
      Array.from({ length }, () => ['word ', 'de-forced-lines__gap']).flat(),
    );
    expect(sides).toBe(length * 2);
  });

  it('DOCE-PAGINATION-13.3 keeps marks at the same side in order and preserves a value’s white space', () => {
    const mark = (side: number, name: string): LineMark => ({
      from: 4,
      to: 4,
      side,
      class: `de-forced-lines__${name}`,
    });
    expect(
      shown(
        valueTrees(' a\t\r\n\r\nb\u00a0c  ', [
          mark(9, 'gap'),
          mark(1, 'indent'),
          mark(0, 'break'),
          mark(1, 'gap'),
          mark(5, 'break'),
          mark(7, 'indent'),
        ]),
      ),
    ).toEqual([
      ' a\t\n',
      'de-forced-lines__indent',
      'de-forced-lines__gap',
      '\n',
      'b\u00a0',
      'de-forced-lines__break',
      'c  ',
      'de-forced-lines__gap',
      'de-forced-lines__indent',
    ]);
  });
});
