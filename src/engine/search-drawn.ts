// Which of a search's matches are marked. Up to a thousand matches are all marked; above that only
// those in the part of the document the reader sees and a screen's worth either side of it (the
// drawn range, which the plugin's view follows as the document scrolls, `followShown`), and the
// current match,
// so a common word on hundreds of pages costs no more to mark, nor to type beside, than one page
// of it does (DOCE-SEARCH-1.8). The count, the current match and replacing stay over every match.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { Transaction } from 'prosemirror-state';
import { type Decoration, DecorationSet } from 'prosemirror-view';
import {
  type DocumentRange,
  getMatchAt,
  matchesBetween,
  type MatchList,
  touching,
} from './search-matches.js';
import type { SearchMatch } from './search-text.js';

/** Up to this many matches are all marked. */
export const MARKED_ALL_LIMIT = 1000;

/** What decides which matches are marked. */
export interface Marking {
  readonly list: MatchList;
  readonly current: number;
  /** The part of the document marked when there are more matches than are all marked. */
  readonly drawn?: DocumentRange | null | undefined;
}

/** Makes a match's mark, the current match's marked as such. */
type MarkMatch = (match: SearchMatch, current: boolean) => Decoration[];

/** Whether every match is marked. */
export const marksAll = (value: Marking) => value.list.length <= MARKED_ALL_LIMIT;

/**
 * The drawn range a search marks: the one it has, or, before its view has told where the reader
 * is, the range of as many matches as are all marked around the current one.
 */
export function drawnOf(value: Marking): DocumentRange | null {
  const { list, current, drawn } = value;
  if (drawn || marksAll(value)) return drawn ?? null;
  const start = Math.max(
    0,
    Math.min(current - MARKED_ALL_LIMIT / 2, list.length - MARKED_ALL_LIMIT),
  );
  const first = getMatchAt(list, start);
  const last = getMatchAt(list, start + MARKED_ALL_LIMIT - 1);
  return first && last ? { from: first.from, to: last.to } : null;
}

/**
 * The indexes of the marked matches, from the first to the one after the last, besides the
 * current match: all of them, or those touching the drawn range.
 */
export function markedSpan(value: Marking): { start: number; end: number } {
  const drawn = marksAll(value) ? null : drawnOf(value);
  return drawn ? touching(value.list, drawn) : { start: 0, end: value.list.length };
}

/** Whether a match is marked. */
export function isMarked(value: Marking, index: number): boolean {
  if (index === value.current) return true;
  const { start, end } = markedSpan(value);
  return index >= start && index < end;
}

/** The marks of a search's matches, made again. */
export function markMatches(doc: ProseMirrorNode, value: Marking, mark: MarkMatch) {
  const { start, end } = markedSpan(value);
  const marks = matchesBetween(value.list, start, end).flatMap((match, index) =>
    mark(match, start + index === value.current),
  );
  const current = getMatchAt(value.list, value.current);
  if (current && (value.current < start || value.current >= end))
    marks.push(...mark(current, true));
  return DecorationSet.create(doc, marks);
}

/** The drawn range after a change, mapped through it. */
export function mapDrawn(drawn: DocumentRange | null | undefined, tr: Transaction) {
  if (!drawn) return null;
  return { from: tr.mapping.map(drawn.from, -1), to: tr.mapping.map(drawn.to, 1) };
}
