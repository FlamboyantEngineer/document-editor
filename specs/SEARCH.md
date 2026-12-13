# Search

Finding and replacing text in a document. Two searches run side by side, each a plugin with its own state: the find bar's and the search pane's. Each keeps the reader's query and its matches, so the find bar and the pane never show each other's search.

## DOCE-SEARCH-1 - Finding

### DOCE-SEARCH-1.1 - Matches

`createSearch()` shall keep a query (`setSearch(query, { caseSensitive, wholeWord })`, out of the history) and its matches in every text block of the document, page headers, footers and footnote areas left out, an inline node read as the text it shows (DOCE-SEARCH-1.6) and matched whole, ignoring case unless asked and matching whole words only when asked, a word going on through letters, numbers and the marks combining with them; each match is marked by a decoration carrying `data-search-match`, `current` for the current match and `match` otherwise. The first current match is the first one containing the start of the selection or beginning after it. A match ending at the start of the selection is passed over unless the search wraps. The matches follow every change; a change that only types text (`isInlineTextOnly`) searches again only the text blocks it touched and maps the other matches, walking no other block. Search maps displayed offsets by inline child so long text runs use one position range each. An empty query, or one of spaces alone, clears them. The matches are kept in runs of a few hundred (`list`, read by `getMatchAt(list, index)`; `matches` gives them all as one array, built when first read), so a change that only types text costs the same however many matches the document holds: the matches before the first typed block are kept, those after the last are moved whole by the change in size, and only the typed blocks' are found again. The count, the current match and replacing stay exact. The marks are redrawn only in the typed blocks and around the current match that moved.

By default, the editor shall search the displayed reading (DOCE-EDITOR-6.5), including the previews and headings of results. A change of reading refreshes active searches. A host may explicitly request the stored text with `setSearch(query, { model: true })`. A search without an editor reading uses all revisions. Match positions always address the stored document. A result across hidden content carries its visible `parts` and marks only those runs. The incremental typing rule above applies to the stored reading. When projecting changes alters the document, refresh matches against the new reading.

Implementation: `src/engine/search.ts`, `src/engine/search-state.ts`, `src/engine/search-matches.ts`, `src/engine/search-text.ts`, `src/engine/editor-reading.ts`, `src/engine/search-reading.ts`, `src/engine/suggestion-reading.ts`, `src/engine/search-results.ts`, `src/components/document-editor/layout-markup.ts`
Verification: `src/engine/search.test.ts`, `src/engine/search-matches.test.ts`, `src/engine/search-drawn.test.ts`, `src/engine/host-domain-recipe.test.ts`, `e2e/chrome-typing.performance.spec.ts`, `src/engine/editor-reading.test.ts`

### DOCE-SEARCH-1.2 - Moving between matches

`selectNextMatch` and `selectPreviousMatch` shall make the next or previous match current, wrapping around, select it and scroll it into view, from the find bar too, where the selection reveal brings it to the middle of the view (DOCE-EDITING-2.12); both are refused without matches.

Implementation: `src/engine/search.ts`
Verification: `src/engine/search.test.ts`, `e2e/reveal.spec.ts`

### DOCE-SEARCH-1.3 - Replacing

`replaceMatch(replacement)` shall put the replacement in place of the current match, keeping the marks on its first character, including a non-inclusive comment anchor, and put the caret after it; the first match starting after the replacement becomes current, the first of all when none does, so a replacement that holds the query is not matched again and the match before it is not gone back to. A single replacement of stored text searches only the changed block, just as typing does (DOCE-SEARCH-1.1). `replaceAllMatches(replacement)` puts it in place of every match, as one change, keeping each match’s marks the same way; the matches it may replace (`replaceableMatches`) and their marks are read in one walk of the document. After a replace all, each search finds its matches again in the document (`noteReplacedAll`) rather than following the replacements as typing, its current match the first at or after where its current match was. Replacing every one of 5,000 matches of the long stress document shall apply its change with every plugin of a session's state in under 300 ms on the reference runner, and take under 450 ms with building the change, whose one step per match ProseMirror makes in time that grows with the document (`src/engine/search-perf.test.ts`, in `npm run test:guard-budgets`).

A hit spanning hidden content remains available for navigation. Neither replacement command may replace it because a single edit would also replace the hidden content. For a live view, `replaceAllMatchesWithResult(view, replacement, { scope, onCommit })` returns a status (`committed`, `pending` or `refused`), the committed replacement count, the skipped count and the number of locked matches. The callback receives the final counts once on commitment. The command form remains suitable for command chains.

Implementation: `src/engine/search.ts`, `src/engine/search-state.ts`, `src/engine/search-text.ts`, `src/engine/replace-text.ts`, `src/engine/dispatch-receipt.ts`
Verification: `src/engine/search.test.ts`, `src/engine/search-perf.test.ts`, `e2e/search.spec.ts`, `src/engine/editor-reading.test.ts`

### DOCE-SEARCH-1.4 - Locked content

A match with any locked position (DOCE-EDITING-4.1), or in content the host owns (`isHostContentAt`, DOCE-EMBEDS-2.1), shall stay found but never be replaced. Search applies the same range check as the edit lock. `replaceMatch` refuses the protected match and `replaceAllMatches` replaces the others and is refused when only protected matches remain. Replace All also skips matches a host lock protects during replacement. Each replacement closes its own undo step, including any changes appended to it by plugins. Undoing adjacent typing first leaves the replacement in place. The default editing plugins preserve this boundary when a host queues the replacement transaction and applies it later, across metadata notifications and editor reconfiguration. A host that assembles its own plugins and queues transactions installs `createDocumentHistory(options?)` in the usual history slot. It accepts ProseMirror history options and works with the standard undo and redo commands.

An editable document keeps its replacement controls mounted while a result is locked. Only the current replacement is disabled if another eligible hit remains.

Implementation: `src/engine/search.ts`
Verification: `src/engine/search.test.ts`, `e2e/search.spec.ts`, `src/engine/editor-reading.test.ts`

### DOCE-SEARCH-1.5 - Two searches

`createSearch('pane')` shall keep the search pane's search apart from the find bar's (`createSearch()`, the `find` scope): its own query, options, matches and current match, set, revealed and replaced by the same commands given the `pane` scope (`setSearch(query, options, 'pane')`, `replaceMatch(replacement, 'pane')`, `replaceAllMatches(replacement, 'pane')`), and marked by decorations carrying `data-search-result` instead of `data-search-match`. A change to one search never changes the other's query or current match. Replacing from the pane leaves the selection where it was. The editor installs both; the state its pages are laid out from runs neither.

Implementation: `src/engine/search.ts`, `src/components/document-editor/use-document-layout.ts`, `src/components/document-editor/start-paging.ts`
Verification: `src/engine/search.test.ts`, `e2e/search.spec.ts`

### DOCE-SEARCH-1.6 - Inline nodes

An inline node shall be searched as the text it shows: its `leafText`, the text it holds, such as a template variable's value, or the text its rendering writes, such as a mention's `@` and name; one object character when it shows none. A match that covers any part of an inline node covers all of it. Text hits mapping to the same range count as one result and receive one highlight. `replaceMatch` refuses a match covering an inline node (`isMatchReplaceable`), and `replaceAllMatches` leaves it. For a fixed variable, the document’s stored value takes precedence over older text in the node. A search, its seed and its result previews use the same value.

Implementation: `src/engine/search-text.ts`
Verification: `src/engine/search.test.ts`

### DOCE-SEARCH-1.7 - Seeding from the selection

`getSearchSeed(state)` shall give the text the selection holds in one text block, inline nodes read as the text they show, as the query a search starts with; null for an empty selection, a selection across blocks, a blank one or one longer than 200 characters.

Selection text for the seed shall follow the active reading, omitting hidden revisions.

Implementation: `src/engine/search-text.ts`, `src/engine/editor-reading.ts`
Verification: `src/engine/search.test.ts`, `src/engine/editor-reading.test.ts`

### DOCE-SEARCH-1.8 - Marks near the view

Above a thousand matches (`MARKED_ALL_LIMIT`), a search shall mark only the matches of a drawn range around the part of the document the reader sees, a screen's worth of matches before and after it, and always the current match; the count and every command still read all the matches. As the reader scrolls or the view is resized past the drawn range, the next frame moves it to where the reader now is, out of the history. Before a view tells where the reader is, the thousand matches around the current one are marked. At a thousand matches or fewer every match is marked. Each search keeps its own drawn range, so the find bar's and the search pane's follow the reader alike.

Implementation: `src/engine/search-drawn.ts`, `src/engine/search-shown.ts`, `src/engine/search-state.ts`
Verification: `src/engine/search-drawn.test.ts`, `e2e/search.spec.ts`

## DOCE-SEARCH-2 - The find bar

### DOCE-SEARCH-2.1 - Finding in the editor

With `find="bar"` (`DocumentFindMode`: `bar`, `pane` to send the find keys to the side panel's search pane, or `none`, the default, to leave them to the browser), the editor shall show the base library's `FindBar` below the toolbar (`de-document-editor__find`, named by the `find` label) when asked (DOCE-SEARCH-2.2): it searches as the reader types, counts the matches and shows the current one, steps through them with Enter and Shift+Enter, offers matching case and whole words, and, while the writer can edit, Replace and Replace all, each disabled while no match it would change may be replaced (DOCE-SEARCH-1.4, DOCE-SEARCH-1.6). It takes focus only when asked to show, never as the document changes, so the writer can go on typing in the document. Its query and options are the find bar's search (DOCE-SEARCH-1.5), which a host may also set, apart from the search pane's. The box shall show each key where the writer typed it, at once, though the bar follows the document a render later (DOCE-EDITOR-1.7), and a search set otherwise once the bar follows it. The search of what the writer types runs after the box has drawn the key, in the next frame, and only for the latest query typed by then, so a letter shows at once however long searching a long document takes; a search set meanwhile by a host wins over the one waiting, and stepping, replacing or closing first runs or drops it. Closing it clears its matches and returns focus to the document: to the editor's view while it takes focus, else, for a reader, to the document's scroller, so the editor's keys still reach it.

The replacement field stays mounted in an editable document as the current match moves into a locked range. Moving between results preserves the focused field and its value. A read-only document offers no replacement field.

Implementation: `src/components/document-editor/document-find-bar.tsx`, `src/components/document-editor/find-bar-search.ts`, `src/components/document-editor/editor-chrome.tsx`, `src/utils/search-options.ts`, `labs/reference/editor-chrome.css`
Verification: `src/components/document-editor/document-find-bar.test.tsx`, `e2e/search.spec.ts`

### DOCE-SEARCH-2.2 - Opening the find bar

The shortcut table's `find` key (Mod-F by default) anywhere in the editor, in the document, the toolbar, a side panel or the find bar itself, shall show the find bar with its find box focused and its text selected, and its `replace` key (Mod-H by default, Cmd+Shift+H on a Mac) shows it with its replacement box focused while the writer can edit, its find box otherwise; a key something inside the editor already handled is left alone, as the search pane takes Mod-F and Mod-H to its own boxes. Opening seeds the find bar's search with the selected text (DOCE-SEARCH-1.7), keeping its options. The menubar's Find and the handle's `openFind(mode)` (`find` or `replace`) open it the same way; `openFind` returns false while the editor has no find bar. With `find: 'pane'` the same keys, the menubar's Find and `openFind` go to the side panel's search pane instead and no find bar shows: the panel holding the pane expands and selects it, and once it shows, its query is focused with its text selected (`find`) or its replace controls shown with the replacement focused (`replace`), its search seeded with the selected text and searched at once; while no panel holding the pane has room to expand, the key is left to the browser and `openFind` returns false. With room again, the next key press opens and focuses the search pane. Changing an open inline bar to pane routing or disabling Find closes the bar and clears its matches. Enabling the inline bar again waits for a new request.

Implementation: `src/components/document-editor/document-find-bar.tsx`, `src/components/document-editor/document-editor.tsx`, `src/components/document-editor/editor-handle.ts`, `src/components/document-editor/use-editor-engine.ts`, `src/components/document-panels/document-panels.ts`
Verification: `src/components/document-editor/document-find-bar.test.tsx`, `src/components/document-panels/document-search-routing.test.tsx`, `e2e/search.spec.ts`, `e2e/panels.spec.ts`

### DOCE-SEARCH-2.3 - Stepping and closing by key

While the find bar shows a query, the shortcut table's `find-next` key (F3 and Mod-G by default) and `find-previous` key (Shift+F3 and Mod-Shift-G) anywhere in the editor, in the document or the find bar's boxes, shall select the next or the previous match as the bar's own buttons do; without a query, or with the bar closed, the keys are left to the browser. Escape in the document shall close an open find bar, keeping focus in the document, unless something in the document took that Escape first: a typed menu (DOCE-EDITOR-4.22), the host's keymap, the toolbar over selected text (DOCE-EDITOR-4.21), an inline completion or a table drag. As the engine prevents the default of every Escape that reaches it, each of these notes the key press it took (`takeKey`), and the find bar reads that (`isKeyTaken`), not `defaultPrevented`.

Implementation: `src/components/document-editor/document-find-bar.tsx`, `src/components/document-editor/find-bar-search.ts`, `src/components/document-editor/selection-toolbar.tsx`, `src/utils/document-focus.ts`, `src/engine/taken-keys.ts`, `src/components/document-editor/editor-body.tsx`, `src/components/document-editor/use-table-drag.ts`
Verification: `src/components/document-editor/document-find-bar.test.tsx`, `e2e/search.spec.ts`

## DOCE-SEARCH-3 - The search pane

### DOCE-SEARCH-3.1 - Results

`listSearchResults(state, { scope, template })` shall give each match of a search, the find bar's by default, in the text of its block as search reads it, where it starts and ends there, under the heading it is under (its number, as the template numbers it, and its text), and whether the writer may replace it, placing every match in one walk through the headings. Each matching block supplies its preview text and determines which of its matches the writer may replace in order, reusing the same walk through the block for subsequent matches. `revealMatchAt(index, scope)` makes a match current and scrolls it into the middle of the view unless it shows already, scrolling only the area that scrolls the document (`scrollRangeIntoView`, DOCE-EDITING-2.12), leaving the selection where it was.

Implementation: `src/engine/search-results.ts`, `src/engine/search.ts`
Verification: `src/engine/search.test.ts`, `e2e/reveal.spec.ts`

### DOCE-SEARCH-3.2 - The pane

`DocumentSearchPane`, inside an editor or given its context, shall search the document as the base library's `SearchPane`, with the search pane's own search (DOCE-SEARCH-1.5): the query, named by the `searchDocument` label, with matching case and whole words, searched 250 ms after the reader stops typing (`pending` meanwhile), the results with their heading as label (`searchNoSection` before the first heading), at most 500 shown at once, the others behind the base library's Show earlier and Show more, the current one revealed in the document without moving the caret as the reader steps or picks one, and, while the writer can edit, Replace, disabled on a match the writer may not replace, and Replace all, which announces how many matches it replaced (the `replacedCount` label) through an announcer of its own. Escape, or the pane's Close button, leaves it for the document: the query and the results stay, the matches are no longer marked in the document until the search is set or moved again (`leaveSearch`), and focus returns to the document with the current match selected. Edits keep these hidden results up to date without building highlight decorations. When the reader's view cannot take focus, its focusable scroller takes focus. The find bar and the pane show apart, so both may be open at once, each with its own matches. When an external pane changes editors before its debounce expires, it drops the pending text and shows the new editor’s own query. A query typed before the pane has the editor's view shall wait for the view and be searched 250 ms after it arrives. The box shall show the query typed until the editor's state as the pane has it shows that query (`pending` meanwhile), so that no key is typed into the query before it. The pane shall draw again only when its query, its options, the current match, its results (each by its text, place, heading and whether it may be replaced) or whether the writer may replace change, so a letter typed outside every match draws nothing; a result is revealed by its index when the reader picks it.

The pane shall reuse result text, offsets and headings while the document, template and match list stay the same, including when the caret moves or the reader visits another hit. A change of reading refreshes the displayed results. The pane rechecks any host lock on each update, even when its callback stays the same.

Replace all shall announce only committed replacements. Include the count skipped because of locks, even when a replacement made a later check fail. A filtered or discarded dispatch announces no success.

Implementation: `src/components/document-panels/document-search-pane.tsx`, `src/components/document-editor/editor-labels.ts`, `src/utils/document-focus.ts`, `src/utils/search-options.ts`, `src/engine/search.ts`, `src/engine/search-results.ts`, `src/engine/dispatch-receipt.ts`
Verification: `src/components/document-panels/document-search-pane.test.tsx`, `src/components/document-panels/document-search-routing.test.tsx`, `src/components/document-panels/side-panel-counts.test.tsx`, `src/engine/search.test.ts`, `e2e/document-panels.spec.ts`, `e2e/search.spec.ts`

## Hooks

| Hook                 | Kind      | Values             | Description                                                        |
| -------------------- | --------- | ------------------ | ------------------------------------------------------------------ |
| `data-search-match`  | attribute | `current`, `match` | On the text of a find bar match: whether it is the current one.    |
| `data-search-result` | attribute | `current`, `match` | On the text of a search pane match: whether it is the current one. |
