// A search's matches as a results list shows them: each in the text of its block, under the
// heading it is under, and whether the writer may replace it.

import type { Node } from 'prosemirror-model';
import type { EditorState } from 'prosemirror-state';
import { storedValues } from '../model/document-values.js';
import type { DocumentValues, TemplateFile } from '../model/index.js';
import { editLockKey, isEditRangeLocked } from './edit-lock.js';
import { isHostContentAt } from './host-content.js';
import { listOutlineHeadings } from './outline.js';
import { type SearchScope, type SearchState, searchState } from './search.js';
import { searchReading } from './search-reading.js';
import {
  isTextRange,
  readTextMatchMarks,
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

function resultBlock(doc: Node, pos: number, values: DocumentValues) {
  const $pos = doc.resolve(pos);
  const { text, spans } = searchedText($pos.parent, $pos.before(), values);
  const hostContent = isHostContentAt(doc, pos);
  const read = readTextMatchMarks($pos.parent, $pos.start());
  return {
    text,
    limit: $pos.end(),
    toDisplay: searchRangeReader(spans, 'document'),
    replaceable: (match: SearchMatch) => !hostContent && read(match) !== null,
  };
}

// Only these results depend on the document, reading and template. Check the host's locks separately.
function previews(source: Node, search: SearchState, template?: TemplateFile): SearchResult[] {
  const { doc, mapping } = searchReading(source, search);
  const values = storedValues(doc);
  const headings = listOutlineHeadings(doc, template);
  let next = 0;
  let heading: string | null = null;
  let block: ReturnType<typeof resultBlock> | undefined;
  return search.matches.map((stored, index) => {
    const match =
      doc === source ? stored : { from: mapping.map(stored.from), to: mapping.map(stored.to, -1) };
    for (let at = headings[next]; at && at.pos <= match.from; at = headings[next]) {
      heading = [at.number, at.text].filter(Boolean).join(' ');
      next += 1;
    }
    if (!block || match.to > block.limit) block = resultBlock(doc, match.from, values);
    const offsets = block.toDisplay(match.from, match.to);
    return {
      index,
      source: block.text,
      start: offsets?.from ?? 0,
      end: offsets?.to ?? 0,
      heading,
      replaceable:
        doc === source ? block.replaceable(match) : !stored.parts && isTextRange(source, stored),
    };
  });
}

// Hosts may change their lock policy without changing the document or replacing the callback.
// Copy only changed rows so unchanged results compare by identity even when a lock is present.
function withLocks(
  state: EditorState,
  matches: readonly SearchMatch[],
  { base, shown }: { base: SearchResult[]; shown: SearchResult[] },
): SearchResult[] {
  if (!editLockKey.getState(state)) return base;
  let updated: SearchResult[] | undefined;
  for (const result of base) {
    const match = matches[result.index];
    if (!result.replaceable || !match) continue;
    const replaceable = !isEditRangeLocked(state, match);
    if (shown[result.index]?.replaceable === replaceable) continue;
    updated ??= shown.slice();
    updated[result.index] = { ...result, replaceable };
  }
  return updated ?? shown;
}

/** Reads one pane's previews until the document or its match list changes. */
export function createSearchResultsReader({ scope = 'find', template }: SearchResultsOptions) {
  let last:
    | { doc: Node; list: SearchState['list']; base: SearchResult[]; shown: SearchResult[] }
    | undefined;
  return (state: EditorState): SearchResult[] => {
    const search = searchState(state, scope);
    if (!search?.list.length) {
      last = undefined;
      return [];
    }
    if (last?.doc !== state.doc || last.list !== search.list) {
      const base = previews(state.doc, search, template);
      last = { doc: state.doc, list: search.list, base, shown: base };
    }
    last.shown = withLocks(state, search.matches, last);
    return last.shown;
  };
}

/** A search's matches in document order, with their surrounding text, headings and editability. */
export function listSearchResults(
  state: EditorState,
  options: SearchResultsOptions = {},
): SearchResult[] {
  return createSearchResultsReader(options)(state);
}
