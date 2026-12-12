// Finding and replacing text. Two searches run side by side, each a plugin with its own state:
// the find bar's (`find`) and the search pane's (`pane`). Each keeps a query, its matches in the
// document's text blocks, page headers and footers left out, and the current one, marked by
// decorations of its own; commands move between matches, reveal one and replace one or all.

import { closeHistory } from 'prosemirror-history';
import {
  type Command,
  type EditorState,
  Plugin,
  TextSelection,
  Transaction,
} from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type DispatchStatus, dispatchWithReceipt } from './dispatch-receipt.js';
import { isEditRangeLocked } from './edit-lock.js';
import { activeMarkup } from './editor-reading.js';
import { replaceMarkedText } from './replace-text.js';
import { scrollRangeIntoView } from './reveal.js';
import { searchHistoryKey, willCloseSearchHistory } from './search-history.js';
import { eachMatch, getMatchAt, type MatchList, NO_MATCHES } from './search-matches.js';
import { followShown } from './search-shown.js';
import {
  applySearch,
  NO_SEARCH,
  noteReplacedAll,
  searchKey,
  searchKeys,
  type SearchMeta,
  type SearchScope,
  type SearchState,
} from './search-state.js';
import { isMatchReplaceable, replaceableMatches, type SearchOptions } from './search-text.js';

export type { SearchScope, SearchState } from './search-state.js';
export { SEARCH_MATCH_ATTR, SEARCH_RESULT_ATTR, searchKey, searchPaneKey } from './search-state.js';
export type { SearchMatch, SearchOptions } from './search-text.js';
export { getSearchSeed, isMatchReplaceable } from './search-text.js';

// A replacement's undo boundary follows the complete edit, including transactions appended by
// other plugins. The dispatch may have applied it to a newer state than the command started with.
const replacing = new WeakMap<Transaction, { state?: EditorState }>();

function dispatchReplacement(
  tr: Transaction,
  dispatch: (tr: Transaction) => void,
  view?: EditorView,
) {
  // A view exposes the actual state, including a host rewrite of the proposed transaction.
  // Headless commands obtain the final state from the search plugin's append hook.
  const applied: { state?: EditorState } = view ?? {};
  const before = applied.state;
  if (!view) replacing.set(tr, applied);
  try {
    dispatch(closeHistory(tr.setMeta(searchHistoryKey, true)));
  } finally {
    replacing.delete(tr);
  }
  if (applied.state && applied.state !== before && !willCloseSearchHistory(applied.state))
    dispatch(closeHistory(applied.state.tr));
}

/** The plugin of one search, the find bar's by default. */
export function createSearch(scope: SearchScope = 'find'): Plugin<SearchState> {
  return new Plugin<SearchState>({
    key: searchKeys[scope],
    state: {
      init: () => NO_SEARCH,
      apply: (tr, value, state) => applySearch(scope, tr, { value, markup: activeMarkup(state) }),
    },
    view: (view) => followShown(view, { key: searchKeys[scope], meta: (drawn) => ({ drawn }) }),
    appendTransaction(transactions, _previous, state) {
      const first = transactions[0];
      const root: unknown = first?.getMeta('appendedTransaction');
      const applied = first && replacing.get(root instanceof Transaction ? root : first);
      if (applied) applied.state = state;
      return null;
    },
    props: { decorations: (state) => searchKeys[scope].getState(state)?.decorations ?? null },
  });
}

/** A search's state, the find bar's by default; null when the document is not searched so. */
export function searchState(state: EditorState, scope: SearchScope = 'find'): SearchState | null {
  return searchKeys[scope].getState(state) ?? null;
}

/** Looks for a query, from the selection on; an empty query clears the matches. */
export function setSearch(
  query: string,
  options: SearchOptions = {},
  scope: SearchScope = 'find',
): Command {
  return (state, dispatch) => {
    if (!searchState(state, scope)) return false;
    dispatch?.(
      state.tr.setMeta(searchKeys[scope], { query, options }).setMeta('addToHistory', false),
    );
    return true;
  };
}

// Selects a match and makes it current; the selection reveal brings it into view, from the find
// bar too (DOCE-EDITING-2.12).
function selectAt(state: EditorState, index: number) {
  const match = getMatchAt(searchKey.getState(state)?.list ?? NO_MATCHES, index);
  if (!match) return null;
  return state.tr
    .setMeta(searchKey, { current: index })
    .setSelection(TextSelection.create(state.doc, match.from, match.to))
    .setMeta('addToHistory', false)
    .scrollIntoView();
}

// Selects the find bar's next or previous match.
function selectMatch(step: 1 | -1): Command {
  return (state, dispatch) => {
    const search = searchKey.getState(state);
    if (!search || search.list.length === 0) return false;
    const count = search.list.length;
    const tr = selectAt(state, (search.current + step + count) % count);
    if (!tr) return false;
    dispatch?.(tr);
    return true;
  };
}

/** Selects the find bar's next match, wrapping to the first. */
export const selectNextMatch: Command = selectMatch(1);

/** Selects the find bar's previous match, wrapping to the last. */
export const selectPreviousMatch: Command = selectMatch(-1);

/**
 * Makes a match of a search current and scrolls it into view, leaving the selection where it is,
 * so the writer's caret stays put while they look through the matches.
 */
export function revealMatchAt(index: number, scope: SearchScope = 'find'): Command {
  return (state, dispatch, view) => {
    const match = getMatchAt(searchState(state, scope)?.list ?? NO_MATCHES, index);
    if (!match) return false;
    dispatch?.(
      state.tr.setMeta(searchKeys[scope], { current: index }).setMeta('addToHistory', false),
    );
    if (view) scrollRangeIntoView(view, match, { align: 'center' });
    return true;
  };
}

/**
 * Replaces a search's current match, refused when the writer may not replace it
 * (`isMatchReplaceable`). The find bar then puts the caret after the replacement; the pane leaves
 * the selection where it was.
 */
export function replaceMatch(replacement: string, scope: SearchScope = 'find'): Command {
  return (state, dispatch, view) => {
    const search = searchState(state, scope);
    const match = search && getMatchAt(search.list, search.current);
    if (!match || !isMatchReplaceable(state, match)) return false;
    if (dispatch) {
      const tr = replaceMarkedText(state.tr, match, replacement);
      const meta: SearchMeta = { after: match.from + replacement.length };
      tr.setMeta(searchKeys[scope], meta);
      if (scope === 'find') {
        tr.setSelection(TextSelection.create(tr.doc, match.from + replacement.length));
      }
      dispatchReplacement(tr, dispatch, view);
    }
    return true;
  };
}

/** Whether the writer may replace any of the matches, read until one is found. */
export function anyReplaceable(state: EditorState, list: MatchList): boolean {
  for (const match of eachMatch(list)) if (isMatchReplaceable(state, match)) return true;
  return false;
}

function replaceAllPlan(state: EditorState, replacement: string, scope: SearchScope) {
  const matches = searchState(state, scope)?.matches ?? [];
  const eligible = replaceableMatches(state, matches);
  const tr = state.tr;
  let replaced = 0;
  let locked =
    eligible.length === matches.length
      ? 0
      : matches.filter((match) => isEditRangeLocked(state, match)).length;
  for (const { match, marks } of eligible.toReversed()) {
    // A host policy may depend on content changed by a preceding replacement.
    if (tr.doc !== state.doc && isEditRangeLocked(state, match, tr.doc)) {
      locked += 1;
      continue;
    }
    const count = tr.steps.length;
    replaceMarkedText(tr, { ...match, marks }, replacement);
    if (tr.steps.length > count) replaced += 1;
  }
  noteReplacedAll(tr);
  return {
    tr: scope === 'find' ? tr.scrollIntoView() : tr,
    count: { replaced, skipped: matches.length - replaced, locked },
  };
}

/** How many replacements committed, and how many results were skipped, including locked ones. */
export interface ReplacementCount {
  readonly replaced: number;
  readonly skipped: number;
  readonly locked: number;
}

/** Replace all on a live view. Announce only the count accepted by the editor or host. */
export function replaceAllMatchesWithResult(
  view: EditorView,
  replacement: string,
  {
    scope = 'find',
    onCommit,
  }: { scope?: SearchScope; onCommit?: (count: ReplacementCount) => void } = {},
): ReplacementCount & { status: DispatchStatus } {
  const { tr, count } = replaceAllPlan(view.state, replacement, scope);
  const status = !tr.docChanged
    ? 'refused'
    : dispatchWithReceipt(view, tr, {
        dispatch: (change) => dispatchReplacement(change, view.dispatch, view),
        onCommit: () => onCommit?.(count),
      });
  if (status === 'committed') return { status, ...count };
  return { status, replaced: 0, locked: count.locked, skipped: count.skipped + count.replaced };
}

/** Replaces each match of a search the writer may replace, as one change; the others stay found. */
export function replaceAllMatches(replacement: string, scope: SearchScope = 'find'): Command {
  return (state, dispatch, view) => {
    if (!dispatch) return anyReplaceable(state, searchState(state, scope)?.list ?? NO_MATCHES);
    const { tr } = replaceAllPlan(state, replacement, scope);
    if (!tr.docChanged) return false;
    dispatchReplacement(tr, dispatch, view);
    return true;
  };
}

/**
 * Leaves a search for the document: its matches stay found but no longer marked, until the search
 * is set or moved again, and the current match is selected in the document and brought into view.
 */
export function leaveSearch(scope: SearchScope = 'find'): Command {
  return (state, dispatch) => {
    const search = searchState(state, scope);
    if (!search) return false;
    if (dispatch) {
      const tr = state.tr
        .setMeta(searchKeys[scope], { hidden: true })
        .setMeta('addToHistory', false);
      const match = getMatchAt(search.list, search.current);
      if (match) tr.setSelection(TextSelection.create(tr.doc, match.from, match.to));
      dispatch(tr.scrollIntoView());
    }
    return true;
  };
}
