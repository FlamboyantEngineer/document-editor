// The editor's find bar: the base library's FindBar over the find bar's own search plugin
// (`createSearch('find')`), with matching case and whole words, and Replace and Replace all while
// the writer can edit. Mod-F opens it at its find box and Mod-H at its replacement, from anywhere
// in the editor, seeded with the selected text. It takes focus only when asked to, never as the
// document changes. Closing it clears its matches and returns focus to the document.

import type { Key } from '@flamboyantengineer/ui-components/core';
import { FindBar } from '@flamboyantengineer/ui-components/find-bar';
import type { EditorView } from 'prosemirror-view';
import { memo, type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getMatchAt,
  getSearchSeed,
  getShortcuts,
  isMatchReplaceable,
  isShortcutPress,
  replaceAllMatches,
  replaceMatch,
  selectNextMatch,
  selectPreviousMatch,
  setSearch,
} from '../../engine/index.js';
import { anyReplaceable, searchState } from '../../engine/search.js';
import { isKeyTaken } from '../../engine/taken-keys.js';
import { focusDocument } from '../../utils/document-focus.js';
import { nodeOf } from '../../utils/is-element.js';
import { searchControlState, searchOptionsOf } from '../../utils/search-options.js';
import type { EditorPanes } from '../document-panels/document-panels.js';
import type { EditorContext } from './editor-context.js';
import { useEditorPart } from './editor-store.js';
import { flushTypedSearch, type TypedSearch, useTypedSearch } from './find-bar-search.js';

/** Which box of the find bar a request focuses: the find box, or the replacement box. */
export type FindBarMode = 'find' | 'replace';

/** One request to show the find bar; each is a new object, so asking again focuses again. */
export interface FindRequest {
  readonly mode: FindBarMode;
}

interface DocumentFindBarProps {
  /** The latest request, whose box the bar focuses. */
  request: FindRequest;
  onClose: () => void;
  className?: string | undefined;
}

// Whether the writer may replace the current match, and any match.
function replaceability(state: EditorContext['state']) {
  const search = searchState(state);
  const current = search && getMatchAt(search.list, search.current);
  return {
    current: Boolean(current && isMatchReplaceable(state, current)),
    any: search ? anyReplaceable(state, search.list) : false,
  };
}

/**
 * Where the editor finds text (DOCE-SEARCH-2.1): `bar` opens its find bar above the document with
 * Mod-F, `pane` sends the find and replace keys to the side panel's search pane, and `none` leaves
 * them to the browser.
 */
export type DocumentFindMode = 'bar' | 'pane' | 'none';

/**
 * The find bar's requests: `open` shows it at a box, seeding its search with the selected text,
 * null while the editor has no find bar; `close` hides it. Mod-F and Mod-H anywhere in the
 * editor's root open it (`useFindShortcuts`).
 */
export function useFindBar(
  rootRef: RefObject<HTMLElement | null>,
  view: EditorView | null,
  { find = 'none', panes }: { find: DocumentFindMode | undefined; panes: EditorPanes },
) {
  const [request, setRequest] = useState<FindRequest | null>(null);
  const opened = useRef(false);
  if (find !== 'bar' && request) setRequest(null);
  useEffect(() => {
    if (find === 'bar' || !opened.current) return;
    opened.current = false;
    if (view && !view.isDestroyed && searchState(view.state)?.query) {
      setSearch('')(view.state, view.dispatch, view);
    }
  }, [find, view]);
  const open = useMemo(() => {
    if (find === 'none') return null;
    const scope = find === 'pane' ? 'pane' : 'find';
    return (mode: FindBarMode = 'find') => {
      // With `find: 'pane'` a side panel takes the request when it can show the search pane.
      if (scope === 'pane' && !panes.focusSearch(mode)) return false;
      const seed = view ? getSearchSeed(view.state) : null;
      if (view && seed) {
        const options = searchState(view.state, scope)?.options;
        setSearch(seed, options, scope)(view.state, view.dispatch, view);
      }
      if (scope === 'find') {
        opened.current = true;
        setRequest({ mode });
      }
      return true;
    };
  }, [find, panes, view]);
  const close = useCallback(() => {
    opened.current = false;
    setRequest(null);
  }, []);
  useFindShortcuts(rootRef, view, { open, close: request ? close : null });
  return { request, open, close };
}

// The find bar's keys, which the table holds, besides those the document already took.
type FindKey = 'find' | 'replace' | 'find-next' | 'find-previous';
const FIND_KEYS: readonly FindKey[] = ['find', 'replace', 'find-next', 'find-previous'];

// The find bar's keys anywhere in the editor: the find key opens it at its find box, the replace
// key at its replacement (at the find box while the reader cannot replace); while it searches,
// find next and previous step through its matches, and Esc in the document closes it. A key
// something inside the editor already handled, as the search pane does these, is left alone.
function useFindShortcuts(
  rootRef: RefObject<HTMLElement | null>,
  view: EditorView | null,
  bar: { open: ((mode?: FindBarMode) => boolean) | null; close: (() => void) | null },
) {
  const { open, close } = bar;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !open || !view) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (view.isDestroyed) return;
      // The engine prevents every Escape's default in the document, so one something there took
      // is told apart (`takeKey`).
      if (event.key === 'Escape' && view.dom.contains(nodeOf(event.target))) {
        if (close && !isKeyTaken(event)) closeFindBar(view, close);
        return;
      }
      if (event.defaultPrevented) return;
      const table = getShortcuts(view.state);
      const id = FIND_KEYS.find((each) => isShortcutPress(table, each, event));
      // A key nothing opens on is left to the browser, as its own find.
      if (id && runFindKey(view, id, { open, searching: close !== null })) event.preventDefault();
    };
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [rootRef, view, open, close]);
}

// Runs a find key: whether it did anything. Next and previous step only while the bar searches.
function runFindKey(
  view: EditorView,
  id: FindKey,
  { open, searching }: { open: (mode?: FindBarMode) => boolean; searching: boolean },
) {
  if (id === 'find' || id === 'replace') return open(id);
  if (!searching) return false;
  // A query typed in the box and not yet searched is searched first, and stepped through.
  flushTypedSearch(view);
  if (!searchState(view.state)?.query) return false;
  const step = id === 'find-next' ? selectNextMatch : selectPreviousMatch;
  step(view.state, view.dispatch, view);
  return true;
}

// Closes the find bar: its matches go, and focus returns to the document.
function closeFindBar(view: EditorView, close: () => void) {
  setSearch('')(view.state, view.dispatch, view);
  close();
  focusDocument(view);
}

// What the find box shows: what the writer typed, at once, until the context shows it. The context
// follows the document a render later (DOCE-EDITOR-1.7), and a box fed from it alone is written
// back over each key with the query before it, which sends the caret to the box's end.
function useTypedQuery(searching: TypedSearch, query: string) {
  const [draft, setDraft] = useState<{ typed: string; seen: string } | null>(null);
  if (draft && draft.seen !== query) {
    // The context moved on: to what was typed, to a query typed on the way there, which the
    // search has already left behind or is about to, or to a search someone else set, which then
    // shows.
    const searched = searching.headedTo(query);
    const isOnTheWay = query !== draft.typed && searched === draft.typed;
    setDraft(isOnTheWay ? { typed: draft.typed, seen: query } : null);
  }
  return {
    shown: draft ? draft.typed : query,
    type: (typed: string) => setDraft({ typed, seen: query }),
  };
}

// What the find bar shows for a state: its search, the matches' count and the current one, and
// what the writer may replace. Compared by value, so a key that leaves them draws nothing.
interface FindShown {
  readonly view: EditorView | null;
  readonly labels: EditorContext['labels'];
  readonly query: string;
  readonly selected: ReadonlySet<Key>;
  readonly current: number;
  readonly matchCount: number;
  readonly canReplace: boolean;
  readonly replaceCurrent: boolean;
  readonly replaceAny: boolean;
}

function findShown(context: EditorContext): FindShown {
  const { query, selected, current, matchCount } = searchControlState(context.state, 'find');
  const canReplace = context.isEditable && !context.locked;
  const replaceable = canReplace ? replaceability(context.state) : { current: false, any: false };
  return {
    view: context.view,
    labels: context.labels,
    query,
    selected,
    current,
    matchCount,
    canReplace,
    replaceCurrent: replaceable.current,
    replaceAny: replaceable.any,
  };
}

const sameKeys = (a: ReadonlySet<Key>, b: ReadonlySet<Key>) =>
  a.size === b.size && [...a].every((key) => b.has(key));

const sameFind = (a: FindShown, b: FindShown) =>
  a.view === b.view &&
  a.labels === b.labels &&
  a.query === b.query &&
  sameKeys(a.selected, b.selected) &&
  a.current === b.current &&
  a.matchCount === b.matchCount &&
  a.canReplace === b.canReplace &&
  a.replaceCurrent === b.replaceCurrent &&
  a.replaceAny === b.replaceAny;

/** The find bar, searching the document the editor shows, drawn only when what it shows changes. */
export const DocumentFindBar = memo(function DocumentFindBar(props: DocumentFindBarProps) {
  const shown = useEditorPart(findShown, sameFind);
  return shown ? <ShownFindBar {...props} shown={shown} /> : null;
});

function ShownFindBar({
  request,
  onClose,
  className,
  shown,
}: DocumentFindBarProps & { shown: FindShown }) {
  const { labels, view, query, selected, current, matchCount, canReplace } = shown;
  const searching = useTypedSearch(view);
  const typed = useTypedQuery(searching, query);
  const findRef = useRef<HTMLInputElement>(null);
  const replacementRef = useRef<HTMLInputElement>(null);
  // Focuses the requested box once per request, so the document's changes never take focus back.
  useEffect(() => {
    const input = (request.mode === 'replace' && replacementRef.current) || findRef.current;
    input?.focus();
    input?.select();
  }, [request]);
  // Runs a command without taking focus from the find bar, once the query typed is searched.
  const run = (command: Parameters<EditorContext['run']>[0]) => {
    searching.flush();
    if (view) command(view.state, view.dispatch, view);
  };
  return (
    <FindBar
      className={className}
      label={labels.find}
      query={typed.shown}
      onQueryChange={(next) => {
        typed.type(next);
        searching.search(next, searchOptionsOf(selected));
      }}
      matchCount={query ? matchCount : undefined}
      currentIndex={current}
      onNext={() => run(selectNextMatch)}
      onPrevious={() => run(selectPreviousMatch)}
      options={[
        { id: 'case', label: labels.matchCase },
        { id: 'word', label: labels.wholeWord },
      ]}
      selectedOptions={selected}
      onSelectedOptionsChange={(keys: Set<Key>) =>
        run(setSearch(typed.shown, searchOptionsOf(keys)))
      }
      {...(canReplace
        ? {
            onReplace: (replacement: string) => run(replaceMatch(replacement)),
            onReplaceAll: (replacement: string) => run(replaceAllMatches(replacement)),
            isReplaceDisabled: !shown.replaceCurrent,
            isReplaceAllDisabled: !shown.replaceAny,
            replacementInputRef: replacementRef,
          }
        : {})}
      inputRef={findRef}
      onClose={() => {
        searching.cancel();
        if (view) closeFindBar(view, onClose);
        else onClose();
      }}
    />
  );
}
