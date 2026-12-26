# Migrating to the editor reliability changes

The document file still uses `formatVersion: 1`. Existing files open without a bulk rewrite. **Coordinate the room upgrade before allowing writers to move content.** The shared room representation, the session factory and several defaults have changed.

## Projection metrics, editor props and drafts

- Pass the projected editor state to `getPageMetrics`, for example `getPageMetrics(view.state)` on the paged view or `getPageMetrics(projection.projection)`. Replace calls that pass only `{ doc }`. Two views of the same document can have different measurements. A canonical state or an unmeasured projection returns `null`.
- `DocumentSessionEditorProps` and `HistoricalEditorProps` now require `templatePin`. Pass through the props from `DocumentSessionBoundary` or `getHistoricalEditorProps`. When building those props by hand, supply the displayed version's stored pin or `null` for the base template. This keeps exports and script checks on the right version.
- Preserve the optional `conflicts` array when serializing a store draft. Existing drafts without it still load. A writer must resolve outstanding choices before a save can complete, including a deletion that leaves the displayed document identical to the stored copy.
- History remains empty until the session grants history access. Revoking access closes the historical view and clears its list. Changing `fieldKey` on `useRoomSession` opens a session for that field. Handle the loading state as on first mount.

## UI Components commit

Install the editor and `@flamboyantengineer/ui-components` together. The editor moved from `5f8a947` to `ef9e9fc`, then `b84edb3`, `0b82678` and `6a309b4`, and now requires [`090abca`](https://github.com/FlamboyantEngineer/ui-components/commit/090abca5d047dd5daf19173d2f8c98063d75ada6). Update the host’s Git pin and lockfile together. The two packages now accept `@handlewithcare/react-prosemirror` versions from 3.3.0 up to, but excluding, 3.4.0. The [tested set](../README.md#tested-set) uses 3.3.0.

- Keep using `comments.clearsActiveOnBlur` and the existing asset search adapter. The editor translates these to the new annotation and picker APIs. Changing the search function still refreshes an open asset picker.
- In custom CSS and UI tests, change `[data-active]` to `[data-current]` on the UI annotation layer’s marks, cards, entries and markers. Change `.ui-property-card__name` to `.ui-property-card__title`.
- When using UI Components directly, field menus now require `FieldMenus` from `@flamboyantengineer/ui-components/field/menus`. The editor supplies the menu for template settings. A custom numbering field now passes `{ id }` for a preset, `{ text }` for typed text or `null` to the UI combobox. The template file still stores a string.

### Moving from ef9e9fc to b84edb3

The editor's props and stored formats are unchanged. The shared controls have several observable changes.

| Control            | With ef9e9fc                                                                                          | With b84edb3                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Image picker       | A selection could survive a switch of asset sources, even when the new source reused the ID.          | The picker clears the choice and restarts the displayed search. Select the image again. Keep the asset adapter stable while using the same source. |
| Unsaved changes    | Discard could include another editor that became dirty while the first discard was running.           | Discard applies only to the editors confirmed at the start, including nested editors. New changes need a new decision.                             |
| Comment drafts     | A reply accepted while its composer was hidden could reappear on reveal.                              | A retained composer clears the accepted draft when it returns if the owner and text still match. Newer edits stay.                                 |
| Status bar zoom    | Two rapid upward wheel steps from 100% could request 125% twice before the next render.               | The requests can be 125% and 150%. The host still chooses the committed value. Zoom over the document itself is unchanged.                         |
| Side panel width   | Releasing a controlled width of 340 px without a persistence key could restore the default of 300 px. | The panel keeps the last controlled width of 340 px. A persistence key still restores a stored value.                                              |
| Script editor tabs | Inactive mounted content could occupy space.                                                          | After any exit animation, the inactive content stays mounted and is hidden from layout.                                                            |

Whole-thread collapse is optional in UI Components. The editor keeps threads expanded. See the [UI Components change notes](https://github.com/FlamboyantEngineer/ui-components/blob/b84edb32be8d39ace93efbcc3ebab1b5ff34bc43/.changeset/component-reliability-round-two.md) for controls used directly by a host.

### Moving from b84edb3 to 0b82678

The editor's props and stored formats are unchanged. Its comment cards moved to the new reply settings of the UI comment thread, and keep their reply box on the selected card only.

| Area                      | With b84edb3                                                       | With 0b82678                                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Comment text              | The comment box trimmed what it submitted.                         | The comment box hands over the text whole. The editor still stores comments without the spaces and line breaks at their ends.                                                            |
| Reply box markup          | The editor's reply box sat in a `div.ui-comment-thread__composer`. | It sits in a `fieldset.ui-comment-thread__composer`, disabled while hidden. A host stylesheet that styles every `fieldset` must leave this one alone, or it can show hidden reply boxes. |
| Mentions in saved text    | A mention name holding `@word[` was saved as typed.                | Such a name is saved with that `@` escaped. Ordinary names are saved as before.                                                                                                          |
| Thread APIs used directly | `onReply`, `onReplyError` and `composerOnSelect`.                  | `reply={{ onSubmit, onSubmitError, visibility: 'selected' }}`, or `composer` with `composerVisibility`. A failed reply without `onSubmitError` shows inline instead of rethrowing.       |

Chat options moved under a `composer` prop. The editor uses no Chat. See the [UI Components change notes](https://github.com/FlamboyantEngineer/ui-components/tree/0b82678d50abfc835e226dd4288c37160852d269/.changeset) for controls used directly by a host.

### Moving from 0b82678 to 6a309b4

The editor's props and stored formats are unchanged; `DocumentComments` gains `math` and `renderMath`. Markdown comments (`format: 'markdown-inline'`) now typeset `$…$` and `$$…$$`, which showed as written before, with the host's `renderMath`, else the `UiProvider`'s math renderer, else KaTeX. `math: false` keeps the dollars as text, and plain comments are unchanged.

| Area                  | With 0b82678                                                      | With 6a309b4                                                                                                                                                                                                            |
| --------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Images in comments    | Comment boxes took text and mentions only.                        | With `assets`, comment boxes add, paste and drop images, stored through `assets.upload` and written as `![alt\|size](asset:<id>)`; comments show them from `assets.resolveUrl`. A host without `assets` sees no change. |
| Field help            | Field help showed behind a help button with a tooltip by default. | Field help shows inline below the control; pass `showHelpButton` to a UI field used directly to keep the button.                                                                                                        |
| Selected item styling | The reference stylesheet framed selected items in the accent.     | Selected rows, cards, comment threads and tiles show a fill instead of an accent frame.                                                                                                                                 |

See the [UI Components change notes](https://github.com/FlamboyantEngineer/ui-components/tree/6a309b46042b28c358806d4d80c396a1af199468/.changeset) for controls used directly by a host.

### Moving from 6a309b4 to 090abca

The editor's props and stored formats are unchanged.

| Area           | With 6a309b4                                                                                                        | With 090abca                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Icon overrides | The document menu's exports drew `file-text`, and the template workspace's new template button drew `file`.         | They draw `file-document` and `document`. Register a `UiProvider` override of the old names under the new ones; the glyphs `FileTextGlyph` and `FileGlyph` are now `FileDocumentGlyph` and `DocumentGlyph`. |
| Banner at work | A banner of work in progress, such as running scripts, carried `aria-busy`, which could hold its announcement back. | It carries `data-pending` only. A stylesheet or test that reads `aria-busy` on a banner reads `data-pending`.                                                                                               |
| Comment boxes  | The reference stylesheets drew a focus ring around a comment box while its text had focus.                          | They draw none. A selected comment thread carries a short accent bar at its start.                                                                                                                          |
| Translations   | `UiStrings` held `more`, `add` and `refresh`.                                                                       | They are gone, as no component showed them. Drop them from your own translations.                                                                                                                           |

See the [UI Components change notes](https://github.com/FlamboyantEngineer/ui-components/tree/090abca5d047dd5daf19173d2f8c98063d75ada6/.changeset) for controls used directly by a host.

## Editing and page layout imports

The package root now exports React components and store sessions. Hosts using only those features can keep their imports. If a host imports lower-level APIs from the root, split its imports as shown below. The same rule applies to type imports, dynamic imports and local re-exports.

```ts
import { DocumentEditor, createDocumentSession } from '@flamboyantengineer/document-editor';
import {
  createDocumentEditing,
  createViewOnlyWidget,
  undoCommand,
  type DocumentEditingOptions,
} from '@flamboyantengineer/document-editor/engine';
import {
  createPagedProjection,
  getPageMetrics,
  type PageMetric,
} from '@flamboyantengineer/document-editor/pagination';
```

Use the [engine export list](../src/engine/index.ts) for editing commands, plugins and decorations, including `VIEW_ONLY_ATTRIBUTE`. Use the [pagination export list](../src/pagination/index.ts) for layout, fonts, projections and page geometry. Both paths work without loading the editor components. Keep the existing peer dependencies. Each name has a single import path and retains its spelling. Moving these imports requires no document conversion.

If you construct a complete `DocumentEditorLabels` object, add `surfaceUnavailable` for a picker or pane that fails to load. Partial label overrides inherit the English message.

## Shared rooms

1. Upgrade the room server, guard, conversion workers and clients together. Drain older writers and prevent older clients from reconnecting to upgraded rooms. A room can acquire a versioned `#placements.v1.<sequence>.<target>` attribute on the content root. It orders existing elements by ID while text, marks and relative positions stay attached to their shared types. Older readers cannot reliably interpret those moves. Preserve the complete shared state when persisting a room. Convert to a document with the updated library before handing it to a file-only consumer.
2. Keep `@y/y` and `lib0` installed for room hosts. Change the import and remove the room mode argument. The same change applies to the React hook. [Choosing a session](../README.md#choosing-a-session) covers mixed-mode hosts.
3. Persist all fields of room drafts, including version, access, unresolved choices and placement information. Keep the previous draft until its replacement succeeds. A merge conflict with a `template` field carries two template pins, each of which may be null. A custom conflict picker should display those choices. The built-in picker handles both template and content conflicts.
4. Treat `session.ready` as the result of opening, including recovery if the first generation has gone away. When a room becomes unavailable, a known reader stays read-only. Expect input to pause while the session confirms the final save before suspension. If suspension fails, keep the session mounted so the writer can retry.
5. Query `undoCommand(state)` and `redoCommand(state)` for availability. Both toolbar and keyboard execution require a bound shared editor and enough history to map the action through later changes. The oldest actions can expire. The optional `createRoomUndo({ onUnavailable })` callback reports the direction and reason for a refused execution. Undo can retain another writer's words or later heading style and report it through the existing feedback hook.

Before the upgrade, room clients opened a session through the package root.

```ts
import { createDocumentSession } from '@flamboyantengineer/document-editor';

const session = createDocumentSession({ host, documentId, mode: 'room' });
```

After the upgrade, use the room entry.

```ts
import { createRoomSession } from '@flamboyantengineer/document-editor/room';

const session = createRoomSession({ host, documentId });
```

Store clients keep their root import and `mode: 'store'`. They can omit the two room dependencies. For saved layouts with more columns than a known preset supports, `previewLayoutRepairs(doc)` from `./engine` returns a proposed document. Inspect it before persisting. Nonempty surplus columns move into following sections. Unknown presets stay intact.

## Page layout and reading

- Regenerate cached layouts. Exact fits, footnotes inside lists, generated blocks, nested figures, headings, manual breaks and suggested changes can all affect page starts. `endsPage` now ends the page after a block fits, or after its last fragment. A zero-height break still ends the current page.
- A custom `split` must return finite geometry and make progress. The sum of tail units must be smaller than the input. The default unit count is the node size. Supply `splitUnits(block)` with a positive safe integer when equal-sized fragments represent different amounts of remaining content. A faulty split raises a diagnostic naming the rule. Correct it before retrying.
- In custom stylesheets honor the measured figure height with `max-height: var(--de-figure-room, …)`, replacing the ellipsis with the existing maximum. See [the reference stylesheet](../labs/reference/document.css). `PagesLayout.fittedFigures` carries fitted heights for rendering elsewhere. A page metric can report `overflow` when indivisible content is too tall.
- Final and Simple use the accepted reading. Original uses the rejected reading. This changes the page count, visible footnote numbers, clipboard and search results. Use All markup for complete revisions. A search result spanning a hidden change supports navigation only. Search options include `model: true` for callers that deliberately search the source.
- For a custom comment action, find the card inside the owning editor using `data-thread-id`. DOM IDs now vary by editor instance. Version comparison offsets count UTF-16 code units. Hard breaks and inline objects separate words in the limit and the status bar.
- Selection actions may return `pending` when a host queues a transaction. Publish threads only after commit. Use the commit callback when handling deferred dispatch and avoid publishing twice for synchronous dispatch. A stale target, a rejected edit or a missing comment anchor can refuse the action.

## Imports, exports and comparisons

| Call                                 | Previous behavior                                 | After the upgrade                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `readDocx(bytes, options)`           | Could remove a number that belonged to a heading. | `headingNumbers` defaults to `'preserve'`. Choose `'detect'` for detected outlines or `'legacy'` for the old rule. Inspect `removedHeadingNumbers` when present.                                 |
| `readDocx(bytes, options)`           | Lost cached fixed field values.                   | `cachedValues` defaults to `'preserve'`. Inspect `valueConflicts` for inconsistent results, or explicitly choose `'discard'`.                                                                    |
| `composeDocumentFile(file, options)` | Lost stored values when changing templates.       | Referenced fixed values carry over by default. Use `values: 'reset'` to start fresh.                                                                                                             |
| `writeMarkdown(file, options)`       | Wrote variable tokens.                            | Tokens remain the default. Choose `variableMode: 'resolved'` for a reading with stored values.                                                                                                   |
| `getAuthoredContent(file, options)`  | Compared structure only.                          | Version 1 stays the default. Use `version: 2` on both sides to include referenced fixed values and distinguish missing from empty. Regenerate any saved comparison keys when switching versions. |

Word contents and print output follow the exported reading. Rejecting a suggested change of block type restores the original type. Keep saved source documents separate from presentation exports.
