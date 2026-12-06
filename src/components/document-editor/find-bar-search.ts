// The find bar's search of what the writer types in its box: searched once the box has drawn the
// key, after the next frame, and only the latest query typed by then, so a letter shows at once
// however long the search of a long document takes (DOCE-SEARCH-2.1). A search set meanwhile by
// someone else, as a host, wins over the one waiting.

import type { EditorView } from 'prosemirror-view';
import { useEffect, useMemo, useRef } from 'react';
import { type SearchOptions, setSearch } from '../../engine/index.js';
import { searchState } from '../../engine/search.js';

interface Waiting {
  readonly query: string;
  readonly options: SearchOptions;
  /** The query the find bar's search had when the first key of those waiting was typed. */
  readonly base: string;
  readonly cancel: () => void;
}

/** What the find bar does with a typed query. */
export interface TypedSearch {
  /** Searches a query soon, in place of one waiting. */
  search(query: string, options: SearchOptions): void;
  /** Searches the query waiting now, before a command that reads the search. */
  flush(): void;
  /** Drops the query waiting. */
  cancel(): void;
  /**
   * The query the search is headed to: the one waiting, unless someone else set another since;
   * `shown` without a view.
   */
  headedTo(shown: string): string;
}

// Each view's find bar search, so a find key pressed anywhere in the editor searches the query
// typed before it steps.
const typedSearches = new WeakMap<EditorView, TypedSearch>();

/** Searches the query typed in a view's find bar and still waiting, before a key that steps. */
export function flushTypedSearch(view: EditorView): void {
  typedSearches.get(view)?.flush();
}

/** The find bar's search of typed queries on a view. */
export function useTypedSearch(view: EditorView | null): TypedSearch {
  const waiting = useRef<Waiting | null>(null);
  const typed = useMemo<TypedSearch>(() => {
    const cancel = () => {
      waiting.current?.cancel();
      waiting.current = null;
    };
    const flush = () => {
      const due = waiting.current;
      cancel();
      if (!due || !view || view.isDestroyed) return;
      // Someone else set the search meanwhile: theirs shows.
      if ((searchState(view.state)?.query ?? '') !== due.base) return;
      setSearch(due.query, due.options)(view.state, view.dispatch, view);
    };
    const search = (query: string, options: SearchOptions) => {
      const owner = view?.dom.ownerDocument.defaultView;
      if (!view || !owner) return;
      const base = waiting.current?.base ?? searchState(view.state)?.query ?? '';
      waiting.current?.cancel();
      let timer = 0;
      const frame = owner.requestAnimationFrame(() => {
        timer = owner.setTimeout(flush, 0);
      });
      const stop = () => {
        owner.cancelAnimationFrame(frame);
        owner.clearTimeout(timer);
      };
      waiting.current = { query, options, base, cancel: stop };
    };
    const headedTo = (shown: string) => {
      const now = view ? (searchState(view.state)?.query ?? '') : shown;
      const due = waiting.current;
      return due && due.base === now ? due.query : now;
    };
    return { search, flush, cancel, headedTo };
  }, [view]);
  useEffect(() => {
    if (view) typedSearches.set(view, typed);
    return () => {
      typed.cancel();
      if (view && typedSearches.get(view) === typed) typedSearches.delete(view);
    };
  }, [view, typed]);
  return typed;
}
