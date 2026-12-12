# Editing and integration review

The starting point was `dev` at `d15709a1`. This pass followed common writing tasks in English, from copying a message or a table to finding text, accepting suggestions and resolving comments. It also checked how a host can reuse editing and layout code without mounting the editor. Stored documents, element IDs and the shared room representation are unchanged.

## Changes for hosts

Use the [migration guide](../../MIGRATION.md#editing-and-page-layout-imports) when upgrading. Hosts that mount the editor and open a store session keep their imports. A custom toolbar imports commands from `./engine`. A page inspector imports metrics from `./pagination`.

| Entry                   | Names, including types | Runtime exports | Editor component modules in its dependency graph |
| ----------------------- | ---------------------: | --------------: | -----------------------------------------------: |
| Root on the base commit |                    783 |             453 |                                              302 |
| Root after the change   |                    221 |              80 |                                              302 |
| `./engine`              |                    498 |             345 |                                                0 |
| `./pagination`          |                     64 |              28 |                                                0 |

Comparing `readEntryNames` from `scripts/lib/entry-names.mjs` across both revisions found the same 1,463 unique names across the package. The root now leaves 562 lower-level names to the two new entries. The component counts come from esbuild's input graph with packages external, including lazy imports. The counts describe what a host can load independently. They do not measure bytes delivered to a browser.

The math plugin owns its renderer. Pagination reads its results through a small internal module. If a host switches renderers during reconfiguration, the new plugin supplies its own results even when the document and plugin key stay the same. The pagination graph has no runtime import from the UI library. The engine still uses that peer for functionality including shortcuts and math rendering.

## Reliability findings

| What a writer could see                                                                                                       | Change and regression coverage                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Copying “Dear @Ada” followed by a hard break and “Thanks!” yielded “Dear Thanks!” in plain text.                              | Keep the displayed mention and the line break. Within a spreadsheet cell, use a space for the break and emit a merged value once. See `clipboard.test.ts`.                                                                                                                                                                                 |
| Pasting one cell across header and body rows turned ordinary cells into headers.                                              | Fit the pasted cells to the selection before assigning each cell the role of its destination. Account for columns occupied by spans from earlier rows. See `cell-paste.test.ts`.                                                                                                                                                           |
| A pasted cell spanning the bottom-right corner could throw or select a neighboring column.                                    | Clip spans to the remaining rows. Give the table library a temporary cell at the selection endpoint, then restore the span and select the exact grid before dispatching the edit. See `cell-paste.test.ts`.                                                                                                                                |
| A late reply could reopen a resolved thread or bring back a deleted one. A cancelled entry could stay pending.                | Process replies and entry changes through the same write path. Respect ordered store notifications and terminal deletion. For ambiguous overlapping responses, check the latest listing and apply only the affected thread. A failed check leaves the displayed thread in place and reports the error. See `use-comment-threads.test.tsx`. |
| A dropped connection while opening the symbol grid, template image picker or debug source could take down the surrounding UI. | Show an alert in the affected tool. Reopening after failure retries the load. The dialog path still reports once and closes. See `lazy-dialog.test.tsx`.                                                                                                                                                                                   |

## Cost of working in long documents

Local Node 22 medians, seven timed samples after warm-up, excluding initial indexing, view updates, React rendering and page layout. These are measurements of the named operations only.

| Operation                                                    |      Base |  Revised |
| ------------------------------------------------------------ | --------: | -------: |
| Accept one insertion in 1,000 paragraphs                     |  12.97 ms |  0.24 ms |
| Accept one insertion in 3,000 paragraphs                     | 103.59 ms |  0.66 ms |
| Accept 30 insertions in 3,000 paragraphs                     | 109.46 ms |  3.68 ms |
| Read 5,000 search results for 100 selection changes, no lock | 140.73 ms |  0.03 ms |
| Same reads with a live edit lock                             | 156.15 ms | 40.03 ms |

**Suggestions.** Start each paragraph with “Turn left after the bridge at the top of the hill.” followed by its index. Mark the last paragraph or every hundredth paragraph as inserted. Warm `listSuggestions`, then call `decideSuggestions` with a fresh transaction for each acceptance. Alternate the two implementations, discard three warm-up rounds and compare resulting documents for equality. Looking up each node by position scanned earlier siblings again. The decision walk now checks the node it already holds and fetches current formatting only when needed. On the 3,000-paragraph fixtures the count of `nodeAt` calls fell from 12,000 to zero. Documents with formatting changes still need lookups. See `suggestion-decisions.test.ts`.

**Search.** Use 500 numbered paragraphs containing five repetitions of “the cat and the dog.” Search for “the” in the pane and build 100 selection states in the first paragraph. Warm the result list and one batch of reads, then time a batch against each revision. Require 5,000 matches on every read and compare the replaceability checksum. For the lock case, mark positions divisible by 53 as locked. The pane keeps one set of previews for its current document, match list and template. A changed heading or revision view rebuilds them. A mutable lock is checked on every update, so a host can change its policy without replacing the document. See `document-search-pane.test.tsx`.

## Remaining costs

- Opening a search or changing its text still builds every preview. A lock still needs to check each eligible match. For frequent changes to large searches, measure the first search and replacement separately before adding a paged result API to the shared search control.
- Copying a table as plain text now reads each selected cell once. Rich clipboard serialization still goes through the table library. Measure that path separately before changing how the editor preserves spans and formatting.
- Store adapters without ordered notifications can require a background listing after concurrent changes to one thread. A host that can deliver ordered full snapshots through `subscribe` avoids the extra request when its notification arrives first.
