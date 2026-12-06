import { describe, expect, it } from 'vitest';
import { same } from './format-change-marks.js';

describe('format change values', () => {
  it('DOCE-SUGGESTIONS-4.6 compares attributes by code point, so keys the locale collates alike still match', () => {
    // A precomposed and a decomposed accent collate as equal in a locale's order, yet are
    // different keys; their order must not depend on the order they were written in.
    const composed = 'é';
    const decomposed = 'é';
    expect(same({ [composed]: 1, [decomposed]: 2 }, { [decomposed]: 2, [composed]: 1 })).toBe(true);
    expect(same({ [composed]: 1 }, { [decomposed]: 1 })).toBe(false);
  });
});
