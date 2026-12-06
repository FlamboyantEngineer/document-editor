import { describe, expect, it } from 'vitest';
import {
  allMatches,
  currentFrom,
  eachMatch,
  firstEndingAt,
  firstStartingAt,
  getMatchAt,
  matchesBetween,
  matchListOf,
  NO_MATCHES,
  replaceMatches,
  touching,
} from './search-matches.js';
import type { SearchMatch } from './search-text.js';

// Matches two positions long, `gap` apart, from position 1.
const spaced = (count: number, gap = 5): SearchMatch[] =>
  Array.from({ length: count }, (_, index) => ({ from: 1 + index * gap, to: 3 + index * gap }));

// A random number generator that repeats its numbers for a seed.
function seeded(seed: number) {
  let value = seed;
  return (below: number) => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value % below;
  };
}

describe('MatchList', () => {
  it('DOCE-SEARCH-1.1 reads matches by index and finds them by place as the list does', () => {
    const matches = spaced(2000);
    const list = matchListOf(matches);
    expect(list.length).toBe(2000);
    expect(allMatches(list)).toEqual(matches);
    expect([...eachMatch(list)]).toEqual(matches);
    for (const index of [0, 511, 512, 1023, 1999])
      expect(getMatchAt(list, index)).toEqual(matches[index]);
    expect(getMatchAt(list, 2000)).toBeUndefined();
    expect(matchesBetween(list, 510, 514)).toEqual(matches.slice(510, 514));
    // The first index for which a match passes, or the count.
    const first = (passes: (match: SearchMatch) => boolean) => {
      const index = matches.findIndex(passes);
      return index < 0 ? matches.length : index;
    };
    for (const pos of [0, 1, 2, 3, 4, 2560, 2561, 9999, 10_000]) {
      expect(firstStartingAt(list, pos)).toBe(first((match) => match.from >= pos));
      expect(firstEndingAt(list, pos)).toBe(first((match) => match.to >= pos));
    }
  });

  it('DOCE-SEARCH-1.1 replaces a stretch of matches and moves those after it, as a list would', () => {
    const random = seeded(7);
    let matches = spaced(3000);
    let list = matchListOf(matches);
    for (let round = 0; round < 200; round += 1) {
      const head = random(matches.length + 1);
      const tail = Math.min(matches.length, head + random(4));
      const shift = random(7) - 3;
      const at = matches[head - 1]?.to ?? 0;
      const between = Array.from({ length: random(3) }, (_, index) => ({
        from: at + 1 + index,
        to: at + 1 + index,
      }));
      const moved = matches.slice(tail).map((match) => ({
        from: match.from + shift,
        to: match.to + shift,
      }));
      matches = [...matches.slice(0, head), ...between, ...moved];
      list = replaceMatches(list, { head, tail, between, shift });
      expect(list.length).toBe(matches.length);
    }
    expect(allMatches(list)).toEqual(matches);
  });

  it('DOCE-SEARCH-1.1 tells the matches touching a range and the one a search goes on from', () => {
    const list = matchListOf(spaced(10));
    expect(touching(list, { from: 3, to: 6 })).toEqual({ start: 0, end: 2 });
    expect(touching(list, { from: 4, to: 5 })).toEqual({ start: 1, end: 1 });
    expect(currentFrom(list, 4)).toBe(1);
    expect(currentFrom(list, 2, { holding: true })).toBe(0);
    expect(currentFrom(list, 1000)).toBe(0);
    expect(currentFrom(NO_MATCHES, 0)).toBe(-1);
  });
});
