// Matching the characters a change keeps, so that each keeps the suggestions it was under
// (DOCE-COLLAB-6.10, DOCE-COLLAB-7.2): a character under one writer's suggestion is never kept as
// an equal character under another's, which would lay a suggestion on text the room held.

import * as delta from 'lib0/delta';
import type { Fragment, Mark } from 'prosemirror-model';
import { type AnyDelta, contentToDelta, formatChange } from './delta.js';
import { matchUnits } from './kept-text.js';
import type { RoomLayout } from './room-layout.js';

/** A unit of content to match: its key, and for a character the suggestions it is under. */
export interface MatchUnit {
  readonly key: string;
  /** The suggestions a character is under, which a match prefers to keep. */
  readonly writer?: string;
}

const SUGGESTED_TEXT: ReadonlySet<string> = new Set(['insertion', 'deletion']);

/** The suggestions a character's marks put it under, by kind and id. */
export function suggestionKey(marks: readonly Mark[]): string {
  return marks
    .filter((mark) => SUGGESTED_TEXT.has(mark.type.name))
    .map((mark) => `${mark.type.name}:${String(mark.attrs['dataId'])}`)
    .join(',');
}

// Whether keeping a character as another would lay a suggestion on it that only text its writer
// inserts carries: a suggested insertion, or a suggestion in place of another.
const laysSuggestion = (was: MatchUnit, is: MatchUnit): boolean => {
  const before = (was.writer ?? '').split(',').filter(Boolean);
  const after = (is.writer ?? '').split(',').filter(Boolean);
  const added = after.filter((part) => !before.includes(part));
  return (
    added.length > 0 &&
    (added.some((part) => part.startsWith('insertion:')) ||
      before.some((part) => !after.includes(part)))
  );
};

/**
 * The units two runs share, as index pairs in increasing order. Characters under the same
 * suggestions match first, so a change never moves one writer's suggestion onto another character
 * the room held, as an equal space beside it; the characters left between those matches then match
 * by character alone, as a decision that takes a suggestion's marks off its text keeps that text,
 * but never as one that lays a suggestion on kept text that only new text takes.
 */
export function matchKept(a: readonly MatchUnit[], b: readonly MatchUnit[]): [number, number][] {
  const keyed = (unit: MatchUnit) => `${unit.key}|${unit.writer ?? ''}`;
  const suggested = (unit: MatchUnit) => !!unit.writer;
  const first =
    a.some(suggested) || b.some(suggested) ? matchUnits(a.map(keyed), b.map(keyed)) : null;
  // The characters between two matches, matched by character alone.
  const plain = (from: [number, number], to: [number, number]): [number, number][] =>
    (
      matchUnits(
        a.slice(from[0], to[0]).map((unit) => unit.key),
        b.slice(from[1], to[1]).map((unit) => unit.key),
      ) ?? []
    )
      .map(([x, y]): [number, number] => [x + from[0], y + from[1]])
      .filter(([x, y]) => !laysSuggestion(a[x] as MatchUnit, b[y] as MatchUnit));
  const ends: [number, number] = [a.length, b.length];
  if (!first) return plain([0, 0], ends);
  const pairs: [number, number][] = [];
  let at: [number, number] = [0, 0];
  for (const [x, y] of first) {
    pairs.push(...plain(at, [x, y]), [x, y]);
    at = [x + 1, y + 1];
  }
  pairs.push(...plain(at, ends));
  return pairs;
}

// The characters of inline content from one offset to another, each with its marks and the
// suggestions it is under; null where it holds an inline node.
function textUnits(content: Fragment, from: number, to: number) {
  const units: (MatchUnit & { readonly marks: readonly Mark[] })[] = [];
  let text = true;
  content.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) text = false;
    const value = node.text ?? '';
    const writer = suggestionKey(node.marks);
    for (let at = Math.max(from, pos); text && at < Math.min(to, pos + value.length); at += 1)
      units.push({ key: value.charAt(at - pos), writer, marks: node.marks });
    return false;
  });
  return text ? units : null;
}

/**
 * The change of inline content between two offsets, its text matched as `matchKept` matches it;
 * null where the changed range holds no suggestion, or an inline node. lib0's diff matches text by
 * its characters alone, so where a change deletes a character under one writer's suggestion beside
 * an equal one under another's, it can keep the first and move it under the second's suggestion,
 * which the room's guard refuses (DOCE-COLLAB-7.2).
 */
export function keptTextChange(
  a: Fragment,
  b: Fragment,
  { start, endA, endB, layout }: { start: number; endA: number; endB: number; layout: RoomLayout },
): AnyDelta | null {
  const was = textUnits(a, start, endA);
  const is = textUnits(b, start, endB);
  if (!was || !is || ![...was, ...is].some((unit) => unit.writer)) return null;
  const change = delta.create();
  if (start > 0) change.retain(start);
  let [atA, atB] = [0, 0];
  const gap = (toA: number, toB: number) => {
    if (toA > atA) change.delete(toA - atA);
    if (toB > atB) change.append(contentToDelta(b.cut(start + atB, start + toB), layout));
  };
  for (const [x, y] of matchKept(was, is)) {
    gap(x, y);
    change.retain(
      1,
      formatChange((was[x] as (typeof was)[0]).marks, (is[y] as (typeof is)[0]).marks),
    );
    [atA, atB] = [x + 1, y + 1];
  }
  gap(was.length, is.length);
  return change.done();
}
