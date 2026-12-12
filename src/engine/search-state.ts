// A search's state: its query, its matches and the current one, and their marks, and how it
// follows each transaction: a new query or a change other than typing searches the document again,
// typing searches only the blocks it touched, and the marks change only where the matches or the
// current one changed, so the pages draw again only there (DOCE-SEARCH-1.1, DOCE-SEARCH-1.8).

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { PluginKey, type Transaction } from 'prosemirror-state';
import { DecorationSet } from 'prosemirror-view';
import { mapRangesToEnd, type RangeAfter } from '../utils/changed-ranges.js';
import { noteRedrawn } from '../utils/decoration-changes.js';
import { isFields, isNumber } from '../utils/value-guards.js';
import { createViewOnlyInline } from '../utils/view-only-decorations.js';
import type { ReadingMarkup } from './editor-reading.js';
import { drawnOf, isMarked, mapDrawn, markMatches, marksAll } from './search-drawn.js';
import {
  allMatches,
  currentFrom,
  type DocumentRange,
  followTyping,
  getMatchAt,
  type MatchList,
  matchListOf,
  NO_MATCHES,
  touching,
} from './search-matches.js';
import { searchReading, visibleMatches } from './search-reading.js';
import { findMatchesInBlocks, type SearchMatch, type SearchOptions } from './search-text.js';
import { isInlineTextOnly } from './transaction-kind.js';

/** Which search: the find bar's or the search pane's. */
export type SearchScope = 'find' | 'pane';

/** What a search plugin keeps. */
export interface SearchState {
  readonly markup?: ReadingMarkup;
  readonly query: string;
  readonly options: SearchOptions;
  /** Every match, in document order, listed on the first read; `list` reads them without that. */
  readonly matches: readonly SearchMatch[];
  /** The matches, counted, read by index and found by place without listing them all. */
  readonly list: MatchList;
  /** The current match's index, or -1 without matches. */
  readonly current: number;
  /** The matches are kept but not marked, as after Escape in the pane, until the search moves. */
  readonly hidden?: boolean | undefined;
  /** The part of the document whose matches are marked while not all are (DOCE-SEARCH-1.8). */
  readonly drawn?: DocumentRange | null | undefined;
  readonly decorations: DecorationSet;
}

// The fields the plugin keeps; `matches` is listed from `list` when read.
type SearchFields = Omit<SearchState, 'matches'>;

/** A search's state of its fields, its `matches` listed when read. */
function stateOf(fields: SearchFields): SearchState {
  // The listed matches replace the placeholder as a getter that is not enumerable, so a spread of
  // the state copies the fields and never lists the matches.
  const state: SearchState = { ...fields, matches: [] };
  const listed = { get: () => allMatches(fields.list), enumerable: false };
  return Object.defineProperty(state, 'matches', listed);
}

export type SearchMeta =
  | { readonly query: string; readonly options: SearchOptions }
  | { readonly current: number }
  // The matches stay, their marks gone, until the search is set or moved again.
  | { readonly hidden: true }
  // The reader sees another part of the document: the matches marked follow it.
  | { readonly drawn: DocumentRange }
  // A replacement was made: the search goes on with the first match starting at or after `after`.
  | { readonly after: number };

const META_FIELDS = ['query', 'current', 'hidden', 'drawn', 'after'];
const isSearchMeta = (value: unknown): value is SearchMeta =>
  isFields(value) && META_FIELDS.some((field) => field in value);

/** The find bar's search plugin. */
export const searchKey = new PluginKey<SearchState>('search');

/** The search pane's search plugin. */
export const searchPaneKey = new PluginKey<SearchState>('search-pane');

/** The hook a find bar match carries: `current` for the current match, `match` otherwise. */
export const SEARCH_MATCH_ATTR = 'data-search-match';

/** The hook a search pane match carries: `current` for the current match, `match` otherwise. */
export const SEARCH_RESULT_ATTR = 'data-search-result';

/** Each search's plugin key. */
export const searchKeys: Readonly<Record<SearchScope, PluginKey<SearchState>>> = {
  find: searchKey,
  pane: searchPaneKey,
};

const attributes: Readonly<Record<SearchScope, string>> = {
  find: SEARCH_MATCH_ATTR,
  pane: SEARCH_RESULT_ATTR,
};

// DecorationSet.remove compares each removed decoration against its siblings.
const decorationRemovalLimit = 256;

const decorationOf = (scope: SearchScope, match: SearchMatch, current: boolean) =>
  (match.parts ?? [match]).map((part) =>
    createViewOnlyInline(part, { [attributes[scope]]: current ? 'current' : 'match' }),
  );

const decorate = (doc: ProseMirrorNode, scope: SearchScope, value: SearchFields) =>
  markMatches(doc, value, (match, current) => decorationOf(scope, match, current));

// The state with its marks made again, and the range they are drawn for kept while not all are.
function marked(doc: ProseMirrorNode, scope: SearchScope, value: SearchFields): SearchFields {
  const next = { ...value, drawn: drawnOf(value) };
  return { ...next, decorations: decorate(doc, scope, next) };
}

interface Redraw {
  readonly tr: Transaction;
  readonly scope: SearchScope;
  /** The marks before, on the document before `tr`. */
  readonly decorations: DecorationSet;
  /** The ranges whose marks are made again: each mark touching one, and each match marked there. */
  readonly dirty: readonly DocumentRange[];
}

// The state with its marks made again only in some ranges, or all of them when too many changed.
function redrawn(next: SearchFields, { tr, scope, decorations, dirty }: Redraw): SearchFields {
  const { doc } = tr;
  let kept = decorations.map(tr.mapping, doc);
  const indexes = new Set<number>();
  for (const range of dirty) {
    const removed = kept.find(range.from, range.to);
    if (removed.length > decorationRemovalLimit) return marked(doc, scope, next);
    kept = kept.remove(removed);
    const { start, end } = touching(next.list, range);
    for (let index = start; index < end; index += 1) {
      if (isMarked(next, index)) indexes.add(index);
    }
  }
  const added = [...indexes].flatMap((index) => {
    const match = getMatchAt(next.list, index);
    return match ? decorationOf(scope, match, index === next.current) : [];
  });
  // The pages draw again only what changed (DOCE-PAGINATION-7.13).
  const change = {
    previous: decorations,
    before: tr.before,
    doc,
    mapping: tr.mapping,
    redrawn: dirty,
  };
  return { ...next, decorations: noteRedrawn(kept.add(doc, added), change) };
}

interface Searched {
  readonly doc: ProseMirrorNode;
  readonly scope: SearchScope;
  /** The position the search goes on from: its first match starting at or after it is current. */
  readonly start: number;
  /** A match holding `start` is current too. */
  readonly holding?: boolean;
}

// The state with its matches found again, and the current one chosen.
function searched({ doc, scope, start, holding }: Searched, value: SearchFields) {
  const list = matchListOf(visibleMatches(doc, value));
  const current = currentFrom(list, start, { holding });
  return marked(doc, scope, { ...value, list, current });
}

// The state, its marks left off while hidden.
const shown = (value: SearchFields): SearchFields =>
  value.hidden ? { ...value, decorations: DecorationSet.empty } : value;

/** A search's state after a transaction. */
export function applySearch(
  scope: SearchScope,
  tr: Transaction,
  { value, markup }: { value: SearchState; markup: ReadingMarkup },
): SearchState {
  if (markup !== (value.markup ?? 'all')) {
    const changed = { ...value, markup };
    const meta = tr.getMeta(searchKeys[scope]) as unknown;
    if (isSearchMeta(meta) && 'query' in meta)
      return stateOf(applyMeta(scope, tr, changed) ?? changed);
    const start = getMatchAt(value.list, value.current)?.from ?? tr.selection.from;
    return stateOf(shown(searched({ doc: tr.doc, scope, start }, changed)));
  }
  const next = shown(applyMeta(scope, tr, value) ?? applyChange(scope, tr, value));
  return next === value ? value : stateOf(next);
}

interface Moving {
  readonly scope: SearchScope;
  readonly tr: Transaction;
  readonly current: number;
}

// The state after the current match moved: only its marks, the one before and the new one, change.
function moved({ scope, tr, current }: Moving, value: SearchFields) {
  const next = { ...value, current, hidden: false };
  if (value.hidden) return marked(tr.doc, scope, next);
  const dirty = [getMatchAt(value.list, value.current), getMatchAt(value.list, current)].filter(
    (match) => match !== undefined,
  );
  return redrawn(next, { tr, scope, decorations: value.decorations, dirty });
}

// The state after a transaction that sets the search or moves it, or null for one that does not.
function applyMeta(scope: SearchScope, tr: Transaction, value: SearchFields): SearchFields | null {
  const given: unknown = tr.getMeta(searchKeys[scope]);
  const meta = isSearchMeta(given) ? given : undefined;
  const { doc } = tr;
  if (!meta || 'after' in meta) return null;
  if ('hidden' in meta) return { ...value, hidden: true };
  if ('drawn' in meta) {
    const next = { ...value, drawn: meta.drawn };
    return marksAll(next) ? next : marked(doc, scope, next);
  }
  if ('current' in meta) return moved({ scope, tr, current: meta.current }, value);
  // The first match at or after the selection, one holding its start included.
  const searching = { doc, scope, start: tr.selection.from, holding: true };
  return searched(searching, { ...value, ...meta, hidden: false });
}

const REPLACED_ALL = 'searchReplacedAll';

/**
 * Notes that a change replaces every match of a search: each search finds its matches again in the
 * document after it, rather than following its thousands of replacements as typing.
 */
export function noteReplacedAll(tr: Transaction): void {
  tr.setMeta(REPLACED_ALL, true);
}

// The state after a change to the document. The current match stays current where it now starts.
// After a replacement the search goes on behind it: by its start a match is never one the
// replacement holds, nor the match before it.
function applyChange(scope: SearchScope, tr: Transaction, value: SearchFields): SearchFields {
  if (!tr.docChanged || !value.query) return value;
  const meta: unknown = tr.getMeta(searchKeys[scope]);
  const replaced = isFields(meta) && isNumber(meta.after) ? { after: meta.after } : undefined;
  const near = getMatchAt(value.list, value.current)?.from;
  const start = replaced ? replaced.after : near === undefined ? 0 : tr.mapping.map(near);
  const next = { ...value, drawn: mapDrawn(value.drawn, tr) };
  const typing = !replaced && tr.getMeta(REPLACED_ALL) !== true && isInlineTextOnly(tr);
  const stored =
    !value.markup ||
    value.markup === 'all' ||
    value.options.model ||
    searchReading(tr.doc, value).doc === tr.doc;
  if (typing && stored) return typed({ tr, scope, start }, next);
  return searched({ doc: tr.doc, scope, start }, next);
}

// The start of each text block a typing change touched, in the document after it.
function typedBlocks(tr: Transaction): number[] {
  const replaced: RangeAfter[] = [];
  tr.steps.forEach((step, after) => {
    step.getMap().forEach((...[, , from, to]) => replaced.push({ from, to, after }));
  });
  const starts = new Set<number>();
  for (const { from, to } of mapRangesToEnd(tr.mapping.maps, replaced)) {
    for (const pos of [from, to]) {
      const $pos = tr.doc.resolve(pos);
      if ($pos.parent.isTextblock) starts.add($pos.before());
    }
  }
  return [...starts].sort((one, other) => one - other);
}

/**
 * After a change that only types text: the matches of other blocks kept or moved, those of the
 * blocks it touched found again, and the marks changed only there and where the current match was
 * or now is (DOCE-SEARCH-1.1), so typing walks neither the document nor its matches.
 */
function typed(
  { tr, scope, start }: { tr: Transaction; scope: SearchScope; start: number },
  value: SearchFields,
): SearchFields {
  const { doc } = tr;
  const blocks = typedBlocks(tr).map((pos) => ({
    from: pos,
    to: pos + (doc.nodeAt(pos)?.nodeSize ?? 0),
  }));
  const found = findMatchesInBlocks(
    doc,
    blocks.map((block) => block.from),
    value,
  );
  const list = followTyping(tr, { matches: value.list, blocks, found });
  const next = { ...value, list, current: currentFrom(list, start) };
  if (value.list.length === 0 || marksAll(value) !== marksAll(next)) {
    return marked(doc, scope, next);
  }
  // Drawn again: the typed blocks, and the matches that were or are now current.
  const was = getMatchAt(value.list, value.current);
  const dirty: DocumentRange[] = [...blocks];
  if (was) dirty.push({ from: tr.mapping.map(was.from, 1), to: tr.mapping.map(was.to, -1) });
  const now = getMatchAt(list, next.current);
  if (now) dirty.push(now);
  return redrawn(next, { tr, scope, decorations: value.decorations, dirty });
}

/** A search's state before it has a query. */
export const NO_SEARCH: SearchState = stateOf({
  query: '',
  options: {},
  list: NO_MATCHES,
  current: -1,
  drawn: null,
  decorations: DecorationSet.empty,
});
