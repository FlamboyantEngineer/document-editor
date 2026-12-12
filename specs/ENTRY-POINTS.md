# Entry Points

The browser editor, editing engine, pagination, room sessions, model, document operations, host contracts, format readers and server-safe room operations have separate entries. The server entries read no DOM when they load, so a service reads, checks and changes the documents the editor makes without a browser.

## DOCE-ENTRY-1 - Server entries

### DOCE-ENTRY-1.1 - Document operations

`@flamboyantengineer/document-editor/document` shall export the operations that need no editor view: `compareVersions` (with `VersionSetting`), `mergeDocuments`, `diffText`, `listSuggestions`, `decideSuggestions`, `listReferenceTargets`, `updateReferences`, `listOutline`, `findHeadingSectionSpan`, `withElementIds`, `applyEdits`, `describeBlocks` and `syncTemplateSections`; the operations on stored documents `applyStoredEdits`, `describeDocument` and `AUTOMATION_SCHEMAS`, `runStoredScripts` and the script builders (`buildScriptHeading`, `buildScriptList`, `buildScriptParagraph`, `buildScriptTable`, `buildScriptText`); and the stored-file readers `findStoredElement`, `listStoredCitations`, `listStoredThreadAnchors`, `decideStoredSuggestions`, `listStoredTargets`, `replaceTemplate`, `validateRequiredSections`, `getStoredText`, `listStoredEmbeds`, `listStoredContributors`, `updateStoredThreads`, `getAuthoredContent` and `listStoredOutline`; the table builder `createStoredTable` (DOCE-TABLES-4.1); the static renderer `writeStaticHtml` (DOCE-FORMAT-6.4); all with their types. They shall work on a document read with `./model` in a process with no DOM.

Implementation: `src/document/index.ts`, `package.json`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-1.2 - No DOM on import

`./model`, `./document` and `./host` shall import in Node with no `document` or `window` global, and none of them shall define one.

Implementation: `src/model/index.ts`, `src/document/index.ts`, `src/host/index.ts`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-1.3 - Room conversion on a server

`@flamboyantengineer/document-editor/collab` shall import in Node with no `document` or `window` global, and its `encodeRoomDocument` and `decodeRoomDocument` (DOCE-COLLAB-6.2) shall seed a room from a document read with `./model` and read it back there.

Implementation: `src/collab/index.ts`, `package.json`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-1.4 - No editor view on a server

`./model`, `./document` and `./collab` shall load no package that draws the editor: not React, React Aria, the React ProseMirror view or react-reconciler, and not `@flamboyantengineer/ui-components/rich-text-editor`. The schema builds its kit through `@flamboyantengineer/ui-components/rich-text-editor/kit`, which loads only the ProseMirror model, so a server installs and loads the engine packages alone.

Implementation: `src/model/schema/document-schema.ts`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-1.5 - Optional reference presentation

The package shall expose `./reference.css` as an explicit opt-in stylesheet, using `document-reference` cascade layers for the neutral document and editor chrome partials from the labs. Its package files shall include those partials without the lab page layout. CSS shall be declared a package side effect so an explicit import survives bundling. Library source and JavaScript entry points shall remain hooks-only and import no styles. Consumers load the base controls reference stylesheet separately when desired.

Implementation: `package.json`, `reference.css`, `labs/reference/document.css`, `labs/reference/editor-chrome.css`
Verification: `test/reference-stylesheet.test.ts`

### DOCE-ENTRY-1.6 - Optional shadcn/ui presentation

The package shall expose `./shadcn.css`, loaded instead of `./reference.css` after the base controls' shadcn/ui stylesheet (`@flamboyantengineer/ui-components/shadcn.css`): the same document and editor chrome partials, unchanged, in the `document-reference` layer, then the editor's shadcn/ui retouch `labs/shadcn/editor-chrome.css` in the `document-shadcn` layer above it (DOCE-LABS-1.7). Its package files shall include the retouch without the lab page layout, and it shall import neither base library stylesheet.

Implementation: `package.json`, `shadcn.css`, `labs/shadcn/editor-chrome.css`
Verification: `test/reference-stylesheet.test.ts`

## DOCE-ENTRY-2 - Browser entry size

### DOCE-ENTRY-2.1 - Consumer bundle budgets

`npm run check:bundle-size` shall bundle a small matrix of consumers of the built `.` entry under production webpack, with React and its runtime external as a host provides them: `DocumentEditor` alone, `DocumentEditor` with `DocumentSidePanel` and `DocumentCommentsPanel`, and `TemplateWorkspace`. It shall measure each consumer's initial code, every file that loads with the entry, raw and gzipped, compare it with the reviewed baseline in `scripts/bundle-budgets.json`, and fail a consumer that grew by more than the file's allowance (the larger of 5% and 2 KB), or that no longer holds the module it is named for, so a broken measurement fails. `--update` rewrites the baselines. While the budgets file holds a suspension with its date and cause (`suspended`), a consumer that grew past the allowance shall be reported with its sizes and shall not fail; a consumer without a budget, a budget without a consumer and a broken measurement fail as before, as do the surfaces of DOCE-ENTRY-2.2. The file held one from 2026-11-23 to 2026-11-28, while both text layouts shipped; it ended with the baselines measured after the DOM text layout's removal and the optimization pass that followed (DOCE-ENTRY-2.2), as Charles accepted them. Ending a suspension removes the entry and rewrites the baselines. `npm run check` runs it after the build and prints its report, every consumer's sizes, whether it passes or fails, so hosted CI checks every pull request and its log holds the sizes.

Implementation: `scripts/check-bundle-size.mjs`, `scripts/bundle-budgets.json`, `scripts/lib/bundle-budgets.mjs`, `scripts/check.mjs`
Verification: `test/bundle-budgets.test.ts`

### DOCE-ENTRY-2.2 - Surfaces loaded on first use

The editor shall load the surfaces few sessions open the first time one opens, not with the entry: the figure, reference, abbreviation, script and linked code dialogs, with the asset picker and file upload only the figure dialog uses, the image asset button's picker (DOCE-TEMPLATE-EDITOR-3.17), the symbol picker's character grid, the field that edits an equation's source in place (DOCE-OBJECTS-1.8) with the code editor it is built on, which the editable editor also loads once it shows and the browser is idle, and keeps, and KaTeX. Shared-room sessions load through a separate entry (DOCE-ENTRY-2.7). Nothing shows while a surface loads, and it takes focus as it would have had it been loaded. `npm run check:bundle-size` fails an editor consumer whose initial code holds any of them.

Implementation: `src/components/document-editor/object-dialogs.tsx`, `src/components/document-editor/object-editors.tsx`, `src/components/document-editor/math-field-loader.tsx`, `src/components/document-editor/symbol-button.tsx`, `src/components/document-editor/template-image-button.tsx`, `scripts/check-bundle-size.mjs`
Verification: `test/bundle-budgets.test.ts`, `src/components/document-editor/object-dialogs.test.tsx`, `src/components/document-editor/object-editors.test.tsx`, `src/components/document-editor/object-editors-warm.test.tsx`

### DOCE-ENTRY-2.3 - Warming the surfaces

`preloadEditorSurfaces(names?)` shall load the surfaces of DOCE-ENTRY-2.2 that the editor loads on first use (`LazyEditorSurface`: `figure`, `reference`, `abbreviation`, `script`, `linked-code`, `math` and `symbols`), those named or all, so a host can warm them once the editor is ready, such as from its idle callback, and they open without a wait. It resolves once each has loaded or failed; a surface that failed loads again when it opens. The math renderer loads inside the base library and is not one of them.

Implementation: `src/components/document-editor/lazy-surfaces.ts`, `src/components/document-editor/object-dialogs.tsx`, `src/components/document-editor/symbol-button.tsx`, `labs/src/host-panel.tsx`
Verification: `src/components/document-editor/lazy-surfaces.test.ts`

### DOCE-ENTRY-2.4 - Surfaces that fail to load

A dialog of DOCE-ENTRY-2.2 whose code fails to load shall close once and tell the writer once per failed opening through the host's `feedback` (`dialogUnavailable`). If the field that edits math in place (DOCE-OBJECTS-1.8) fails to load, the editor shall cancel the edit, leave the math unchanged and tell the writer (`mathFieldUnavailable`).

If the symbol grid, template image picker or debugging pane's source view fails to load, the editor shall show a localized alert (`surfaceUnavailable`) in its place. The surrounding editor shall remain usable. Drawing the open picker or pane again shall keep the alert without retrying.

Openings may share a pending load. After a failure, each surface shall retry on its next opening. A dialog, picker or pane that is closed when the failure arrives shall give no alert or notification.

Implementation: `src/components/document-editor/lazy-dialog.tsx`, `src/components/document-editor/object-dialogs.tsx`, `src/components/document-editor/object-editors.tsx`, `src/components/document-editor/math-field-loader.tsx`, `src/components/document-editor/symbol-button.tsx`, `src/components/document-editor/template-image-button.tsx`, `src/components/document-editor/debug-pane.tsx`, `src/components/document-editor/shell-labels.ts`
Verification: `src/components/document-editor/lazy-dialog.test.tsx`, `src/components/document-editor/object-editors.test.tsx`

### DOCE-ENTRY-2.5 - The template workspace's surfaces

The template workspace shall load its own preview, with the document editor, and its open dialog's list of templates the first time each shows, not with the entry, so a host that draws its own preview never loads the editor; nothing shows while one loads. The template editor shall load the template validator (`validateTemplateFile`, which reads stored documents) as it first mounts, and mark the settings that break a rule once it has loaded (DOCE-TEMPLATE-EDITOR-1.14). `npm run check:bundle-size` fails the workspace consumer whose initial code holds any of them.

Implementation: `src/components/template-workspace/workspace-parts.tsx`, `src/components/template-workspace/template-open-dialog.tsx`, `src/components/template-editor/template-problems.ts`, `scripts/check-bundle-size.mjs`
Verification: `test/bundle-budgets.test.ts`, `src/components/template-workspace/template-workspace-layout.test.tsx`, `src/components/template-workspace/template-preview-editor.test.tsx`

### DOCE-ENTRY-2.6 - Sizes on record for what loads on first use

`npm run check:bundle-size` shall also measure, for the editor consumer, what four of its `import()`s fetch on first use, raw and gzipped, each file once: the text layout engine, which is in no consumer's initial code, the measurer of a host's font files, and MathJax's equation layouter with the STIX2 data it loads as its default font (DOCE-PAGINATION-12.12). It shall print them after the consumers' sizes, with no budget and no baseline, so each run's log holds them; a host supplies the shaper's WebAssembly, which is in no bundle. A named load that no `import()` requests any more shall fail, so a size does not leave the record unnoticed.

Implementation: `scripts/check-bundle-size.mjs`, `scripts/lib/bundle-budgets.mjs`
Verification: `test/bundle-budgets.test.ts`

### DOCE-ENTRY-2.7 - Packed client entry and UI peer

The browser entry shall export `DocumentEditor` and `TemplateWorkspace` from the packed package. The installed consumers shall compile and run imports from `./engine` and `./pagination` with and without the optional room peers. The manifest’s peer and development pins and the lockfile shall agree on one exact Git commit of the base component library. Each packed consumer install, including the locked reinstall, shall verify npm’s installed UI resolution and any `gitHead` in the installed package against that commit. `npm run check:consumer` shall install the packed editor with strict peers and load the client entry against that commit and import each public JavaScript subpath from the installed tarball.

A store-only consumer shall resolve the root declarations and run a session in Node without either optional room peer. The shared session factories belong to `./room` (DOCE-SESSION-3.1). The packed consumer check shall resolve the declarations and bundle both installations with Webpack and esbuild, including dynamically imported modules.

Implementation: `src/index.ts`, `package.json`, `scripts/check-consumer.mjs`, `src/components/document-session/room/index.ts`, `scripts/lib/session-consumers.mjs`
Verification: `test/node-entry.test.ts`, `src/session/store-bundle.test.ts`

## DOCE-ENTRY-3 - One home per name

### DOCE-ENTRY-3.1 - No name in two entries

Each exported value or type shall have one home. The package root exports the React components and store sessions. Browser hosts that use commands, plugins and view-only decorations import them from `./engine`. Hosts that control page layout or read page metrics import those APIs from `./pagination`. The engine and pagination entries shall load no modules from `src/components/`. Pagination shall read math results from the installed plugin without importing the UI peer. All three entries shall work without the optional room peers.

`./model` holds the document model and the stored format, `./host` the host contracts, `./document` the operations on whole documents, `./import` the readers of other formats and composing into templates, `./collab` the server-safe shared room operations and `./room` the shared session. `npm run check:entries` shall read every name of every entry from its source and fail when a name is exported by more than one. `npm run check` runs it.

Implementation: `package.json`, `src/index.ts`, `src/engine/index.ts`, `src/pagination/index.ts`, `src/session/index.ts`, `src/model/index.ts`, `scripts/check-entries.mjs`, `scripts/lib/entry-names.mjs`, `scripts/check.mjs`, `src/components/document-session/room/index.ts`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-3.2 - Public names are named in a spec

A name an entry exports shall be public: a spec names it, or it is a type that the declaration of a public name shows a caller, such as the options a public function takes or the props of a public component. Every other name is internal and no entry exports it. The barrels list the names they export; `export *` re-exports only another local barrel. `npm run check:entries` shall fail on an exported name that is not public, and on an `export *` anywhere in the sources that takes all of a module that is not a barrel. The check resolves `.js` specifiers to their TypeScript sources, including `.tsx`, and reports external or unresolved star exports using their written specifier.

Implementation: `src/index.ts`, `src/engine/index.ts`, `src/engine/features.ts`, `src/model/index.ts`, `scripts/check-entries.mjs`, `scripts/lib/entry-names.mjs`
Verification: `test/node-entry.test.ts`

### DOCE-ENTRY-3.3 - Plugin state is read, not keyed

No entry shall export a ProseMirror plugin key. A host reads a plugin's state through its reader (`get<Thing>`, `find<Thing>At`, `list<Things>`) and changes it through the plugin's commands, so no caller writes a meta the plugin does not expect. `npm run check:entries` fails an entry that exports one.

Implementation: `src/engine/index.ts`, `src/engine/features.ts`, `scripts/check-entries.mjs`, `scripts/lib/entry-names.mjs`
Verification: `test/node-entry.test.ts`
