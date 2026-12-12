// The search pane: the base library's SearchPane over the search pane's own search plugin
// (`createSearch('pane')`), apart from the find bar's, listing every match in the text around it,
// under the heading it is in, and replacing them while the writer can edit. It searches once the
// reader pauses typing, takes the reader to a match without moving the caret, and announces how
// many matches Replace all replaced. It sits beside the document, inside the editor or given the
// editor's context, and draws again only when its search, its results or what may be replaced
// change.

import { Announcer, useAnnounce } from '@flamboyantengineer/ui-components/announcer';
import type { Key } from '@flamboyantengineer/ui-components/core';
import { SearchPane, type SearchPaneHandle } from '@flamboyantengineer/ui-components/search-pane';
import type { Command } from 'prosemirror-state';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  leaveSearch,
  listSearchResults,
  replaceAllMatchesWithResult,
  replaceMatch,
  revealMatchAt,
  setSearch,
} from '../../engine/index.js';
import { searchState } from '../../engine/search.js';
import type { TemplateFile } from '../../model/index.js';
import { focusDocument } from '../../utils/document-focus.js';
import { searchControlState, searchOptionsOf } from '../../utils/search-options.js';
import { type EditorContext, useEditorPart } from '../document-editor/document-editor.js';
import { useEditorPanesContext } from './document-panels.js';
import { GivenEditor } from './given-editor.js';

/** What the search pane searches. */
export interface DocumentSearchPaneProps {
  /** The editor searched; the editor holding the pane by default. */
  context?: EditorContext | null | undefined;
  /** The template the headings the results are under are numbered by. */
  template?: TemplateFile | undefined;
  /**
   * Called as the reader leaves the pane by Escape, after the matches are unmarked and the
   * document focused at the current match; the query and the results stay.
   */
  onClose?: (() => void) | undefined;
  className?: string | undefined;
}

// How long the reader pauses typing before the pane searches, in milliseconds.
const searchDelay = 250;

// How many results the pane shows at once, the others behind Show earlier and Show more.
const MOUNTED_RESULTS = 500;

/** A match as the pane lists it. */
interface ShownResult {
  readonly id: number;
  readonly source: string;
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly isReplaceable: boolean;
}

/** What the pane shows of a state: its search, its matches and whether they may be replaced. */
interface ShownSearch {
  readonly view: EditorContext['view'];
  readonly labels: EditorContext['labels'];
  readonly query: string;
  readonly selected: ReadonlySet<Key>;
  readonly current: number;
  readonly results: readonly ShownResult[];
  readonly canReplace: boolean;
}

const NO_RESULTS: readonly ShownResult[] = [];

// The pane's search on a state, and its matches, none without a query.
function searchShown(
  { state, view, labels, isEditable }: EditorContext,
  template: TemplateFile | undefined,
): ShownSearch {
  const { query, selected, current } = searchControlState(state, 'pane');
  const results = searchState(state, 'pane')?.query
    ? listSearchResults(state, { scope: 'pane', template }).map((result) => ({
        id: result.index,
        source: result.source,
        start: result.start,
        end: result.end,
        label: result.heading ?? labels.searchNoSection,
        isReplaceable: result.replaceable,
      }))
    : NO_RESULTS;
  return { view, labels, query, selected, current, results, canReplace: isEditable };
}

const sameResult = (a: ShownResult, b: ShownResult | undefined) =>
  a.id === b?.id &&
  a.source === b.source &&
  a.start === b.start &&
  a.end === b.end &&
  a.label === b.label &&
  a.isReplaceable === b.isReplaceable;

const sameSearch = (a: ShownSearch, b: ShownSearch) =>
  a.view === b.view &&
  a.labels === b.labels &&
  a.query === b.query &&
  a.current === b.current &&
  a.canReplace === b.canReplace &&
  a.selected.size === b.selected.size &&
  [...a.selected].every((key) => b.selected.has(key)) &&
  a.results.length === b.results.length &&
  a.results.every((result, index) => sameResult(result, b.results[index]));

// A query the reader typed that the editor does not show yet: waiting for the pause, or searched
// (`sent`) and waiting for the editor's state to reach the pane.
interface Draft {
  /** The document it was typed for; none when the pane had no document yet. */
  readonly owner: HTMLElement | undefined;
  readonly query: string;
  readonly sent: boolean;
}

// Whether a draft is over: typed for a document the pane has left, or shown by the editor.
const isOver = (draft: Draft, owner: HTMLElement | undefined, shown: string) =>
  (draft.owner !== undefined && draft.owner !== owner) || (draft.sent && draft.query === shown);

// The query the reader is typing, searched once they pause (`search`) and held until the editor
// shows it (`shown`), since the editor's state reaches the pane in a later render than the search;
// `typed` is null while none is held. A query typed before the pane has the document (`owner`)
// waits for it, and the pause then runs from its arrival.
function useDebouncedQuery(
  { owner, shown }: { owner: HTMLElement | undefined; shown: string },
  search: (query: string) => boolean,
) {
  const [draft, setDraft] = useState<Draft | null>(null);
  if (draft && isOver(draft, owner, shown)) setDraft(null);
  // Holds a query just searched until the editor shows it; one that was not searched is dropped.
  const hold = (query: string, searched: boolean) =>
    setDraft(searched ? { owner, query, sent: true } : null);
  const send = useEffectEvent((query: string) => hold(query, search(query)));
  useEffect(() => {
    if (!draft || draft.sent || !owner) return undefined;
    const timer = setTimeout(() => send(draft.query), searchDelay);
    return () => clearTimeout(timer);
  }, [draft, owner]);
  return {
    typed: draft?.query ?? null,
    type: (query: string) => {
      // An emptied box is searched at once.
      if (query) setDraft({ owner, query, sent: false });
      else hold(query, search(query));
    },
    hold,
    drop: () => setDraft(null),
  };
}

// The pane's element and handle, which the editor's find keys move focus with.
function useAttachedHandle() {
  const handle = useRef<SearchPaneHandle>(null);
  const element = useRef<HTMLDivElement>(null);
  const panes = useEditorPanesContext();
  useEffect(() => {
    if (!panes || !element.current) return undefined;
    return panes.attachSearch(element.current, {
      focusQuery: () => handle.current?.focusQuery(),
      focusReplacement: () => handle.current?.focusReplacement(),
    });
  }, [panes]);
  return { handle, element };
}

// The pane inside its announcer.
function SearchPaneBody({ shown, ...props }: DocumentSearchPaneProps & { shown: ShownSearch }) {
  const { results, query, selected, current, labels, view, canReplace } = shown;
  const { handle, element } = useAttachedHandle();
  const announce = useAnnounce();
  // Runs a command on the view without taking focus from the pane.
  const run = (command: Command) => (view ? command(view.state, view.dispatch, view) : false);
  const search = (next: string, keys: ReadonlySet<Key> = selected) =>
    run(setSearch(next, searchOptionsOf(keys), 'pane'));
  const pending = useDebouncedQuery({ owner: view?.dom, shown: query }, search);
  const typed = pending.typed ?? query;
  const replaceAll = (replacement: string) => {
    if (view)
      replaceAllMatchesWithResult(view, replacement, {
        scope: 'pane',
        onCommit: ({ replaced, locked }) => announce(labels.replacedCount(replaced, locked)),
      });
  };
  return (
    <SearchPane
      className={props.className}
      label={labels.searchDocument}
      query={typed}
      onQueryChange={pending.type}
      options={[
        { id: 'case', label: labels.matchCase },
        { id: 'word', label: labels.wholeWord },
      ]}
      selectedOptions={selected}
      onSelectedOptionsChange={(keys: Set<Key>) => pending.hold(typed, search(typed, keys))}
      status={pending.typed !== null ? 'pending' : query ? 'ready' : 'idle'}
      results={results}
      maxMountedResults={MOUNTED_RESULTS}
      handleRef={handle}
      ref={element}
      currentKey={current >= 0 ? current : null}
      onCurrentKeyChange={(key) => run(revealMatchAt(Number(key), 'pane'))}
      replaceMode={canReplace ? 'hidable' : 'none'}
      onReplace={canReplace ? (replacement) => run(replaceMatch(replacement, 'pane')) : undefined}
      onReplaceAll={canReplace ? replaceAll : undefined}
      onClose={() => {
        // Escape leaves the results listed and the query kept, unmarks the matches in the
        // document and takes the writer there, at the current match.
        pending.drop();
        run(leaveSearch('pane'));
        if (view) focusDocument(view);
        props.onClose?.();
      }}
    />
  );
}

/** Searches the document and lists the matches, replacing them while the writer can edit. */
export function DocumentSearchPane(props: DocumentSearchPaneProps) {
  return (
    <GivenEditor context={props.context}>
      <SearchPaneOfEditor {...props} />
    </GivenEditor>
  );
}

function SearchPaneOfEditor(props: DocumentSearchPaneProps) {
  const { template } = props;
  const select = useCallback((editor: EditorContext) => searchShown(editor, template), [template]);
  const shown = useEditorPart(select, sameSearch);
  if (!shown) return null;
  return (
    <Announcer>
      <SearchPaneBody {...props} shown={shown} />
    </Announcer>
  );
}
