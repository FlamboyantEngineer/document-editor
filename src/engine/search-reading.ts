// A search sees the revision shown on screen. Its positions and lock checks always address
// the stored document, where a match may be interrupted by a hidden change.

import type { Node } from 'prosemirror-model';
import type { Mapping } from 'prosemirror-transform';
import type { ReadingMarkup } from './editor-reading.js';
import { findMatches, type SearchMatch, type SearchOptions } from './search-text.js';
import { suggestionReading } from './suggestion-reading.js';

interface Query {
  readonly query: string;
  readonly options: SearchOptions;
  readonly markup?: ReadingMarkup;
}

export function searchReading(doc: Node, search: Query) {
  return suggestionReading(doc, search.options.model ? 'all' : (search.markup ?? 'all'));
}

export function visibleMatches(doc: Node, search: Query) {
  if (!search.query || search.options.model || !search.markup || search.markup === 'all')
    return findMatches(doc, search);
  const reading = searchReading(doc, search);
  const found = findMatches(reading.doc, search);
  if (reading.doc === doc) return found;
  const back = reading.mapping.invert();
  return found.map((match) => storedMatch(match, back)).filter((match) => match.to > match.from);
}

function storedMatch(match: SearchMatch, back: Mapping): SearchMatch {
  const from = back.map(match.from, 1);
  const to = back.map(match.to, -1);
  if (to - from === match.to - match.from) return { from, to };
  // Only hits spanning a gap need individual runs. Mapping each side of a boundary with
  // opposite associations leaves the intervening deletion out of the highlight.
  const parts: SearchMatch[] = [];
  let start = from;
  for (let at = match.from + 1; at < match.to; at += 1) {
    const end = back.map(at, -1);
    const next = back.map(at, 1);
    if (next === end) continue;
    if (end > start) parts.push({ from: start, to: end });
    start = next;
  }
  if (to > start) parts.push({ from: start, to });
  return { from, to, parts };
}
