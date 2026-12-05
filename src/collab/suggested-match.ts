// Matching the characters a change keeps, so that each keeps the suggestions it was under
// (DOCE-COLLAB-6.10, DOCE-COLLAB-7.2): a character under one writer's suggestion is never kept as
// an equal character under another's, which would lay a suggestion on text the room held.

import { create as createDelta } from 'lib0/delta';
import type { Fragment, Mark, Node } from 'prosemirror-model';
import { requireDefined } from '../utils/value-guards.js';
import { type AnyDelta, contentToDelta, formatChange } from './delta.js';
import { matchUnits } from './kept-text.js';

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
    .flatMap((mark) =>
      SUGGESTED_TEXT.has(mark.type.name)
        ? [`${mark.type.name}:${String(mark.attrs['dataId'])}`]
        : [],
    )
    .join(',');
}

const partsOf = (unit: MatchUnit): string[] => (unit.writer ?? '').split(',').filter(Boolean);

// The suggestions keeping one character as another lays on it.
const addedParts = (was: MatchUnit, is: MatchUnit): string[] => {
  const before = partsOf(was);
  return partsOf(is).filter((part) => !before.includes(part));
};

// Whether keeping a character as another would lay a suggestion on it that only text its writer
// inserts carries: a suggested insertion, or a suggestion in place of another.
const laysSuggestion = (was: MatchUnit, is: MatchUnit): boolean => {
  const added = addedParts(was, is);
  return (
    added.length > 0 &&
    (added.some((part) => part.startsWith('insertion:')) ||
      partsOf(was).some((part) => !partsOf(is).includes(part)))
  );
};

/** The suggested deletions a document holds, as `deletion:<id>` parts, read when first asked. */
export type HeldDeletions = () => ReadonlySet<string>;

const deletionsIn = new WeakMap<Node, ReadonlySet<string>>();

/** The suggested deletions `doc` holds, read once for each document. */
export function heldDeletions(doc: Node): HeldDeletions {
  return () => {
    let found = deletionsIn.get(doc);
    if (!found) {
      const parts = new Set<string>();
      doc.descendants((node) => {
        for (const mark of node.marks)
          if (mark.type.name === 'deletion') parts.add(`deletion:${String(mark.attrs['dataId'])}`);
        return true;
      });
      deletionsIn.set(doc, (found = parts));
    }
    return found;
  };
}

// The pairs left once no kept character takes a suggested deletion the document already held. A
// new suggested deletion marks text the room holds, which keeps it; one the document held covers
// the text it covered, and where a change moves that text, as a join carries struck text into a
// block, an equal character the room held kept under it would lay the suggestion on text it never
// covered (DOCE-COLLAB-7.2).
function withoutHeldDeletions(
  pairs: [number, number][],
  [a, b]: readonly [readonly MatchUnit[], readonly MatchUnit[]],
  held: HeldDeletions | undefined,
): [number, number][] {
  if (!held) return pairs;
  return pairs.filter(([x, y]) =>
    addedParts(requireDefined(a[x], 'a[x]'), requireDefined(b[y], 'b[y]')).every(
      (part) => !part.startsWith('deletion:') || !held().has(part),
    ),
  );
}

/**
 * The units two runs share, as index pairs in increasing order. Characters under the same
 * suggestions match first, so a change never moves one writer's suggestion onto another character
 * the room held, as an equal space beside it; the characters left between those matches then match
 * by character alone, as a decision that takes a suggestion's marks off its text keeps that text,
 * but never as one that lays a suggestion on kept text that only new text takes. Runs that differ
 * by thousands of characters, as a long deletion that joins blocks, still match (DOCE-COLLAB-4.8).
 */
export function matchKept(
  a: readonly MatchUnit[],
  b: readonly MatchUnit[],
  held?: HeldDeletions,
): [number, number][] {
  const keyed = (unit: MatchUnit) => `${unit.key}|${unit.writer ?? ''}`;
  const suggested = (unit: MatchUnit) => !!unit.writer;
  const first =
    a.some(suggested) || b.some(suggested) ? matchUnits(a.map(keyed), b.map(keyed), true) : null;
  // The characters between two matches, matched by character alone.
  const plain = (from: [number, number], to: [number, number]): [number, number][] =>
    (
      matchUnits(
        a.slice(from[0], to[0]).map((unit) => unit.key),
        b.slice(from[1], to[1]).map((unit) => unit.key),
        true,
      ) ?? []
    )
      .map(([x, y]): [number, number] => [x + from[0], y + from[1]])
      .filter(
        ([x, y]) => !laysSuggestion(requireDefined(a[x], 'a[x]'), requireDefined(b[y], 'b[y]')),
      );
  const ends: [number, number] = [a.length, b.length];
  if (!first) return withoutHeldDeletions(plain([0, 0], ends), [a, b], held);
  const pairs: [number, number][] = [];
  let at: [number, number] = [0, 0];
  for (const [x, y] of first) {
    pairs.push(...plain(at, [x, y]), [x, y]);
    at = [x + 1, y + 1];
  }
  pairs.push(...plain(at, ends));
  return withoutHeldDeletions(pairs, [a, b], held);
}

// The units of inline content from one offset to another, each with its marks and the suggestions
// it is under: a character, or an inline node, which matches only an equal node.
function inlineUnits(content: Fragment, from: number, to: number) {
  const units: (MatchUnit & { readonly marks: readonly Mark[] })[] = [];
  content.nodesBetween(from, to, (node, pos) => {
    const writer = suggestionKey(node.marks);
    if (!node.isText) {
      units.push({
        key: `\uFFFC${node.type.name}${JSON.stringify(node.attrs)}`,
        writer,
        marks: node.marks,
      });
      return false;
    }
    const value = node.text ?? '';
    for (let at = Math.max(from, pos); at < Math.min(to, pos + value.length); at += 1)
      units.push({ key: value.charAt(at - pos), writer, marks: node.marks });
    return false;
  });
  return units;
}

/**
 * The change of inline content between two offsets, its units matched as `matchKept` matches them;
 * null where the changed range holds no suggestion. lib0's diff matches text by
 * its characters alone, so where a change deletes a character under one writer's suggestion beside
 * an equal one under another's, it can keep the first and move it under the second's suggestion,
 * which the room's guard refuses (DOCE-COLLAB-7.2).
 */
export function keptTextChange(
  a: Fragment,
  b: Fragment,
  { start, endA, endB, held }: { start: number; endA: number; endB: number; held?: HeldDeletions },
): AnyDelta | null {
  const was = inlineUnits(a, start, endA);
  const is = inlineUnits(b, start, endB);
  if (![...was, ...is].some((unit) => unit.writer)) return null;
  const change = createDelta();
  if (start > 0) change.retain(start);
  let [atA, atB] = [0, 0];
  const gap = (toA: number, toB: number) => {
    if (toA > atA) change.delete(toA - atA);
    if (toB > atB) change.append(contentToDelta(b.cut(start + atB, start + toB)));
  };
  for (const [x, y] of matchKept(was, is, held)) {
    gap(x, y);
    change.retain(
      1,
      formatChange(requireDefined(was[x], 'was[x]').marks, requireDefined(is[y], 'is[y]').marks),
    );
    [atA, atB] = [x + 1, y + 1];
  }
  gap(was.length, is.length);
  return change.done();
}
