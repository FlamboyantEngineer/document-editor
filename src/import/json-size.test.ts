// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { jsonBytesWithin } from './json-size.js';

const utf8 = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

describe('measuring a value as JSON', () => {
  it('DOCE-IMPORT-2.1 counts the bytes JSON.stringify gives, escapes and wide characters included', () => {
    const values: unknown[] = [
      null,
      true,
      false,
      0,
      -12.5,
      Number.NaN,
      '',
      'plain',
      'quote " backslash \\ newline \n tab \t control \u0001',
      'é ü ß — € ✓ 漢字 𝛼 😀',
      'lone \ud800 surrogate',
      [],
      [1, undefined, 'x', null],
      {},
      { a: 1, b: undefined, c: [{ d: 'é' }], 'key "quoted"': true },
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Bold', marks: [{ type: 'bold' }] }],
      },
    ];
    for (const value of values) expect(jsonBytesWithin(value, Infinity)).toBe(utf8(value));
  });

  it('DOCE-IMPORT-2.1 stops once past the limit, however large the value written out would be', () => {
    const part = Array.from({ length: 1000 }, () => 'x'.repeat(1000));
    // About 100 GB written out: measured whole, this would not finish.
    const value = Array.from({ length: 100_000 }, () => part);
    const started = performance.now();
    const bytes = jsonBytesWithin(value, 1_000_000);
    expect(bytes).toBeGreaterThan(1_000_000);
    expect(bytes).toBeLessThan(1_100_000);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
