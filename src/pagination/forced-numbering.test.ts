import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import type { ParagraphNumber } from '../layout-engine/numbers.js';
import { readDocumentFile } from '../model/index.js';
import { sameNumbers } from './forced-numbering.js';
import type { PagesTextEngine } from './text-engine-types.js';

// A map that counts how often it is walked whole.
class CountedMap<K, V> extends Map<K, V> {
  walks = 0;
  override [Symbol.iterator]() {
    this.walks += 1;
    return super[Symbol.iterator]();
  }
  override entries() {
    this.walks += 1;
    return super.entries();
  }
}

const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content: [] }] }, documentSchema);

const number = (label: string, continued?: boolean) =>
  ({ label, level: 1, levelStyle: {}, continued }) as unknown as ParagraphNumber;

// Numbers drawn at positions 10, 20 and 30, as a builder kept them.
function drawn(paragraphs: ReadonlyMap<number, ParagraphNumber>) {
  return {
    engine: {} as PagesTextEngine,
    doc,
    headings: new Map([[5, '1']]),
    paragraphs,
    continuing: new Set([20]),
  };
}

function next(paragraphs: ReadonlyMap<number, ParagraphNumber>, continuing = new Set([20])) {
  return {
    headings: new Map([[5, '1']]),
    paragraphs,
    continuing,
  };
}

const numbered = () =>
  new CountedMap([
    [10, number('1.')],
    [20, number('2.', false)],
    [30, number('3.')],
  ]);

describe('the numbers kept sets were drawn with', () => {
  it('DOCE-PAGINATION-11.2 compares numbered paragraphs in place, by label, level and part', () => {
    const before = numbered();
    const after = new CountedMap([
      [10, number('1.', false)],
      [20, number('2.')],
      [30, number('3.')],
    ]);
    expect(sameNumbers(drawn(before), next(after), { doc })).toBe(true);
    // The new numbers are looked up by position, never walked or copied.
    expect(after.walks).toBe(0);
    expect(before.walks).toBe(1);
    const relabeled = new Map(after).set(20, number('4.'));
    expect(sameNumbers(drawn(before), next(relabeled), { doc })).toBe(false);
    const continued = new Map(after).set(30, number('3.', true));
    expect(sameNumbers(drawn(before), next(continued), { doc })).toBe(false);
    const indented = new Map(after).set(30, {
      ...number('3.'),
      levelStyle: { styleConfig: null, textIndent: '45px' },
    });
    expect(sameNumbers(drawn(before), next(indented), { doc })).toBe(false);
    const moved = new Map([...after].map(([pos, value]) => [pos + 1, value]));
    expect(sameNumbers(drawn(before), next(moved), { doc })).toBe(false);
    expect(sameNumbers(drawn(before), next(after, new Set([30])), { doc })).toBe(false);
  });
});
