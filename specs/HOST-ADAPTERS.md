# Host Adapters

The editor reaches everything outside itself through adapters the host passes in: who the reader is, what they may do, where documents, templates and assets are stored, and how to tell the reader something. The editor reads no globals, no singletons and no browser storage, so several instances run on one page and a standalone page runs with in-memory adapters.

## DOCE-HOST-1 - Contract

### DOCE-HOST-1.1 - One host object

The editor shall receive its host as one `EditorHost` object. `identity`, `permissions` and `documents` shall be required; `templates`, `assets`, `comments`, `versions`, `feedback`, `telemetry` and `proofer` shall be optional, and a feature whose adapter is absent shall stay off rather than fail.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.2 - Results instead of exceptions

Every asynchronous adapter method shall resolve to a `HostResult`: `{ ok: true, value }` or `{ ok: false, error }`, where `error.kind` is `not-found`, `denied`, `conflict`, `unavailable` or `unreadable` and `error.message` is optional text for the reader. `unreadable` names a stored value that cannot be read, which asking again will not change, so nothing retries it; the session gives it for a stored document the stored format refuses (DOCE-SESSION-1.2). That includes the people the identity adapter finds and resolves, the reader's capabilities (`permissions.capabilities`; a failure reads as read-only), the targets of `mentions.find`, the proofer's `check`, `addWord` and `ignoreRule`, and the print snapshot the editor gives an export (`ExportRequest.snapshot`), which answers `unavailable` when the editor cannot make it.

Implementation: `src/host/adapters.ts`, `src/host/memory-host.ts`, `src/session/open-document.ts`
Verification: `src/host/memory-host.test.ts`, `src/session/document-session.test.ts`

### DOCE-HOST-1.3 - Revisions guard saves

A stored document or template shall come with its saved state: `revision`, the host's own identifier for it, such as a UUID, which the editor only compares for equality, and `sequence`, an integer that orders saved states, by which alone the editor sorts them. Documents and templates shall be stored in the library's stored formats (DOCE-FORMAT). A save shall name the revision its content was edited from. The document store shall refuse a save whose base revision is not the stored revision with a `conflict` error, and return the new saved state when it accepts one.

Implementation: `src/host/adapters.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.4 - No direct browser storage

Library source shall not read or write `localStorage` or `sessionStorage`. Persisted interface state goes through the storage adapter of the base component library's provider, which the host supplies.

Implementation: `eslint.config.js`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.5 - Comment store

The host's `comments` adapter shall keep each document's comment threads: `list`, `create` with the id the editor chose, the text it quotes, its opening comment and its suggestion, `reply` with an id the editor chose once for the reply and keeps for each retry of it, so a reply the store already holds by that id is not added twice, `setState` to `open` or `resolved`, and `remove`, which deletes a thread and keeps it as a record in the `deleted` state with who deleted it and when (DOCE-COMMENTS-2.32). It shall attribute each comment to the reader, with the time it was posted, and return the thread as it is after the change. A thread record may also carry its scope (`text`, the default, or `document` for a thread about the whole document with no anchor), its portable target (`CommentTarget`: ranges by element id and offsets, and the quote), who started it, when it was started, last changed and resolved and by whom, what its suggestion does (`change`), how that suggestion was decided (`decision`: accept or reject, the suggestion, who, when, and the suggestion whose decision took it along), whether the editor started it for a suggestion (`automatic`), and its thread-level reactions; a store keeps what it is given and returns it unchanged.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`, `src/components/document-comments/comment-host-seams.test.tsx`, `src/components/document-comments/comment-thread-actions.test.ts`, `src/collab/comment-store.test.ts`

### DOCE-HOST-1.6 - Versions store

The host's `versions` adapter shall list a document's saved versions, newest first, each with its saved state, when it was saved, who saved it and its name, and, when the host keeps them, the template the version pins and how many comment threads the document had (`template`, `threads`), and load a version's content by its revision in the stored format.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.7 - Proofer

The host's `proofer` adapter shall check texts (`check(texts, { signal })`), resolving to each text's issues in order: the offsets of the issue's characters in its text, its kind (`spelling`, `grammar` or `style`), an optional message, its suggestions, best first, and optionally the rule that found it and a finer category. Each text comes with its language. It may keep the reader's dictionary (`addWord`) and the rules they turned off (`ignoreRule`), and list the languages it checks (`languages`). The editor proofs through it (DOCE-PROOFING) and keeps no dictionary of its own.

Implementation: `src/host/proofing-adapters.ts`
Verification: `src/engine/proofing.test.ts`

### DOCE-HOST-1.8 - Assets and linked code

The host's `assets` adapter shall store an uploaded file, such as a figure's image, and give its id, the snapshot a document names with it and the URL it renders from (`resolveUrl(assetId, snapshotId, { asOf })`, as of the time the document shows its assets as of, null for now). An upload that replaces a figure's image names the figure's asset (`upload(file, { signal, current })`), so the host may store the file as a new snapshot of it. The optional `maxUploadBytes` is the largest file the host takes: the editor refuses a larger one before any request and says so. Its optional `search(query, { signal, cursor })` shall find the images among the host's assets, the empty query browsing them, a page at a time (`{ items, cursor }`), each with its name, URL and natural size in pixels (`width` and `height`, which a figure or a template image placing it takes), and, when known, a thumbnail URL and alternative text; without it the editor offers no asset browser. An upload needs no size from the host: the editor reads a file's natural size from its bytes before it uploads it (DOCE-SCHEMA-3.14). The host's `codeSource` adapter shall resolve the code a URL names, the lines its fragment names (`#L10-L20`), with its language and first line when it knows them.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`, `src/components/document-editor/figure-drawing.test.tsx`, `src/components/document-editor/figure-paste.test.ts`

### DOCE-HOST-1.9 - Citations and the glossary

The host's `references` adapter shall find citations of other documents, or of targets in them, by a query, each with its reference type, what it records of the document cited, its label and optionally a description and the address of an icon for the picker's row, may list the targets a document holds (`targets`), and may resolve citations, by the document and target they name, as they are now, null for one that cannot be found, `broken` for one whose document the reader can read but no longer holds the target, and `no-access` for one the reader may not read. It may also give the address a printed citation links to (`href`), answering at once (DOCE-EDITOR-6.21); the same address is where a list of references opens each cited document (DOCE-CONTENTS-2.11), as `createContents` takes it (`citationHref`). The host's `glossary` adapter shall find entries by their abbreviation or expansion, add an entry and return it with its id, and resolve entries by id as they are now.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.10 - Changing comments and following them

A comment store may let the reader change the text of their own comment (`edit`), recording when, delete their own reply (`removeEntry`), kept as a record with who deleted it and when, and add or take back a reaction to a comment (`react`), each returning the thread as it is after; react to a thread as a whole (`react` without `entryId`), record how a thread's suggestion was decided by the reader and resolve the thread (`decide`), change a thread's quote, target or change (`update`), cancel a pending reply or retry a failed one (`settleEntry`), unless it marks the failure final (`retryable: false`), tell others the reader is writing in a thread (`setTyping`) and tell a subscriber what others are doing in a document's threads (`subscribeActivity`); and tell a subscriber a document's threads whenever they change, by anyone, until it unsubscribes (`subscribe`).

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.11 - Script runner

The host's `scripts` adapter shall run a script block's script against the document as it is, told why it runs (`purpose`: `run`, `preview` or `stored`; no script runs as a document opens) and stopped by the signal given, and resolve with what it produced (`ScriptRunOutput`: its content, as stored content, where it came from and the signatures it carries), or a failure with a message. It may give the key of what a script would read now (`inputsKey`), which marks an output that recorded another stale (DOCE-OBJECTS-4.7). It may give the names a script can use (`vocabulary`: each name, its kind, signature, description, documentation and the text a completion inserts), say that they are every name a script can use, so the script editor offers no standard names after them (`standardVocabulary: false`), and check a script without running it (`check`), told the block it is for, null for a new one, and the document as it is (`ScriptCheckContext`), resolving with its problems by line and column. What a script can call beyond the library, such as the host's own macros and who may use them, is the host's and reached only through this runner: a failure it reports leaves the block's output as it was.

Implementation: `src/host/adapters.ts`
Verification: `src/host/memory-host.test.ts`, `src/engine/scripts.test.ts`

### DOCE-HOST-1.12 - Variables

The host's `variables` adapter shall give the text of each variable it knows (`value`), such as `document.name`, beside `page.current`, `page.total` and `date.current`, which the editor gives itself; null or undefined gives none. The editor asks it only to store a variable's text in the document, as an edit (DOCE-PAGINATION-8.8), never while the pages are laid out: the pages show the texts the document stores. It may tell the editor whenever a value may have changed (`subscribe`) until the editor unsubscribes, which a writer's editor takes as the trigger to store every text again. It may list the variables a writer may insert (`catalog`), each by key with its label, which the variable menu offers after the editor's own (DOCE-TEMPLATES-8.4).

Implementation: `src/host/adapters.ts`, `src/components/document-editor/document-values.ts`
Verification: `src/components/document-editor/document-editor.test.tsx`

### DOCE-HOST-1.13 - Embedded content

The host's `embeds` adapter shall name the kinds of content it embeds (`kinds`), resolve embeds, by their kind and source, to the state of their content as it is now, its id (`snapshot`) and its name (`label`), in the order given, null for content that is gone and `no-access` for content the reader may not read, and load an embed's content as it is now, with its state and name, as stored content (DOCE-EMBEDS-3).

Implementation: `src/host/adapters.ts`
Verification: `src/engine/embeds.test.ts`

### DOCE-HOST-1.14 - Fonts

The host's optional `fonts` adapter shall load the faces of the font families a document's template names and resolve, within the timeout it is given, with the families that loaded. The document editor's pages stay pending until it resolves, and measure again once faces load (DOCE-PAGINATION-5.6).

Implementation: `src/host/adapters.ts`, `src/pagination/fonts.ts`
Verification: `src/pagination/fonts.test.ts`

#### DOCE-HOST-1.14.1 - Font files for Pretext layout

The document editor's pages are always laid out with Pretext, and every text width comes from font files the host serves (DOCE-PAGINATION-12); `load()` above is unchanged. A host that shows pages shall pass a `fonts` adapter with `shaper` and `files`. The `fonts` adapter's `shaper(options)` shall give harfbuzzjs's `harfbuzz.wasm`, as bytes or a compiled module, asked once per editor; the library bundles no shaper. Its `files(families, options)` shall give the faces of the families asked for, each a static instance with its family, weight from 1 to 1000, style (`normal` or `italic`), optional `unicode-range` and the bytes of a WOFF 1.0 or OpenType file, and optionally the served family each generic keyword stands for. WOFF2 is not read and no decoder ships: a host serves the `.woff` or OpenType file of the same font. The editor shall ask `files()` for every family the template and the content name, the code and math fonts included, and again for only the families a later change names (a template switch, a paste, a font pick, a writer's change); until a family's faces arrive, its text is measured with the first served family and a problem says so. Without a shaper or without `files()`, or when they fail or no face can be read, the editor shows no pages: the document shows in the web layout, in the browser's fallback fonts, with a banner saying why (DOCE-PAGINATION-12.5); Canvas is never a width source. The web layout needs neither.

An editor shall identify families case-insensitively and without surrounding quotes. Each family has one pending request at a time, shared by all callers waiting for it. Failed requests may be retried after a delay. The editor treats a synchronous throw from `shaper()` or `files()` like a rejected request. When a later request fails or adds no face or generic mapping, the existing fonts stay available without rebuilding the text engine for that request.

Implementation: `src/host/adapters.ts`, `src/host/font-adapters.ts`, `src/layout-engine/font-files/host-fonts.ts`, `src/layout-engine/font-files/measurer.ts`, `src/pagination/served-fonts.ts`
Verification: `src/layout-engine/font-files/measurer.test.ts`, `src/pagination/served-fonts.test.ts`, `src/pagination/text-engine.test.ts`, `e2e/text-layout.spec.ts`

#### DOCE-HOST-1.14.2 - Checking the served faces

The faces shall be checked before they are read: a face with no bytes, a style other than `normal` or `italic`, a weight outside 1 to 1000, or a file that is damaged or is not WOFF 1.0 or OpenType (such as WOFF2) shall be left out independently of readable faces with a problem naming the face, and nothing shall throw. A weight or style the host does not serve is matched to the nearest served face as CSS matches it, and nothing is synthesised: the drawn pages turn `font-synthesis` off so drawing matches measuring.

Implementation: `src/layout-engine/font-files/host-faces.ts`, `src/layout-engine/font-files/faces.ts`, `labs/reference/document.css`
Verification: `src/layout-engine/font-files/host-faces.test.ts`, `src/layout-engine/font-files/measurer.test.ts`, `src/pagination/served-fonts.test.ts`, `e2e/text-layout.spec.ts`

#### DOCE-HOST-1.14.3 - Characters no served face has

The measurer falls back to no system font. A character none of a font's served faces has shall be measured with its first face's missing glyph (.notdef) and reported once, so the host can serve a face for it, such as an emoji or symbol face limited by its `unicode-range`. So shall every character of a grapheme cluster that no served face draws whole, such as a letter with a mark no face has together with it, or an emoji with a text presentation selector that only a color face has. The browser draws such a character from a system font, so a line that holds one can break elsewhere than the engine's.

The report shall reach the host through the `fonts` adapter's optional `unserved(report)`: the characters found during one task told together after it (`characters`), each once for as long as the editor's fonts are loaded, with the Unicode scripts they are written in, in order of first use (`scripts`, such as `Arabic`, `Common` for symbols and emoji, `Inherited` for marks, `Unknown` for a script the editor does not name). Until the host serves a face for them, each such cluster keeps the fixed box the pages give a glyph no served font measures (DOCE-PAGINATION-12.4), so the letters of a script that joins them, such as Arabic, show apart: a host that shows such text serves a face for its script. A callback that throws changes nothing the editor lays out, and an editor whose fonts are gone tells nothing more.

Implementation: `src/layout-engine/font-files/measure-context.ts`, `src/layout-engine/font-files/measurer.ts`, `src/pagination/unserved-characters.ts`, `src/pagination/served-fonts.ts`, `src/host/adapters.ts`, `src/components/document-editor/banners.tsx`
Verification: `src/layout-engine/font-files/measurer.test.ts`, `src/pagination/unserved-characters.test.ts`, `src/pagination/served-fonts.test.ts`, `src/components/document-editor/banners.test.tsx`, `e2e/regression.spec.ts`

#### DOCE-HOST-1.14.4 - The math font in a host's build

Math on Pretext pages is laid out and drawn by MathJax with the STIX Two font data (DOCE-PAGINATION-12.12), which install with the package and load with the first equation; the host serves no math font. MathJax's SVG output imports its default font through its own `#default-font` import, which no package setting can redirect, so a host's bundler shall map `#default-font` to `@mathjax/mathjax-stix2-font/mjs` (for example webpack's `resolve.alias`, Vite's `resolve.alias` or an esbuild plugin). Without the mapping the build still works and the equations are the same, drawn with STIX Two, but MathJax's default font (New Computer Modern) is bundled too, unused, in the chunk loaded with the first equation. The repository's labs build and bundle check use the mapping, so the sizes the bundle check records are the mapped ones.

Implementation: `scripts/build-labs.mjs`, `scripts/check-bundle-size.mjs`
Verification: `scripts/check-bundle-size.mjs` (`npm run check:bundle-size`, its `mathjax-stix2` load)

### DOCE-HOST-1.15 - Diagrams

The host's optional `diagrams` adapter shall open its own diagram editor on a figure's diagram (`edit(diagram, { signal, onSave })`, a `DiagramRef`: the asset and snapshot the figure names), or on a new one when given null, and resolve with the diagram it stored (`StoredDiagram`): the asset holding its drawing, the snapshot the figure names and its size in pixels, which it always gives, or null when the writer cancels. Each save the host's editor makes while it stays open shall go to `onSave` with the diagram stored, and the editor applies it at once: a new diagram's first save inserts its figure, and a save of the same asset pins the figures showing it to the new snapshot (`pinFigureSnapshot`). The editor aborts the signal when its dialog closes or the drawing is dismissed. Without it the editor offers no diagrams (DOCE-OBJECTS-1.4).

Implementation: `src/host/adapters.ts`
Verification: `src/components/document-editor/figure-dialog.test.tsx`, `src/components/document-editor/figure-drawing.test.tsx`, `src/engine/figure-commands.test.ts`

### DOCE-HOST-1.16 - Following changes

The host may tell the editor of changes it did not make, each until the editor unsubscribes: a document's new saved state whenever anyone saves it (`documents.subscribe`), the latest saved state of a template whenever it is saved (`templates.subscribe`), a change to a document's versions (`versions.subscribe`), and the reader's new capabilities on a document (`permissions.subscribe`).

Implementation: `src/host/adapters.ts`, `src/host/memory-documents.ts`, `src/host/memory-session.ts`
Verification: `src/host/memory-host.test.ts`, `e2e/session-room.spec.ts`

### DOCE-HOST-1.17 - Conflicts with the stored document

A document save refused as `conflict` may carry the document as it is stored now (`error.current`, the save's own failure type `DocumentSaveError`; no other method's error has it), which the editor merges its changes into without loading it again.

Implementation: `src/host/adapters.ts`, `src/host/memory-documents.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.18 - Named versions

The `versions` adapter may save a document's content as a new version with a name or none (`create`), name a version or take its name away (`rename`), and make a version's content the document's current content as a new saved state (`restore`). The in-memory host's `create` of the content and captured discussion the document holds names its latest saved state rather than saving a new one. Changed content, discussion or resolved template settings creates a distinct revision. Optional `loadSnapshot` returns required content, captured discussion and the fully resolved inherited template result from one immutable revision (DOCE-VERSIONS-5.5); legacy `load` remains available. A supplied `baseContent` is a conditional-create baseline: compare body and template atomically before any version or label change and return `conflict` on mismatch. Omitting it makes a direct create unconditional, without protection against concurrent saves; session version saves always provide a detached pre-hook baseline. Restore keeps current discussion and restores content and the original stored template pin only. Captured resolved template presentation is historical display data; ordinary unversioned/inherited template resolution still applies after a restore unless the host explicitly materializes captured settings. In room mode an available `versions.restore` is an authoritative service route: it authorizes and publishes through the room after the session flushes, and service failures never fall back to client replacement.

Implementation: `src/host/adapters.ts`, `src/host/memory-documents.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-1.19 - Drafts

The host's optional `drafts` adapter shall keep at most one draft of a document per mode, read it (`get`, null for none), replace it (`put`) and remove it (`clear`): in store mode the unsaved content, its base revision and any unresolved block or section choices (`conflicts`). In room mode it keeps the shared document's state, the changes the room has not confirmed and the last state the room had confirmed all of (`confirmed`, the base a cache merges from after a new generation), for the room's generation. Version 2 room drafts also carry the last granted `access`, pending `conflicts` including template pairs, and optional `placements` for deleted blocks. The adapter shall atomically keep the complete payload before acknowledging `put`. If it cannot store these fields, it shall return a failure and preserve the previous draft. The reader accepts older, unversioned drafts. The editor touches no browser storage itself.

Implementation: `src/host/session-adapters.ts`, `src/host/memory-session.ts`
Verification: `src/host/memory-host.test.ts`, `src/session/store-refresh.test.ts`

### DOCE-HOST-1.20 - Page lifecycle

The host's optional `lifecycle` adapter shall tell the editor when the page is `hidden`, `visible` again, or being left (`leaving`), as the page's visibility and `pagehide` events say, so the editor reads no page globals.

Implementation: `src/host/session-adapters.ts`, `src/host/memory-session.ts`
Verification: `src/host/memory-host.test.ts`, `e2e/session-room.spec.ts`, `e2e/offline.spec.ts`

### DOCE-HOST-1.21 - Mentions

The editor's comments may take a `mentions` adapter (`MentionsAdapter`), which shall find the people, groups, assistants and kinds of the host's own a comment can mention (`find(query, { signal })`, each a `MentionTarget` with its kind, id, name and, optionally, picture, second line and group size), may write a target into a comment's text in the host's token format (`serialize`) and read it back (`parse`), may turn text pasted into a comment into text and mentions (`resolvePaste`), such as a reserved name into its token, while typed text never becomes a mention, and may say whether a group includes a person (`includes`), so a thread mentioning the group counts as theirs (DOCE-COMMENTS-4.10). Without it comments mention the people the identity adapter finds, as `@[Name](id)`. The editor's `mentions` takes the same `find` for the people the document's text mentions (DOCE-EDITOR-4.23).

Implementation: `src/host/mention-adapters.ts`
Verification: `src/components/document-comments/comment-mentions.test.tsx`

### DOCE-HOST-1.22 - Exports

The host's optional `exports` adapter shall list the exports File > Export offers (`entries`: each a `DocumentExport` with its `id`, `label` and `run`), each run given the document as stored (`content`), its print snapshot once the pages are ready (`snapshot`), and, in its options, a signal aborted when the editor unmounts or a React `Activity` hides it (`run(request, { signal })`). Each run answers with a `HostResult` (DOCE-EDITOR-6.28). Its optional `print`, a `DocumentExport` run the same way, prints the document for File > Print and the `print` key (DOCE-EDITOR-6.38).

Implementation: `src/host/adapters.ts`, `src/host/export-adapters.ts`
Verification: `src/components/document-editor/use-document-exports.test.tsx`

### DOCE-HOST-1.23 - Completion

The host's `completion` adapter shall answer the text that may follow the caret, given the text before it, the rest of its block and the block's element id and type, with the automated session that wrote it. It names the agent a taken completion is attributed to, and may say whether completion can be asked now, and why not, and call back when that changes.

Implementation: `src/host/completion-adapters.ts`, `src/engine/inline-completion.ts`
Verification: `src/engine/inline-completion.test.ts`

### DOCE-HOST-1.24 - Template store

A host whose templates are edited shall pass a template store (`TemplateStoreAdapter`, a `TemplateSourceAdapter` with more requests): `list` the stored templates at their latest revisions (`TemplateSummary`: id, name, parent and saved state); `save` a template's new settings on the revision they were edited from (`TemplateSave`), refused as `conflict` when another revision is stored; `create` a template under its own id, refused as `conflict` when the id is taken; `remove` a template and its revisions, which a host may refuse as `denied`, such as while another template inherits it; and, optionally, list a template's saved revisions newest first (`versions`, each a `TemplateVersion` with when and by whom it was saved), each read with `load(id, { revision })`. A copy is a new template created from another's settings, and a restore saves an old revision's settings as the newest, so neither is a request of its own. Whether a template is for the web layout is the host's to say (DOCE-TEMPLATE-EDITOR-3.6); the stored template format does not hold it.

Implementation: `src/host/adapters.ts`, `src/host/memory-templates.ts`
Verification: `src/host/memory-templates.test.ts`

### DOCE-HOST-1.25 - Actions on the selected text

A host that offers actions on the selected text shall pass a provider (`SelectionActionsAdapter`) to `runSelectionAction`: it is asked for an action by the host's name for it, with the writer's own words when given and the selected passages (`SelectionPassage`), and answers replacements and comments on ranges of those passages by element id and offsets, with the automated session that answered. It names the agent they are attributed to.

Implementation: `src/host/selection-action-adapters.ts`, `src/engine/selection-actions.ts`
Verification: `src/engine/selection-actions.test.ts`

### DOCE-HOST-1.26 - A PDF export

`createPdfExport({ print, save, id, label, fileName, snapshot })` shall make File > Export's PDF entry (`pdf`, labelled `PDF`, by default): it takes the document's print snapshot once the pages are ready, with the snapshot options given, has the host's `print` turn it into a PDF, such as a server printing it with `printSnapshot` (DOCE-EDITOR-6.26), and gives the PDF to the host's `save` as an `application/pdf` file named by `fileName` (`document.pdf` by default). A failed print is the entry's failure, and nothing is printed or saved once the editor unmounts.

Implementation: `src/host/pdf-export.ts`
Verification: `src/host/pdf-export.test.ts`

### DOCE-HOST-1.27 - Opening links

A host that opens the addresses of the document's links itself shall pass a links adapter (`LinkAdapter`, `host.links` of the editor and of the viewer): `open(address, event)` receives each web, mail or telephone address (`http`, `https`, `mailto` or `tel`) a reader opens, trimmed, with the click that asked for it, or null for the context menu's Open link, and opens it as the host chooses, such as in a new tab or in its own view of an address it serves. Without one, the editor and the viewer open the address in a new tab with no opener and no referrer (`openLink`). A fragment, a relative address or another scheme opens nothing. The browser never follows a link of the document in place of the host's page.

Implementation: `src/host/adapters.ts`, `src/utils/link-opening.ts`, `src/components/document-viewer/document-viewer.tsx`
Verification: `src/utils/link-opening.test.ts`, `src/components/document-viewer/document-viewer.test.tsx`

### DOCE-HOST-1.28 - A browser print

`createBrowserPrintExport({ snapshot, document, id, label })` shall make a host print (`exports.print`, `print`, labelled `Print`, by default) through the browser's print dialog: it takes the document's print snapshot once the pages are ready, with the snapshot options given, such as the stylesheets that style the pages, puts it in a hidden frame (`aria-hidden`, out of the tab order) of the host's page (`document`, the page's own by default), prints the frame once its document, stylesheets, images and fonts have loaded, so the dialog shows the pages alone, and removes the frame once its window says the print ended (`afterprint`), however long the dialog stays open; a frame whose print never says so goes after ten minutes. If the editor unmounts or aborts before printing, the export shall return `unavailable` and remove any frame without waiting for the snapshot, frame or fonts to load. A browser that throws while opening the print dialog shall also return `unavailable` and leave no frame behind.

Implementation: `src/host/browser-print.ts`
Verification: `src/host/browser-print.test.ts`

### DOCE-HOST-1.29 - One way to ask an adapter

An adapter may throw or reject instead of answering. The editor shall ask every asynchronous adapter method through `hostResult()` (`src/host/host-result.ts`), which reads a throw or a rejection as `unavailable`, with the message of the error thrown. The `ui/host-calls` lint rule shall refuse an asynchronous adapter call made anywhere else in library source: the call is written inside a function typed `HostCall`, which only `hostResult()` calls. An adapter method that hands its call on to an adapter it wraps passes the rule to its own caller. The host's own modules (`src/host/`) implement adapters and are not checked.

Implementation: `src/host/host-result.ts`, `eslint-rules/host-calls.js`, `eslint.config.js`
Verification: `test/host-calls-rule.test.ts`, `src/components/document-comments/comment-mentions.test.tsx`, `src/engine/proofing-options.test.ts`

### DOCE-HOST-1.30 - One way to stop an adapter call

Every asynchronous adapter method shall take its abort signal, when it takes one, in an options object given last (`HostCallOptions`: `method(subject, { signal })`), never as a positional argument or inside the request, and a method's own options shall extend it: `templates.load(id, { revision, signal })`, `assets.upload(file, { signal, current })`, `assets.search(query, { signal, cursor })`, `diagrams.edit(diagram, { signal, onSave })`, `fonts.load(families, { signal, timeout })`, `scripts.check(source, { signal, context })`. A completion, a selection action and an export get the signal beside their request (`complete(context, { signal })`, `run(request, { signal })`). The options object stays optional, so a host may ignore it.

Implementation: `src/host/adapters.ts`, `src/host/asset-adapters.ts`, `src/host/completion-adapters.ts`, `src/host/selection-action-adapters.ts`, `src/host/export-adapters.ts`
Verification: `src/components/document-editor/figure-drawing.test.tsx`, `src/components/document-editor/script-dialog.test.tsx`, `src/components/document-editor/use-document-exports.test.tsx`, `src/engine/inline-completion.test.ts`, `src/engine/selection-actions.test.ts`

### DOCE-HOST-1.31 - One host prop

A component that reaches the host shall take its adapters in one `host` prop, by the names `EditorHost` gives them, and never as props of their own: `DocumentEditor` takes `host?: Partial<EditorHost>` (its `telemetry`, `fonts`, `assets`, `diagrams`, `codeSource`, `references`, `glossary`, `scripts`, `variables`, `feedback`, `links`, `exports`, `selectionActions` and `mentions`, and, beside the `comments` options, its `comments` store and `identity`); `DocumentViewer` reads the host's `links`; `DocumentCommentsPanel` takes a `CommentsHost` (`comments` and `identity` required); `DocumentContributors`, `DocumentSidePanel` and `DocumentHistory` read the host's `identity`; and `TemplateWorkspace` takes a `TemplateWorkspaceHost` (`templates` required, its template store), with the font families its pickers offer as `fontFamilies`. An editor's comments shall show only with both the `comments` options and the host's `comments` and `identity`; its mention menu only with `mentions` set and the host's `mentions`, `mentions` holding only what the editor does with a mention (`onMention`); and its handle's `runSelectionAction` asks the host's `selectionActions`, answering null without them. A `host` whose adapters are the same objects as before shall draw nothing again, even when the object holding them is new.

Implementation: `src/host/adapters.ts`, `src/components/document-editor/document-editor.tsx`, `src/components/document-comments/document-comments.tsx`, `src/components/document-comments/comments-panel.tsx`, `src/components/template-workspace/template-workspace-types.ts`
Verification: `src/components/document-editor/document-editor.test.tsx`, `src/components/document-comments/comments-panel.test.tsx`

### DOCE-HOST-1.32 - One adapter shape

Every member of an adapter shall be declared as a property holding a function (`load: (id, options) => …`), never in method syntax, so a host may pass an adapter's functions on without binding them; every list an adapter answers or hands a listener shall be `readonly`; every `subscribe` shall name its callback `listener`; a method's input shall be a named type (`DocumentSave`, `VersionCreate`); and the files that declare adapters shall end in `-adapters.ts`. The room connection keeps the room provider's own names (DOCE-SESSION-3.7).

Implementation: `src/host/adapters.ts`, `src/host/comment-adapters.ts`, `src/host/session-adapters.ts`, `src/host/font-adapters.ts`
Verification: `src/host/memory-host.test.ts`

## DOCE-HOST-2 - Capabilities

### DOCE-HOST-2.1 - Capabilities, not roles

The host shall describe the reader's permissions on a document as `EditorCapabilities`: whether they may `edit`, `suggest`, `comment`, `decide` on other readers' suggestions, `saveVersion` and open the document's `history`. `FULL_CAPABILITIES` allows all of them and `READ_ONLY_CAPABILITIES` none, the reader's capabilities while they are not yet known. The editor shall never interpret host role names.

Implementation: `src/host/capabilities.ts`
Verification: `src/host/capabilities.test.ts`

### DOCE-HOST-2.2 - Editing mode

`resolveEditingMode(capabilities, context)` shall return `read` for a historical version; otherwise `edit` when the reader may edit; otherwise `read` while a collaboration connection is `pending` or `read-only`; otherwise `suggest` when they may suggest, `comment` when they may only comment, and `read` when they may do none of these.

Implementation: `src/host/capabilities.ts`
Verification: `src/host/capabilities.test.ts`

### DOCE-HOST-2.3 - Comments without a connection

`canComment(capabilities, context)` shall be true when the reader may comment and the version is not historical, whatever the connection state, because comments go through the document store until the connection accepts them.

Implementation: `src/host/capabilities.ts`
Verification: `src/host/capabilities.test.ts`

## DOCE-HOST-3 - In-memory host

### DOCE-HOST-3.1 - Complete standalone host

`createMemoryHost(options)` shall return an `EditorHost` with in-memory identity, permissions, documents, templates, assets, comments and versions. It shall default to a reader named Reader with every capability and no documents.

Implementation: `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.2 - Isolated values

The in-memory stores shall return copies, so a caller that mutates a loaded document, template or thread does not change what is stored, and two hosts shall share nothing. Thread creation and updates shall also detach their stored data from the request. The identity adapter shall copy its input and return copies of every person it reports, including the current reader.

Implementation: `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.3 - People lookup

The in-memory identity adapter shall find people whose names contain the query, ignoring case and surrounding spaces, and resolve people by id, leaving out unknown ids. The reader is always among the people it knows.

Implementation: `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.4 - In-memory comments

`createMemoryComments(identity, options)`, which the in-memory host uses, shall keep threads by document, starting with `options.threads`, attribute comments to the identity's reader at `options.now`, refuse a thread id already used with a `conflict` error, and answer a missing thread with a `not-found` error. Generated reply ids shall be distinct within the thread, including seeded entries. Retrying a reply by its id shall retain the original timestamp and leave subscribers undisturbed.

Implementation: `src/host/memory-comments.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.5 - In-memory versions

The in-memory host shall keep every state of a document it saves as a version, attributed to the reader at `options.now`, from the state it started with.

Implementation: `src/host/memory-host.ts`, `src/host/memory-documents.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.6 - In-memory linked code

The in-memory host's code source shall resolve a URL from the source files of `options.code`, by the URL without its fragment, to the lines its fragment names, and a URL it has no file for to a `not-found` error.

Implementation: `src/host/memory-host.ts`, `src/model/linked-code.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.7 - In-memory glossary and citations

The in-memory host's glossary shall start with `options.glossary`, find unarchived entries whose abbreviation or expansion holds the query, ignoring case, add trimmed entries attributed to the current reader at `options.now`, and resolve the ids it holds. Generated ids shall be distinct from existing entries, including seeded ones. Its reference source shall find the citations of `options.citations` whose label holds the query.

Implementation: `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.8 - In-memory comment changes

The in-memory comment store shall edit and delete only the reader's own comments, refusing another's with a `denied` error, keep each comment's reactions by emoji as the people who reacted, treating every host reaction name as an ordinary key, and tell each subscriber of a document its threads after every change.

Implementation: `src/host/memory-comments.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.9 - In-memory scripts

The in-memory host shall run scripts with `options.scripts`, giving it the request, and resolve with what it returns as the output's content, recording as its provenance's `inputs` the key `options.scriptInputsKey` gives the script, which it also gives as the runner's `inputsKey`, or an `unavailable` failure with the message of what it throws, give the names of `options.scriptVocabulary` and check a script with `options.checkScript`; without `options.scripts` it has no script runner.

Implementation: `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`, `e2e/full-editor-options.spec.ts`

### DOCE-HOST-3.10 - Driving an in-memory host

The in-memory host's `memory` controls shall make each store request (document loads and saves, template loads, version requests and draft writes) take the latency set (`setLatency`), fail the next requests of a kind with a given error (`failNext`), give the reader other capabilities and tell the subscribers (`setCapabilities`), and tell the lifecycle subscribers of a lifecycle change (`emitLifecycle`), for labs and tests.

Implementation: `src/host/memory-session.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-host.test.ts`

### DOCE-HOST-3.11 - In-memory completion

The in-memory host shall answer completion requests with `options.complete`, as the agent `memory-completion`, each answer its own session, or with an `unavailable` failure with the message of what it throws; without `options.complete` it has no completion provider.

Implementation: `src/host/memory-completion.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-completion.test.ts`

### DOCE-HOST-3.12 - In-memory templates

The in-memory host's `templates` shall be a template store (DOCE-HOST-1.24) over `options.templates`, a template listed again being its next revision: saves check the base revision and tell the template's subscribers, a created template needs a free id, a template another inherits cannot be removed, and each save is a version, recorded with the reader's id and the time `options.now` gives. Recreating a removed template id shall use a new revision and advance its sequence beyond the removed template’s last save. An old pin shall never resolve to the replacement, and a save based on the old revision shall conflict.

Implementation: `src/host/memory-templates.ts`, `src/host/memory-host.ts`
Verification: `src/host/memory-templates.test.ts`
