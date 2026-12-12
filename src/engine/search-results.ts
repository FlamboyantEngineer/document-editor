// A search's matches as a results list shows them: each in the text of its block, under the
// heading it is under, and whether the writer may replace it.

import { EditorState } from 'prosemirror-state';
import { storedValues } from '../model/document-values.js';
import type { DocumentValues, TemplateFile } from '../model/index.js';
import { isHostContentAt } from './host-content.js';
import { listOutline } from './outline.js';
import { type SearchScope, searchState } from './search.js';
import { searchReading } from './search-reading.js';
import {
  isMatchReplaceable,
  readReplaceableInBlock,
  searchedText,
  type SearchMatch,
  searchRangeReader,
} from './search-text.js';

/** A match as a results list shows it: the text of its block, where it is, and whether it may change. */
export interface SearchResult {
  readonly index: number;
  /** The text of the block holding it. */
  readonly source: string;
  /** Where the match starts and ends in `source`. */
  readonly start: number;
  readonly end: number;
  /** The heading it is under, as `<number> <text>`, or null before the first heading. */
  readonly heading: string | null;
  /** Whether the writer may replace it (`isMatchReplaceable`). */
  readonly replaceable: boolean;
}

/** Which search the results list, and the template that numbers their headings. */
export interface SearchResultsOptions {
  readonly scope?: SearchScope | undefined;
  readonly template?: TemplateFile | undefined;
}

function resultBlock(state: EditorState, pos: number, values: DocumentValues) {
  const $pos = state.doc.resolve(pos);
  const { text, spans } = searchedText($pos.parent, $pos.before(), values);
  const hostContent = isHostContentAt(state.doc, pos);
  const read = readReplaceableInBlock(state, $pos.parent, $pos.start());
  return {
    text,
    limit: $pos.end(),
    toDisplay: searchRangeReader(spans, 'document'),
    replaceable: (match: SearchMatch) => !hostContent && read(match) !== null,
  };
}

/**
 * A search's matches as results, the find bar's by default: each in the text of its block, under
 * the heading it is under, numbered by the template when it is given. Matches and headings both
 * follow the document, so one walk through the headings places every match.
 */
export function listSearchResults(
  state: EditorState,
  { scope = 'find', template }: SearchResultsOptions = {},
): SearchResult[] {
  const search = searchState(state, scope);
  if (!search || search.matches.length === 0) return [];
  const { doc, mapping } = searchReading(state.doc, search);
  const reading = doc === state.doc ? state : EditorState.create({ doc });
  const values = storedValues(doc);
  const headings = listOutline(reading, template);
  let next = 0;
  let heading: string | null = null;
  let block: ReturnType<typeof resultBlock> | undefined;
  return search.matches.map((stored, index) => {
    const match =
      reading === state
        ? stored
        : { from: mapping.map(stored.from), to: mapping.map(stored.to, -1) };
    for (let at = headings[next]; at && at.pos <= match.from; at = headings[next]) {
      heading = [at.number, at.text].filter(Boolean).join(' ');
      next += 1;
    }
    if (!block || match.to > block.limit) block = resultBlock(reading, match.from, values);
    const offsets = block.toDisplay(match.from, match.to);
    return {
      index,
      source: block.text,
      start: offsets?.from ?? 0,
      end: offsets?.to ?? 0,
      heading,
      replaceable: reading === state ? block.replaceable(match) : isMatchReplaceable(state, stored),
    };
  });
}
