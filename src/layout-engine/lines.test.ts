import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { createLineCache } from './lines.js';
import type { TextRun } from './runs.js';

const run = (text: string): TextRun => ({
  start: 0,
  end: text.length,
  endsWithBreak: false,
  items: [{ text, font: '12px serif' }],
  offsets: [0],
  atoms: [null],
  sides: [null],
  nodes: [null],
});

describe('createLineCache', () => {
  beforeEach(installFakeCanvas);

  it('DOCE-PAGINATION-9.1 drops old values on a live block and keeps a long block’s current runs', () => {
    const cache = createLineCache('en');
    const widths = { first: 200, rest: 200 };
    const header = {};
    const page = (number: number) => {
      const text = run(`Page ${String(number)}`);
      return cache.lines(text, widths, { block: header, runs: [text] });
    };
    const first = page(1);
    for (let number = 2; number <= 8; number += 1) page(number);
    const last = page(9);

    // More distinct runs than the 4,000 shared by text. Only the blocks themselves keep them.
    const runs = Array.from({ length: 4001 }, (_, index) => run(`Line ${String(index)}`));
    const input = { block: {}, runs };
    for (const text of runs) cache.lines(text, widths, input);
    const { misses } = cache.stats();
    expect(page(9)).toBe(last);
    for (const text of runs) cache.lines(text, widths, input);
    expect(cache.stats().misses).toBe(misses);
    expect(page(1)).toEqual(first);
    expect(cache.stats().misses).toBe(misses + 1);
  });

  it('DOCE-PAGINATION-9.1 reuses recent widths and rewraps an evicted width without preparing again', () => {
    const cache = createLineCache('en');
    const text = run('One two three four five');
    const input = { block: {}, runs: [text] };
    const lines = (first: number) => cache.lines(text, { first, rest: 60 }, input);
    const narrow = lines(24);
    const wide = lines(120);
    expect(wide).not.toEqual(narrow);
    expect(lines(24)).toBe(narrow);
    expect(lines(120)).toBe(wide);
    for (let width = 30; width < 40; width += 1) lines(width);
    const again = lines(24);
    expect(again).toEqual(narrow);
    expect(again).not.toBe(narrow);
    expect(cache.stats().misses).toBe(1);
  });
});
