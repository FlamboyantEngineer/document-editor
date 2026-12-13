# Editing

A document is edited through the plugins `createDocumentEditing(schema, options)` returns, or the kit extension `createDocumentEditingExtension(options)` contributes: the undo history, element ids, table editing (DOCE-TABLES) and the document's keys, ahead of ProseMirror's base keymap. Other extensions' keys come before them.

## DOCE-EDITING-1 - Element ids

### DOCE-EDITING-1.1 - Unique ids

After a local change that adds or moves elements, every element of the content shall hold an id of eight hexadecimal digits (`ELEMENT_ID_PATTERN`, a fresh one from `createElementId`) that no other element holds: an element without one, with one of another form, or with one another element holds gets a fresh one, the later of two the change touched and the touched one of a pair it touched only one of (DOCE-EDITING-1.9). `assignElementIds`, which reads the whole document, gives the later of two holders a fresh one. An id already held anywhere in the document is reserved, even when the allocator offers it for an element before its original. Bulk assignment (`withElementIds`) and transaction assignment follow the same allocation order. The parts a split element is laid out in shall share its id, and page chrome (sections, pages, headers, footers and footnote areas) shall get none. An inline atom, such as a mention or an equation, is an element too: a change that inserts one gives it an id, while a change that inserts only text gives none (DOCE-EDITING-1.3). The change that gives the ids is derived, never the writer's own, so no filter that guards content from the writer refuses it: a block pasted where the edit lock (DOCE-EDITING-4.1) covers it once it is in, and the content of an embed or a script block's output inserted whole (DOCE-EMBEDS-2.1, DOCE-OBJECTS-4.3), get ids as any other. It keeps a node the change selected selected.

Implementation: `src/engine/element-ids.ts`, `src/model/element-id.ts`
Verification: `src/engine/document-editing.test.ts`, `src/engine/element-ids.test.ts`, `src/engine/edit-lock.test.ts`, `src/engine/embeds.test.ts`

### DOCE-EDITING-1.2 - Authorship

An element that gets an id because the writer's change inserted it, the whole of what a step put in, or wrapped content in it as a typed `- ` wraps a paragraph in a list, or because it copied another's, as the second half of a split paragraph does, shall be attributed to the writer `author` names. An element the change did not insert that gets an id only because it had none keeps its author or stays without one, so clearing the formatting of elements without ids or inserting a table among them signs nothing but what the writer made. An element that keeps its id keeps its author, except the text blocks of a split (DOCE-EDITING-1.8).

Implementation: `src/engine/element-ids.ts`
Verification: `src/engine/document-editing.test.ts`, `src/engine/element-id-authors.test.ts`

### DOCE-EDITING-1.3 - Changes left alone

Changes from elsewhere (`isRemote`), changes that stay out of the history, such as the pagination's, and changes that only edit text or marks shall not be given ids, so typing never walks the document.

Implementation: `src/engine/element-ids.ts`
Verification: `src/engine/document-editing.test.ts`

### DOCE-EDITING-1.4 - Identified when opened

Element ids are an invariant of an open document, not a repair. A document is identified before its editor state exists: `withElementIds(doc)` gives each element without a valid id of its own one (DOCE-EDITING-1.1), attributed to nobody, and names each table's columns, so identifying it is no change, no history entry and no writer's work. A store session does it to each document it opens or shows (DOCE-SESSION-1.7), a room when it is seeded (`encodeRoomDocument`), and `createDocumentFile` and `composeDocumentFile` give the files they make ids. A host that builds an editor state itself gives its document ids the same way.

Implementation: `src/engine/element-ids.ts`, `src/session/store-session.ts`, `src/session/store-refresh.ts`, `src/session/drafts.ts`
Verification: `src/engine/element-ids.test.ts`, `src/session/document-session.test.ts`, `e2e/editor-options.spec.ts`

### DOCE-EDITING-1.5 - Copies are new

`clearCopiedIdentity(slice)` shall make pasted content new: every element in it has the identity attributes a copy clears reset (DOCE-SCHEMA-2.3), and its text loses its contributor marks, so the element ids give the copy fresh ids attributed to its paster and the original keeps its own, wherever the copy lands. The slice keeps its open depths. Content moved by dragging it within the document is the same content and keeps its identity, so the clipboard pipeline runs the filter on pastes and copied drops only.

Implementation: `src/engine/copied-identity.ts`
Verification: `src/engine/element-ids.test.ts`

### DOCE-EDITING-1.6 - Stored ids

`checkStoredIds(file)` shall list, in document order, each element of a stored document (every stored node but text, outside a footnote's own text) whose id is missing, not of the id form (DOCE-EDITING-1.1) or held by an earlier element, with its path; a footnote's element id is its `elementId`. `assignStoredIds(file, { newId, author })` shall give a copy in which each of those elements has a fresh id from `newId` that no other element holds, attributed as DOCE-EDITING-1.2 says: an element that repeated an earlier id is a copy, so it takes `author` and drops its assistant session, and any other keeps its author or takes `author` when it has none. The same `newId` sequence shall give the same document. `copyDocumentFile(file, { newId, author })` shall give a new document made from a stored one, as a host's "copy from" makes it: every element gets a fresh id from `newId`, held by no other element, and is attributed to `author` as a copy is (DOCE-EDITING-1.5), without an assistant session, and the text keeps no comment highlights, since the copy has no threads. Generated ids shall differ from those of the source, and each internal reference or fragment link (`#<id>`) to a copied element shall name its new id. The rule includes fragment links in footnotes, page regions and the previous formats a suggestion records. An unresolved internal target or unmatched fragment stays unresolved, and a duplicate source id refers to its first element as during id repair. References and links to other documents keep their original targets.

Implementation: `src/model/format/document-format-ids.ts`
Verification: `src/model/format/document-format-ids.test.ts`

### DOCE-EDITING-1.7 - An element lifecycle

A host shall be able to build an element lifecycle of its own (states, stamping and gating) from the library's parts, as `docs/recipes/element-lifecycle.md` shows: the state declared as an identity attribute that a copy clears (DOCE-SCHEMA-2.3), a plugin stamping elements without a state, and the edit lock (DOCE-EDITING-4.1) refusing edits inside, joins into, and a list or a quote put around, an element in a frozen state. The library holds no states or transitions.

Implementation: `src/model/schema/element-attributes.ts`, `src/engine/edit-lock.ts`
Verification: `test/element-lifecycle.test.ts`

### DOCE-EDITING-1.8 - Splits

Who splits a text block and who wrote it shall be kept apart. When Enter splits a paragraph, a heading or a list item's paragraph that holds text, in a table cell too, both text blocks shall be attributed to the writer `author` names, and the text carried into either of them that has no writer of its own (a contributor mark, a suggested insertion or a reference) shall take a contributor mark naming the split block's writer, so the document's authorship (DOCE-COLLAB-3.1) still reads it as theirs; there is no such mark when the block had no writer or the splitter wrote it. The content half keeps its id and the other half gets a fresh one (DOCE-EDITING-2.3), and text typed right after the split is the typist's (DOCE-COLLAB-3.1). A writer who only split a block wrote none of its text, so they are no writer of the document. A block a pending suggestion inserts, as a split's or a join's copy, keeps its writer when split, both halves alike, so the suggestion stays its writer's (DOCE-SUGGESTIONS-1.15).

Implementation: `src/engine/split-authorship.ts`, `src/engine/element-ids.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/split-authorship.test.ts`, `src/engine/document-editing.test.ts`

### DOCE-EDITING-1.9 - Ids read where a change reached

The element ids shall keep how many elements hold each id as the document changes, read only where each step replaced something and on the elements standing in its place, so a change is given ids by reading the elements it touched, never the whole document. An element a change touched keeps its id when no other element holds it, or when the others holding it are among those touched and it comes first; an id held by an element the change did not touch stays that element's, and the touched ones holding it are copies. A fresh id is one no element holds. An edit inside one table cell touches only the changed blocks within that cell. The other cells keep their ids even if the writer copies a paragraph into an earlier cell. Only the tables among the touched elements have their columns named. An Enter in a 300-page document costs the element ids under a millisecond.

Implementation: `src/engine/element-ids.ts`, `src/engine/element-id-counts.ts`
Verification: `src/engine/element-id-counts.test.ts`, `src/engine/element-ids-perf.test.ts`, `src/engine/element-ids.test.ts`, `src/engine/document-editing.test.ts`

## DOCE-EDITING-2 - Keys

### DOCE-EDITING-2.1 - Formatting and block types

`Mod-b`, `Mod-i`, `Mod-u`, `Mod-Shift-s`, `Mod-.` or `Mod-;`, `Mod-,` or `Mod-'`, and `Mod-Alt-i` shall toggle bold, italic, underline, strikethrough, superscript, subscript and code, as the shortcut table binds them by default (DOCE-EDITOR-6.2). `Mod-Shift-1` to `Mod-Shift-6` shall make the selected paragraphs and headings headings of that level and `Mod-Shift-0` paragraphs (`setTextblockType`, which the toolbar and menubar run too), every one the selection covers, while a code block or any other text block there keeps its type; a block whose type changes keeps its identity attributes (DOCE-SCHEMA-2.3): its element id, its author, the parts it is split into and the host's own; its look, such as a custom style, is the new type's. `Mod-\` shall clear character formatting and turn headings back into paragraphs; links, comments and suggestions stay. Formatting and paragraph styles apply to every selected body range. A list wraps each body separately in the same edit.

At a caret, clearing character formatting applies to text typed next, including when the command also turns its heading into a paragraph. Existing text keeps its character formatting when none of it is selected.

Implementation: `src/engine/document-editing.ts`, `src/engine/editing-commands.ts`, `src/engine/block-type.ts`, `src/engine/selected-nodes.ts`, `src/engine/body-list.ts`
Verification: `src/engine/document-editing.test.ts`, `src/engine/block-type.test.ts`, `src/engine/body-formatting.test.ts`, `src/components/document-editor/format-items.test.ts`

### DOCE-EDITING-2.2 - Lists

`Mod-Shift-8` and `Mod-Shift-7` shall wrap the selected blocks in a bulleted or numbered list, joined with a list of the same kind right before or after. In a list, Tab and Shift-Tab shall nest and lift the item, Enter in an empty item shall lift it, and Backspace at the start of an empty item shall remove it. Two lists of one kind that a local change leaves side by side, as by deleting what stood between them or putting a lifted item back in a list, shall become one list in the same undo step, a numbered list joining the one before it only when it carries on its count; a collaborator's change is left as it arrives, and a change of text alone, which moves no block, joins nothing, so lists a collaborator left side by side stay apart while a writer types or formats text in them, and a writer who may only suggest is never sent a join they could not make. Wrapping a paragraph in a numbered list preserves a neighboring list’s deliberate restart. Backspace removes an item as empty only when it holds one empty text block, so an inline object or a nested list is kept.

Implementation: `src/engine/document-editing.ts`, `src/engine/editing-commands.ts`, `src/engine/list-joins.ts`
Verification: `src/engine/document-editing.test.ts`, `src/engine/list-joins.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-2.3 - Enter

Enter shall add a line in code, except on a second empty line at the end of a code block, where it takes both empty lines out and adds a paragraph after the code with the caret in it, split a list item, add a paragraph after a selected block, such as a figure, a page break, a rule, a list of contents, a template block or linked code, wherever the block stands, with the caret in it and the block left as it was, lift an empty block out of its parent, or split the text block, in a table cell within the cell, replacing a selected range of text; a split paragraph's new half shall keep its level. A split at the start of a text block, or of a list item, shall keep the element's identity with its content and make the empty block before it the new element, with a fresh id by the writer (`keepIdentityWithContent`), so a referenced heading keeps its id; a block split by the pagination is left to it.

Shift+Enter shall insert a hard line break at the caret or replace selected text with one, with the caret immediately after it in the same paragraph, heading, list item or table cell. In code it inserts a newline even on a second empty line. Footnote entries and captions stay on one line. A selection across a table cell boundary follows DOCE-EDITING-2.10.

When all section bodies are selected, Enter replaces their contents with a paragraph break in the first body. Shift+Enter puts a hard line break there. Both keep the other bodies empty and preserve every section's page regions (DOCE-EDITING-2.6).

Implementation: `src/engine/document-editing.ts`, `src/engine/editing-commands.ts`, `src/engine/split-identity.ts`, `src/engine/block-keys.ts`, `src/engine/delete-in-place.ts`
Verification: `src/engine/document-editing.test.ts`, `src/engine/block-keys.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-2.4 - Across pages

Backspace at the start of a page's first text block, and Delete at the end of its last, shall act on the text across the page break: they run on the canonical document, where no page break divides it (DOCE-PAGINATION-7.11), so the other part of a split element loses its last or first character, and any other text block joins this one. The pages are then laid out again, with the caret where it was in the text.

Implementation: `src/pagination/projection-input.ts`, `labs/src/editing.lab.ts`
Verification: `e2e/editing.spec.ts`

### DOCE-EDITING-2.5 - Paragraph levels

Outside a list, where the template numbers paragraphs, Tab and Shift-Tab shall move the selected top-level paragraphs one level deeper or shallower, between 1 and 6; the parts of a split paragraph keep one level. Tab and Shift-Tab shall never move the focus out of the document; the region keys do (DOCE-EDITING-2.14). A whole paragraph changes at its selected position, even if another unrepaired paragraph repeats its id. Only a laid-out part shares the level change with other parts of its id.

Implementation: `src/engine/editing-commands.ts`
Verification: `src/engine/document-editing.test.ts`

### DOCE-EDITING-2.6 - Select All and page breaks

`Mod-a` and Edit > Select all shall select the complete bodies of all sections, including lists, tables and standalone objects. The selection contains one range per body. Headers, footers and footnote areas stay outside those ranges. From inside a header, footer or footnote area, the command selects that region's text. The caption rule in DOCE-OBJECTS-2.5 still applies. In a document without page regions, the command selects the entire document.

Formatting applies to all selected body ranges. A list wraps each body separately. A code block made from the selection contains the selected body text in document order. Copying the body selection takes its blocks in document order. Cutting, deleting, typing or pasting over it shall retain every section, its identity, settings, header and footer. A replacement goes in the first body. Each remaining section has an editable empty paragraph. After deletion the first body also has an editable empty paragraph. The caret returns to the first body, at the end of the replacement. One undo restores the original document and its selected bodies. Reflow, transaction mapping and selection serialization preserve the body scope.

`Mod-Alt-Enter` shall insert a page break (`insertPageBreak`) at the caret in a text block on its own on the page, splitting it there, or before it with the caret at its start; elsewhere, such as in a list or a table, after the top-level block holding the selection, with the caret in the text block after it, which it adds when there is none. `Mod-z` shall undo, and `Mod-y` and `Mod-Shift-z` redo.

A forward or backward text selection that starts in one section's body and ends in another shall edit the selected portions of the bodies in document order. Replacement text or pasted content follows the unselected prefix in the first section. The last section retains its unselected suffix. A fully selected intermediate section keeps an editable empty body. Each section keeps its identity, settings and page regions. The caret ends immediately after the replacement, or at the original start of the selection after deletion. When a body selection's paste ends with a standalone block atom, the next character goes after the atom. The editor uses a gap cursor or, where the schema and neighboring content allow no gap cursor, a following editable paragraph. Undo restores the content and the directed selection.

Pasting a table over a text selection across sections shall replace those body ranges in document order, even when the selection ends in a table cell. Reversing the selection shall produce the same result. An empty paste leaves the selection and text unchanged.

When the entire selection is one body paragraph, commands that replace selected inline content shall retain their ordinary text-selection behavior. This includes inserting a footnote, citation, abbreviation, template variable or image, and converting selected text to inline math.

Implementation: `src/engine/body-atom-caret.ts`, `src/engine/body-replacement.ts`, `src/engine/body-selection.ts`, `src/engine/body-selection-view.ts`, `src/engine/document-editing.ts`, `src/engine/editing-commands.ts`, `src/engine/inline-command-selection.ts`, `src/engine/section-text-selection.ts`, `src/engine/section-text-replace.ts`, `src/engine/shortcut-commands.ts`
Verification: `src/engine/body-selection.test.ts`, `src/engine/body-inline-commands.test.ts`, `src/engine/section-text-selection.test.ts`, `src/engine/document-editing.test.ts`, `e2e/body-selection.spec.ts`, `e2e/section-text-projection.spec.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-2.7 - Objects beside text

At the start of a text block after an object, a table or an atom such as an equation or a figure, Backspace shall select the object instead of joining into it, and Delete at the end of a text block before one likewise; the next press deletes it. A footnote marker is met the same way: Backspace right after it, or Delete right before it, selects the marker, which the reference stylesheet highlights, and the next press deletes it with its note. A gap cursor stands between objects where no text block is, in the pages' content too, and Enter there adds a paragraph. Mod-Space clears formatting.

Implementation: `src/engine/document-editing.ts`, `src/engine/block-keys.ts`, `labs/reference/document.css`
Verification: `src/engine/document-editing.test.ts`, `src/engine/block-keys.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-2.8 - Footnote entries

A footnote entry shall stay one paragraph of text: Enter and Shift+Enter add nothing in it, Backspace at its start and Delete at its end join nothing, and nothing joins into it from outside (`isolating`).

Implementation: `src/engine/document-editing.ts`, `src/model/schema/footnote-nodes.ts`
Verification: `src/engine/document-editing.test.ts`

### DOCE-EDITING-2.9 - Blocks stay in the body

A command that adds a block (a table, a page break, an object or a script block) shall add it in the body, beside the top-level block holding the caret (`findNewBlockRange`); with the caret in a page header, footer or footnote area, or a page itself selected, it shall not apply, so no block is ever added outside the pages' content. `canInsertBlock(state)` says whether one can be added.

Implementation: `src/engine/block-place.ts`, `src/engine/tables.ts`, `src/engine/editing-commands.ts`
Verification: `src/engine/block-place.test.ts`

### DOCE-EDITING-2.10 - Backspace and Delete between blocks

When a text selection reaches into a table, every row of that table shall remain, even when all text in a row is selected. A replacement shall retain the starting paragraph for the new content even if all of its text is selected. This keeps typed text out of the following caption. Enter shall delete the selection in place and split the starting block as usual, making a new item in a list or a newline in code. The unselected text at the other end stays in its original container. One undo restores the original text and selection.

Across sections, Backspace and Delete shall use the separate body ranges in DOCE-EDITING-2.6 even if an endpoint is inside a cell or caption. Every section and its header and footer remain in place.

Backspace at the start of a text block shall join it into the text block before it, which keeps its type, with the caret at the join, and Delete at the end of a text block shall join the next one into it likewise. Backspace in an empty paragraph with no block before it, such as the first of a section, and Delete in an empty paragraph with a block after it, shall remove the paragraph and put the caret at the start of the next block. Neither shall join one table cell into another.

Modified deletion keys, including Ctrl+Backspace and Ctrl+Delete (Option+Backspace and Option+Delete on macOS), shall follow the same rule as plain Backspace and Delete when a selection crosses a table cell, caption or footnote boundary.

A selection whose ends stand in the text of different homes, one of them a box of its own (a table cell, a caption or a footnote entry) and the other the body, a list or quote in it, or another box, shall never join: Backspace, Delete, a cut, and typing or pasting over it delete the selected text of each text block and each block other than a text block it holds whole, except a table's cells, whose text alone goes, and leave the rest of each side in its own home, with the caret, and what was typed or pasted, where the selection started (`deleteAcrossHomes`, `createDeleteInPlace`). A selection that starts in the caption of a table or code block and runs past that object takes the object and its whole caption, as the caption names the object and stands with it alone, and what replaces the selection lands where the object stood, at the start of the rest of the block the selection ends in; across two sections (DOCE-EDITING-2.6) typed or pasted text gets a paragraph of its own there. A body's text block whose whole text it holds goes whole, as a join would take it, where its parent can do without it, and so does a footnote entry whose reference the selection holds; any other text block it holds whole, as a caption or a cell's only paragraph, keeps its place and its element id. A writer who suggests (DOCE-SUGGESTIONS-1.1) deletes the selected text alone, which the suggestion strikes, and no block whole: a block of the writer's own pending insertion it holds, such as a table, would otherwise be taken back outright together with the text it strikes, a change a room's guard refuses from a writer who may only suggest. Joined, one home's text would move into the other, which a shared document holds as a deletion and a copy, so another writer's change to that text at the same moment would be lost or come back (DOCE-COLLAB-6.10). A selection within one home, as across two paragraphs or into a list item, and one between the bodies of two pages or sections (DOCE-EDITING-2.6), joins as before.

Implementation: `src/engine/document-editing.ts`, `src/engine/block-keys.ts`, `src/engine/editing-commands.ts`, `src/engine/delete-in-place.ts`, `src/engine/caption-holder-range.ts`, `src/engine/section-text-replace.ts`, `src/engine/writer-change.ts`
Verification: `src/engine/block-keys.test.ts`, `src/engine/delete-in-place.test.ts`, `src/engine/delete-in-place-suggest.test.ts`, `src/engine/delete-in-place-captioned.test.ts`, `src/engine/section-text-selection.test.ts`

### DOCE-EDITING-2.11 - Undo shows its change

An undo or a redo (`undoCommand`, `redoCommand`), of the editing history or of a shared document's own undo (DOCE-COLLAB-6.3), shall bring the change it makes into view after any transactions the plugins append to it. With its final selection out of view, the area that scrolls the document scrolls it to about a third of the way down. With it in view, nothing scrolls. A shared document's undo puts the caret at the end of what it changed, where the history's restores the selection it recorded. Another scroll to the selection, such as a later key's, scrolls as the view does (`createHistoryReveal`, which the editing plugins install).

Implementation: `src/engine/history-reveal.ts`, `src/engine/undo-commands.ts`, `src/collab/undo.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/history-reveal.test.ts`, `src/collab/undo.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-2.12 - The caret comes into view

Wherever the caret is sent, the reader shall see it, and nothing else shall move. `scrollRangeIntoView(view, { from, to }, options)` brings a range into view by scrolling only the area that scrolls the document (the nearest ancestor of the view that scrolls vertically, else the window), never the editor's root, the host's page or any other area around it: vertically by as little as shows the range (`align: 'nearest'`, the default), or with it in the middle (`center`), a third of the way down (`third`), at the top (`start`) or at the bottom (`end`), and sideways only when the range's start is outside the width shown. It keeps the range 5 pixels inside the area's edges, less its CSS scroll padding, which is how a stylesheet says what floats over the document (DOCE-EDITOR-7.5); `always` scrolls a range already in view too, and `behavior` scrolls smoothly; it is refused where the view cannot place the range. `createSelectionReveal`, which the editing plugins install after the history reveal (priority 102), scrolls every transaction's caret so: while the writer works in the document, as little as shows the caret where the browser draws it (`caretBox`, the focus end of the browser's selection, so a caret in a repeated header or a footnote's copy is found where it shows; `revealCaret`); and when a transaction that sets the selection and asks to show it (`scrollIntoView`) is dispatched while focus is outside the document, where ProseMirror scrolls nothing (the find bar's next and previous match, a host's `select`, a panel, a menu or a host's button running a command), with the selection in the middle of the view unless it shows already, an undo's change a third of the way down (DOCE-EDITING-2.11). A transaction that asks to show the selection without setting it, as an automation edit does, scrolls nothing from outside. Typed text shows the caret too, in both layouts, as the writer types it: past the bottom edge as a line wraps, and after the writer scrolled the caret away. On the pages, the typed key carries no scroll of its own, as reading the caret's place there would lay the pages out on every key; the caret is brought into view on the frame after the key instead (`createTypingReveal`), at most once a frame, and only when it may have left the view: the writer scrolled since it was last shown, the pages were laid out again, or the typed block changed height, then again once that block is laid out. The web layout inserts typed text as the pages do (`insertTypedText`), asking to show the caret.

Implementation: `src/engine/selection-reveal.ts`, `src/engine/reveal.ts`, `src/utils/scroll-frame.ts`, `src/engine/history-reveal.ts`, `src/engine/document-editing.ts`, `src/engine/search.ts`, `src/engine/proofing-commands.ts`, `src/components/document-editor/editor-handle.ts`, `src/pagination/typing-reveal.ts`, `src/components/document-editor/typed-text.ts`
Verification: `src/engine/selection-reveal.test.ts`, `src/engine/reveal.test.ts`, `src/engine/history-reveal.test.ts`, `src/pagination/typing-reveal.test.ts`, `e2e/reveal.spec.ts`

### DOCE-EDITING-2.13 - Paging keys

PageDown and PageUp shall move the caret a page down or up and the document with it, and nothing else shall move: the area that scrolls the document (DOCE-EDITING-2.12) scrolls by the height it shows, less its scroll padding, vertically only, and the caret goes to the text at its old place on screen, a line inside the area's edges, looking a line above and below in turn where that place is a gap between pages, a header, a footer or a footnote area. A page with no body text on screen, such as a full-page figure, keeps the caret where it was, and on the first or last page, where the area cannot scroll, the caret goes to the first or last body text. Mod-Home and Mod-End do the same (DOCE-PAGINATION-7.21), the document's top showing with the first. Shift extends the selection to where the caret goes. The browser's own paging in an editable element, which aligns the caret with the top left of every area that scrolls and so moves the document sideways and the host's page with it, never runs. In a document that cannot be edited, such as the reading mode, the keys only scroll the area: by a page, or to the document's top or end. `createPageKeys`, which the editing plugins install before the keymaps (priority 880), handles the keys; with Alt, with both Ctrl and Meta, or while composing, it leaves them to the keymaps and the browser.

Implementation: `src/engine/page-keys.ts`, `src/engine/body-edge.ts`, `src/utils/scroll-frame.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/page-keys.test.ts`, `e2e/reveal.spec.ts`

### DOCE-EDITING-2.14 - Leaving the document by key

As Tab stays in the document, the shortcut table's region keys (DOCE-EDITOR-6.2) shall take a keyboard user from the document to every part of the editor's chrome and back, in editing and in reading: `next-region` (F6) and `previous-region` (Shift+F6) cycle the document, the menubar, the toolbar, the find bar, the banners, the panels and panes beside the document (a collapsed panel by its rail) and the status bar, in that order, skipping a part not shown or with nothing to focus; `focus-toolbar` (Alt+F10) goes to the toolbar over selected text while it shows (DOCE-EDITOR-4.21), else to the toolbar, else to the menubar; `focus-document` (Escape) in any part of the chrome returns to the document, unless something there took that Escape first, such as an open menu or a field it cancels. Entering a part focuses the control last focused in it while it still shows, else its first (a panel's content before its resize handle); entering the document focuses the editor, or for a reader the document's scroller. A host remaps or unbinds each key through the table.

Implementation: `src/components/document-editor/chrome-regions.ts`, `src/utils/document-focus.ts`, `src/components/document-editor/selection-toolbar.tsx`, `src/engine/shortcuts.ts`
Verification: `src/engine/shortcuts.test.ts`, `e2e/chrome-keys.spec.ts`

### DOCE-EDITING-2.15 - Leaving a table or code block that ends the body

A table or code block that is the last block of a page's content or of an unpaged section, which nothing follows for the caret to move to, shall not hold the caret. ArrowDown on the last drawn line of its last row (any cell of that row) or of its code, and a press in the empty space below it on its page, in the page's content or on the page under the content (as the web view's page, whose content is as tall as its blocks, has), when its last row or line is that page's last text, shall add an empty paragraph after it and put the caret there, as "Add paragraph after" does, an ordinary edit of the writer's. Where its caption is drawn below the block, as a template may place it, ArrowDown goes to the caption first and leaves from the caption's last line. Nothing changes with Shift, Alt, Ctrl or Meta, while composing, with a selection that is not a caret, in a document that cannot be edited, or where the edit lock holds the place after the block. `createObjectExits`, which the editing installs before the table keys (priority 849), handles the key and, in the web view, the press; on pages the press below content (DOCE-PAGINATION-7.21) adds the paragraph.

Implementation: `src/engine/object-exits.ts`, `src/engine/object-plugins.ts`, `src/pagination/page-caret.ts`
Verification: `src/engine/object-exits.test.ts`, `e2e/table-exits.spec.ts`

### DOCE-EDITING-2.16 - Text over a selection between blocks

Over any selection the editor lets a writer make that runs from one text block into another, text that arrives typed on keys, inserted in one piece (as phone keyboards, dictation and emoji pickers send it) or composed with an input method shall give the same document, and that document holds the text; where the editor refuses, it changes nothing and says so, and keeps its pages (DOCE-EDITING-4). A block the selection reaches that the pages split across pages, as a list, a quote, a code block or a table, behaves as it does standing on one page: text no canonical plugin takes over such a selection is typed on the canonical state, where every block stands whole, rather than on the pages, which hold the block's parts as blocks of their own (`canonicalPlugins`). Text typed or inserted over a selection of cells empties them and is written once, in one of them, never once per cell. An input method's composition over a text selection starts at a caret: the key it sends first, or `compositionstart` where it sends none, deletes the selection as Delete does (DOCE-EDITING-2.10), as while suggesting (DOCE-SUGGESTIONS-3.9), and the composition goes where the selection started; a composition over a selection of cells is left to the browser outside suggesting.

Implementation: `src/pagination/canonical-plugins.ts`, `src/components/document-editor/typed-text.ts`, `src/engine/composition-start.ts`, `src/components/document-editor/use-editor-engine.ts`, `src/components/document-editor/editor-body.tsx`
Verification: `src/pagination/text-across-blocks.test.ts`, `src/engine/delete-in-place-captioned.test.ts`, `e2e/composition-between-blocks.spec.ts`, `e2e/text-across-blocks.spec.ts`

## DOCE-EDITING-3 - Installing editing

### DOCE-EDITING-3.1 - The editing extension

`createDocumentEditingExtension(options)` shall contribute the history (priority 100), the edit lock when given the template or a lock (470, DOCE-EDITING-4.2), the element ids (480), footnotes (490, DOCE-FOOTNOTES-1.3), the footnote numbers its view draws (491, DOCE-FOOTNOTES-2.2), the comment being started (495, DOCE-COMMENTS-1.6), typeset math (500, DOCE-OBJECTS-1.7), code line numbers and signatures (505, DOCE-OBJECTS-3), the clipboard (510, DOCE-EDITING-5.1), deleting across homes in place (511, DOCE-EDITING-2.10), script blocks (512, DOCE-OBJECTS-4.3), embeds (513, DOCE-EMBEDS-2.1), custom styles when given the template (515, DOCE-TEMPLATES-7.1), numbered paragraphs when given the template (516, DOCE-NUMBERING-6.1), the typing shortcuts unless `typingRules` is false (835, DOCE-EDITING-6), typed variable tokens (840, DOCE-TEMPLATES-8.3), keeping tables within the page when given the template (845, DOCE-TABLES-3.7), leaving a table or code block that ends the body (849, DOCE-EDITING-2.15), table editing (850), the gap cursor (860), the paging keys (880, DOCE-EDITING-2.13) and the keymaps (900) to a kit, leaving the history out with `history: false` for an editor that keeps its own, such as a collaborative one. `createDocumentEditing(schema, options)` gives the same plugins, in the same order, without a kit.

The editing extension installs the dispatch receipt plugin after the comment anchors so standalone views can acknowledge queued selection actions when they update.

Implementation: `src/engine/document-editing.ts`, `src/engine/tables.ts`, `src/engine/variable-tokens.ts`, `src/engine/typing-rules.ts`, `src/engine/dispatch-receipt.ts`
Verification: `src/engine/document-editing.test.ts`

### DOCE-EDITING-3.2 - Transaction kinds

`src/engine/transaction-kind.ts` shall name what kind of change a transaction is, so every plugin decides the same way whether to act on it:

- A remote change (`markRemote`, `isRemoteTransaction`, DOCE-COLLAB-2.1) came from elsewhere.
- A derived change (`markDerived`, `isDerivedTransaction`) is one a plugin made from other changes: marked, or appended by a plugin's `appendTransaction`. It stays out of the undo history.
- A system change (`markSystemChange`, `isSystemChange`) is one the library or the host made for the writer, such as a template update or a script's output. It keeps its history setting.
- A local edit (`isLocalEdit(tr, isRemote)`) changes the document and is none of the three; `isRemote` defaults to `isRemoteTransaction`, so an editor that recognises remote changes another way passes its own test.
- An inline text change (`isInlineTextOnly`) has steps that each only type or delete text inside one textblock: no block boundary, inline node, mark or attribute changes. A transaction without steps is not one.

Implementation: `src/engine/transaction-kind.ts`
Verification: `src/engine/transaction-kind.test.ts`

### DOCE-EDITING-3.3 - No derived writes on remote changes

A plugin that writes to the document in response to other changes (element ids, keeping tables within the page, page regions of sections) shall write only in response to a change that is not remote (DOCE-COLLAB-2.1), so a change applied from elsewhere, which already carries the sender's derived writes, takes no further writes on the receiving side. Each such plugin takes an `isRemote` option, `isRemoteTransaction` by default, and the editing extension passes its own on.

Implementation: `src/engine/table-width.ts`, `src/engine/document-sections.ts`, `src/engine/element-ids.ts`, `src/engine/footnotes.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/two-state-collab.test.ts`, `src/engine/footnotes.test.ts`

### DOCE-EDITING-3.4 - Typing without walking the document

A plugin whose state follows the whole document shall not walk it for a change that only types or deletes text (`isInlineTextOnly`, DOCE-EDITING-3.2): it maps what it holds through the change instead. Custom styles (DOCE-TEMPLATES-7.1) do so for every such change; sections (DOCE-SECTIONS-1.1) do so, and append no page regions, when the text is in the pages' content and its block holds text before and after the change, so a section placeholder still appears and goes as its block empties and fills. Template blocks (`createDynamicTemplates`) render nothing for such a change, since typed text cannot change what a template block shows.

Implementation: `src/engine/custom-styles.ts`, `src/engine/document-sections.ts`, `src/engine/dynamic-templates.ts`
Verification: `src/engine/hot-path.test.ts`

## DOCE-EDITING-4 - Locked positions

### DOCE-EDITING-4.1 - The edit lock

`createEditLock({ isLocked })` shall refuse a writer's change, one the undo history records that is neither remote, derived nor a system change (DOCE-EDITING-3.2), when any of its steps changes a position `isLocked(doc, pos)` reports locked: any position of a range it replaces or marks, the inside of every block and inline node that range covers, the edges a structure change replaces around the content it keeps, the inside of a node it sets attributes or marks on, or the point it inserts at. The range includes positions inside an uninterrupted text run and those of inline objects between open text. A structure change that moves the content it keeps into or out of a block, as a list or a quote put around it, a lift out of one and a list item's indent do, is refused when that content holds a locked position, since the edges of such a change lie between blocks. A change to the type or attributes of a block is judged by that block's own positions. A comment's highlight may be added to and removed from locked content. Changes kept out of the history, such as layouts, ids, proofing results and remote changes, and system changes pass. `isPositionLocked(state, pos)` reports the lock at a position, and false without one.

Changing a container's markup, such as turning a bulleted list into a numbered list, checks the opening position just inside the container, as setting its attributes does.

An undo or a redo of the history is a writer's change, so one that would change a position locked since is refused, and the history, which a refused change leaves as it was, offers the same one again: undo stops at that change until the lock opens. `undoCommand` and `redoCommand`, run on the history under a lock, shall then dispatch no such change but a transaction that reports it to the lock (a meta of the lock's own, `undo` or `redo`), still handling their key, and asked without a dispatch they shall answer false from then on, so a control that asks shows undo as unavailable, until a change the history records gives it another to offer. The lock's state holds what it refused (`refused`).

A range is checked in time that grows with its length, not with its length times the document's: a lock that knows its shape answers a run of positions at once (`withRangeForm`), as asking each position would, as the locked sections (`createTemplateSectionLock`) do by the sections the run reaches and `combineLocks` does by its locks; any other lock is asked position by position. An undo or redo the lock let through is not checked again when it is dispatched. Checking bold over a whole document of 600 blocks, and its undo, against the locked sections takes at most 2.2 times as long as over 360 blocks.

The editor keeps a refusal and says it: a writer's change the lock refuses, as typing, Backspace, Delete, Enter, cut, paste or formatting over a selection that reaches a locked position, or typing inside a locked block, is not made, and the editor dispatches in its place a change that only records why (`writerChange`, the reason `locked` of `getSuggestionRefusal`), whether or not the writer suggests. The editor's banner then says "Part of the selection is locked, so nothing changed" (`editLocked`, DOCE-EDITOR-7.8), once for each refusal, and the base library's banner announces it. What the lock refuses does not change: a change is refused whole, never made on its unlocked part.

Implementation: `src/engine/edit-lock.ts`, `src/engine/undo-commands.ts`, `src/engine/template-sync.ts`, `src/engine/writer-change.ts`
Verification: `src/engine/edit-lock.test.ts`, `src/engine/undo-commands.test.ts`, `src/engine/edit-lock-ranges.test.ts`, `src/engine/edit-lock-perf.test.ts`, `src/components/document-editor/edit-locked-banner.test.tsx`, `e2e/document-editor.spec.ts`

### DOCE-EDITING-4.2 - Locked sections by default

The editing (`createDocumentEditing`, `createDocumentEditingExtension`) shall install the edit lock whenever it is given the template, locking the sections the template, or the section itself, does not let the writer edit (`createTemplateSectionLock`, DOCE-SECTIONS-4.3), together with the host's own lock given as `isLocked` (`combineLocks`). Without the template or a lock it installs none. A host that locks positions passes its lock here rather than adding a second edit lock.

Implementation: `src/engine/document-editing.ts`
Verification: `src/engine/document-editing.test.ts`

## DOCE-EDITING-5 - Clipboard

### DOCE-EDITING-5.1 - One paste pipeline

`createClipboard(schema, { filters, template })` shall run every paste and every drop through one pipeline. A paste, or a drop of content from elsewhere or of content dragged within the document with the platform's copy modifier held, becomes a copy (DOCE-EDITING-5.2); content dragged within the document without it is moved, and keeps what it is. Then filters run in order on every pasted and dropped slice, each given the state with the selection where the slice lands, and each returns the slice to paste: the library's own first, which fit footnote markers and entries (`flattenFootnotePaste`, DOCE-FOOTNOTES-1.6) and references (`repairPastedReferences`, DOCE-REFERENCES-1.6) to where they land and bring in a copy of part of an embed as its content (`unwrapPastedEmbeds`, DOCE-EMBEDS-2.2), then the given `filters`, and last the check that the slice fits (DOCE-EDITING-5.7). Word processor HTML is cleaned first (DOCE-FORMAT-6.2). The editing extension installs the clipboard with the template and its `pasteFilters` option. An empty paste or one with no content left after filtering shall leave the document and selection untouched; a paste of files alone, with no text or markup, is left to the paste handlers after the clipboard's, such as a host's image upload.

Implementation: `src/engine/clipboard.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/clipboard.test.ts`, `src/engine/embeds.test.ts`

### DOCE-EDITING-5.2 - Pasted copies

A pasted copy shall leave out the nodes whose type's spec says `pastable: false`, which a signature's does, so a paste never shows an approval nobody gave there. It shall leave out text and inline nodes a suggestion deletes, take the comment and suggested-insertion marks and the record of a suggested formatting change off the rest, keeping the formatting itself, so a copy never shares a comment's anchor or a suggestion's id with its original (a comment's anchor cut out of this editor comes back with a paste while no other anchor of its thread is left, DOCE-COMMENTS-2.45), and make its elements new (DOCE-EDITING-1.5). It shall leave out a kept node (DOCE-FORMAT-1.5) unless this editor copied, cut or dragged out one with the same stored node, so a placeholder from elsewhere, whose stored node would be written back as it came, never brings in content or another writer's suggestions under the paster's name. A suggestion made while pasting marks the copy as the paster's own insertion. A whole block suggested for deletion, including the original block of a tracked split, is left out with its contents. Surviving split halves paste as ordinary blocks.

Implementation: `src/engine/clipboard-copies.ts`, `src/model/schema/inline-atom-nodes.ts`
Verification: `src/engine/clipboard.test.ts`

### DOCE-EDITING-5.3 - Plain text

Pasted plain text shall become one paragraph for each of its lines, an empty line an empty paragraph, with the formatting marks at the paste position and none that ties text to a comment or a suggestion there (comment highlights, suggested insertions and deletions, format changes), so text pasted inside text a suggestion deletes is pasted (DOCE-SUGGESTIONS-1.8). Formatting switched on or off at the caret applies to every pasted line, as for typed text, unless the writer requests an unformatted paste (DOCE-EDITING-5.6). A drop elsewhere takes the formatting where it lands. In code, the text stays one run.

Implementation: `src/engine/clipboard-text.ts`
Verification: `src/engine/clipboard.test.ts`

### DOCE-EDITING-5.4 - Copied text

The plain text a copy writes shall be the text alone for a selection within one block, such as a word, and otherwise one line for each block the selection touches, with the numbers the reader sees and the document's text does not hold: a heading copied from its start is led by its number as the template numbers it, the first block of a list item by its number (`3.`) or bullet (`•`), indented by a tab for each list around its list, and a list of contents is copied as its rows, each `number text`, then a tab standing for the leader and the page where the list shows pages. Content dragged out as a node writes the default text. A rectangular table selection copies its cells as a spreadsheet reads them, including a rectangle that spans displayed pages: a line for each row, a tab between its cells, a cell's blocks joined by spaces and the tabs and line breaks in its text read as spaces, and a merged cell's text in its first place with the others it covers left empty, so every line has as many cells as the rectangle is wide. A native cut writes the same cells and clears their content. Plain text preserves authored line breaks within a paragraph, with a space for each break in a selected cell. An ordered list that starts at zero keeps its numbering.

A mention keeps its displayed text in plain text, such as `@Ada`, using the person’s id when there is no label. A node with its own `leafText` keeps that text.

A partial text selection with both ends in different section bodies copies their selected blocks in order in both layouts (DOCE-PAGINATION-7.11). The clipboard omits page headers, footnote entries and footers between its ends. Rich text preserves the selected parts of lists, quotes and inline marks at either end. Within one section or across sections, each numbered list clipped at the start of the selection begins at the number its first included item had in the document, including nested lists. Later lists keep their own starting numbers. Cutting that selection or pasting over it preserves the unselected prefix and suffix in their original sections (DOCE-EDITING-2.6).

Select All in the body of a sectioned document (DOCE-EDITING-2.6) shall copy each section’s body blocks in order. Rich text keeps lists, marks and inline objects. Both formats omit the intervening page headers, footnote entries and footers. Cut writes the same clipboard content and clears the selected bodies while preserving the sections and their headers and footers.

Both plain text and HTML copy the selected reading (DOCE-EDITOR-6.5). Final and Simple resolve changes as accepted, Original resolves them as rejected, and All markup preserves the stored revisions in the copied slice. Map the selection endpoints into that reading before taking either format, including an endpoint within a suggested word. The document and its pending suggestions remain unchanged by copying. Cutting and pasting surviving anchors still follow DOCE-COMMENTS-2.45.

Implementation: `src/engine/clipboard-text.ts`, `src/engine/contents.ts`, `src/engine/body-selection.ts`, `src/model/pagination/page-slice.ts`, `src/pagination/canonical-clipboard.ts`, `src/engine/clipboard.ts`, `src/engine/editor-reading.ts`, `src/engine/suggestion-reading.ts`
Verification: `src/engine/clipboard.test.ts`, `src/pagination/body-clipboard.test.ts`, `e2e/table-selection.spec.ts`, `src/engine/editor-reading.test.ts`

### DOCE-EDITING-5.5 - Images in pasted content

With the host's `assets`, pasted HTML with images whose bytes come with the paste shall be pasted once those images are uploaded, at the selection then and while the document can still be edited, each image as its own figure in its place in the content, at the size a new figure of it takes (DOCE-EDITOR-4.6): an image written as a data URI is decoded, and a local file a word processor's HTML names is taken from the next PNG or JPEG picture of the paste's RTF, leaving out the metafile copies it writes beside them. The host's `feedback` says the images are uploading. The paste is all or nothing: if an image's bytes are not in the paste or give no size, it fails to upload, or it is larger than `assets.maxUploadBytes`, nothing is pasted and the feedback says why, every image's size read before any is uploaded; and if the document changed while the images uploaded, nothing is pasted and the feedback asks the writer to paste again (`pasteAgain`). An image of pasted HTML at a web address (`http:` or `https:`) that states no positive width and height shall be loaded first and pasted at its natural size, in whole pixels, since an image without a size has no place in a document (DOCE-SCHEMA-3.14), while the uploads run and under the same rules for where the paste lands; the feedback says the images load (`pastedImagesLoading`) when nothing uploads. Each address is loaded as the document would hold it, its character references decoded, and all of a paste's are loaded at once, each waited for at most `PASTED_ADDRESS_WAIT_MS` (10 seconds); an image that gives no size in that time is left out of the paste, the rest pasted, and one feedback message for the paste names the addresses left out, the first few and then how many more (`pastedImagesLeftOut`). This sizing needs no `assets`: an editor without them sizes and pastes the images at addresses the same way and leaves the rest of the paste, its images whose bytes come with it and image files, to the editor, since nothing would store them. An image of math carrying its LaTeX (DOCE-OBJECTS-1.12) is neither loaded nor uploaded: pasted beside images at addresses to size, it is pasted as math with them. Pasted HTML whose images at an address state their size is left to the editor, and so is pasted HTML with text beside which the paste carries image files, which are a picture of that content: the files are left out, and the HTML's own images are uploaded when their bytes come with it.

Implementation: `src/components/document-editor/figure-paste.ts`, `src/components/document-editor/pasted-images.ts`, `src/components/document-editor/pasted-addresses.ts`
Verification: `src/components/document-editor/figure-paste.test.ts`

### DOCE-EDITING-5.6 - Unformatted paste

The `paste-plain` key of the shortcut table (by default Mod-Shift-V) shall arm the document holding focus for the one paste it starts, which then reads only the clipboard's plain text and pastes it as plain text is (DOCE-EDITING-5.3), without the formatting marks at the paste position, without the pasted images (DOCE-EDITING-5.5) and without the editor's own copied content; code keeps it as one run and other places keep their own rules. A paste into another editor keeps its ordinary formatting even when it runs inside the first editor's paste handler. Another key, a key release, a pointer press, focus leaving the document or a second passing before the paste cancels it, so a later ordinary paste keeps its formatting. In a read document the paste changes nothing.

Implementation: `src/components/document-editor/plain-paste.ts`, `src/components/document-editor/editor-body.tsx`, `src/engine/clipboard-text.ts`
Verification: `src/components/document-editor/plain-paste.test.ts`, `src/engine/clipboard.test.ts`, `e2e/document-editor.spec.ts`

### DOCE-EDITING-5.7 - Pastes that fit

Every pasted and dropped slice shall fit the schema before it reaches the document: each of its nodes holds content its type allows at the depths the slice is open. A node that cannot hold what it was given, such as a code block's holder parsed into another holder when code lines copied across a line end land in an empty paragraph, gives its content to its parent instead; a closed node is filled as its type needs, a list item that starts with a list with an empty paragraph first. The clipboard's parser closes what it parses to the open depths the copy wrote, so ProseMirror has nothing left to close, and the pipeline checks the slice again after the filters (DOCE-EDITING-5.1). Those open depths (`data-pm-slice`) are read only from this editor's own copies, whose first element its clipboard serializer stamps (`data-doc-copy`); any other HTML, such as a fragment another ProseMirror editor cut open at depths of its own schema, loses them and is read as whole content. A final `<br>` in this editor’s own copied HTML shall paste as a hard break, even when it ends a partial paragraph. A paste over the whole document has nothing after it for a node the copy cut open at its end to join, so such a node whose type needs more after what it holds, as a figure cut open in its caption, is closed and filled as its type needs (`closeUnfinishedEnd`). A paste of paragraphs, lists or quotes into a caption, which nothing but the caption may stand beside, lands as one run of text, its blocks joined by spaces and hard breaks converted to spaces, rather than splitting the caption and leaving part of it and of the paste out (`flattenLoneBlockPaste`). So no paste throws or loses text, and pasted code lines, table rows or columns land where the caret is. Nor does a paste leave a node only a host or the template makes (an embed, a script block, a template block or variable) around content ProseMirror had to wrap: whatever a paste leaves writes and reads back with no problem (DOCE-EMBEDS-1.1).

Implementation: `src/engine/clipboard-fit.ts`, `src/engine/clipboard.ts`, `src/engine/lone-block-paste.ts`, `src/pagination/canonical-clipboard.ts`
Verification: `src/engine/clipboard.test.ts`, `src/engine/clipboard-fit.test.ts`, `src/engine/lone-block-paste.test.ts`, `src/engine/paste-round-trip.test.ts`, `src/pagination/canonical-clipboard.test.ts`, `e2e/paste-fit.spec.ts`

## DOCE-EDITING-6 - Typing shortcuts

### DOCE-EDITING-6.1 - Blocks

The marker must begin the paragraph and the text it replaces must stay in that paragraph. A marker typed as inline code stays literal, including a code fence followed by Enter. A code fence before existing text converts hard breaks to newlines. The fence stays literal if conversion would remove an inline object such as a footnote marker.

Typed at the start of a paragraph, `#` to `######` and a space shall make it a heading of that level, ` ``` ` and a space a code block, with its empty caption before it, as ` ``` ` alone followed by Enter does, `>` and a space a quote, `-`, `+` or `*` and a space a bulleted list, `[ ]` or `[x]` and a space a checklist item, clear or ticked (the plain list item it starts, or else a new bulleted list), and a number, a full stop and a space a numbered list starting at that number, joining a numbered list just before it whose count it carries on. `---` or `___` alone in a paragraph shall make a horizontal rule with an empty paragraph after it, the caret in that paragraph. A heading, a code block or any text block other than a paragraph shall keep what is typed, and so shall a place the new block may not stand, such as a page header. A paragraph converted to a heading by typing keeps its element identity and writer as in DOCE-EDITING-2.1. Backspace right after a shortcut takes it back to what was typed, ` ``` ` and Enter included.

Implementation: `src/engine/typing-rules.ts`
Verification: `src/engine/typing-rules.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-6.2 - Marks

Text typed between `**` or `__` shall become strong, between `*` or `_` emphasised, between `~~` struck through and between backticks code, once the closing delimiter is typed, the delimiters removed. Delimiters with a space just inside them, and `_` inside a word, as in `snake_case`, shall stay as typed. The enclosed text keeps its other compatible marks and inline nodes, including links and embeds.

Implementation: `src/engine/typing-rules.ts`
Verification: `src/engine/typing-rules.test.ts`

### DOCE-EDITING-6.3 - Typography

Straight quotes and apostrophes shall become curly ones, `--` an em dash, `...` an ellipsis, `->`, `<-`, `<->` and `=>` arrows, `(c)`, `(r)` and `(tm)` their symbols, and `+-`, `!=`, `<=` and `>=` the plus-minus, not-equal, less-or-equal and greater-or-equal signs (`TYPOGRAPHY_RULES`). No shortcut shall run in code: a code block or text marked as code.

Implementation: `src/engine/typing-rules.ts`
Verification: `src/engine/typing-rules.test.ts`

### DOCE-EDITING-6.4 - Taking a shortcut back

Backspace right after a shortcut, before any other change or move, shall take it back to the text as typed, with the changes other plugins made with it, such as a new block's element id (`undoTypingRule`, from the typing rules' state). The caret returns immediately after the restored text, even when the shortcut replaced an entire paragraph. This includes a shortcut applied as an input method finishes composing text already in the document.

Implementation: `src/engine/typing-rules.ts`
Verification: `src/engine/typing-rules.test.ts`

### DOCE-EDITING-6.5 - Choosing the shortcuts

`createTypingRules(schema, { blocks, marks, typography, links })` shall give the shortcuts' plugins, each group on unless false. The editing extension's `typingRules` option shall take the same groups, or false for none.

Implementation: `src/engine/typing-rules.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/typing-rules.test.ts`

### DOCE-EDITING-6.6 - Shortcuts while suggesting

While suggesting, a shortcut a suggestion cannot record, such as wrapping a paragraph in a list, shall suggest the text as it was typed instead, so no keystroke is lost (`createTypedAsWritten`).

Implementation: `src/engine/typing-rules.ts`, `src/components/document-editor/use-editor-engine.ts`, `src/engine/typed-as-written.ts`
Verification: `src/engine/typing-rules.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-6.7 - Addresses as links

A web address typed (`http://`, `https://` or `www.`, at the start of a block or after a space or an opening bracket or quote) and followed by a space shall become a link to itself (`www.` addresses to `https://`), without the punctuation that ends a sentence after it or a closing bracket it does not open, and Backspace right after takes it back as any shortcut (DOCE-EDITING-6.4); one the writer ends with Enter becomes a link too, which undo takes back with the new block. Text that is not a whole address (a web one names a host with a dot) and code stay as typed. A web, mail or telephone address pasted over selected text in one block, as the clipboard's whole text, shall link that text instead of replacing it. This is the `links` group of the typing shortcuts (`address-links.ts`).

While link recognition is enabled, typing shortcuts shall preserve literal punctuation in a web address, including repeated dashes and paired underscores. Space and Enter exclude unmatched closing parentheses, square brackets and braces, retaining balanced pairs in the destination. Ordinary prose shortcuts remain available outside the address.

Implementation: `src/engine/address-links.ts`, `src/engine/typing-rules.ts`
Verification: `src/engine/address-links.test.ts`, `e2e/links.spec.ts`

## DOCE-EDITING-7 - Checklists

### DOCE-EDITING-7.1 - Making a checklist

`toggleChecklist(bullets)`, bound to `checklist` (`Mod-Shift-9`) and the toolbar's checklist item, shall make the innermost list around the selection a bulleted checklist, its plain items clear and its ticked items kept, and a checklist a plain bulleted list again; outside a list it shall put the selected blocks in a new checklist, joined with a list of the same kind beside it. The bulleted list item shall not show as pressed in a checklist. When all page bodies are selected, the checklist button converts their lists and wraps their other blocks. If all selected blocks are checklists, a second press clears their checkboxes. A pressed bulleted or numbered list button lifts the selected items in each body. Items already present in an adjacent list keep their checkbox state when it joins a new checklist. A numbered list converted to a checklist keeps its element identity and writer.

Implementation: `src/engine/checklists.ts`, `src/engine/shortcut-commands.ts`, `src/components/document-editor/format-items.ts`
Verification: `src/engine/checklists.test.ts`, `src/engine/body-formatting.test.ts`, `src/components/document-editor/format-items.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-7.2 - Ticking an item

A click on a checklist item's box shall tick or clear it in an editable document, and do nothing in a read-only one; `toggleItemChecked`, bound to `check-item` (`Mod-Enter`), shall tick or clear the checklist item holding the selection, and leave the key to others outside a checklist.

Implementation: `src/engine/checklists.ts`
Verification: `src/engine/checklists.test.ts`, `e2e/editing.spec.ts`

### DOCE-EDITING-7.3 - New items

Enter in a checklist item shall add a clear checklist item. At the very start of an item the new item goes before it, leaving the original text, tick and identity together. Enter in an empty one lifts it as in any list (DOCE-EDITING-2.2). Copied as plain text, a checklist item shall lead with `☐` or `☒` in place of its bullet (DOCE-EDITING-5.4).

Implementation: `src/engine/checklists.ts`, `src/engine/document-editing.ts`, `src/engine/clipboard-text.ts`
Verification: `src/engine/checklists.test.ts`

## DOCE-EDITING-8 - Reading the editor

### DOCE-EDITING-8.1 - Active marks and nodes

`isActive(state, name, attrs?)` shall tell whether the mark or node type of a schema name holds at the selection, with each of `attrs` when given: a mark the caret types with, its stored marks first, or that every text a range covers carries; a node selected, or around both ends of the selection. A name the schema lacks shall be false. A host's types are read as the library's are, as `docs/recipes/extensions.md` shows.

For a selection spanning sections, a mark is active when all selected body text carries it.

Implementation: `src/engine/active.ts`
Verification: `src/engine/active.test.ts`, `test/extension-guide.test.ts`

## DOCE-EDITING-9 - Typed triggers

### DOCE-EDITING-9.1 - A trigger and its query

All 40 characters are available anywhere in a paragraph. A query may end with a single space when spaces are enabled. A second trigger character, an inline object or a hard break ends the current query. Triggers inside inline code stay literal. Replacing a stale query in a shortened document does nothing.

`findTriggerAt(state, trigger)` shall read a trigger character typed before the caret, at the start of a text block or after whitespace, with the query typed after it up to the caret (`TriggerMatch`: its range from the character to the caret, and the query): the query holds no whitespace, or single spaces between words while the trigger allows them (`allowSpaces`), and is at most 40 characters. It reads nothing over a range, in code, or for a character inside a word. `replaceTrigger(match, node?)` shall take the trigger's text out of the document, putting a node in its place when given one, and do nothing once that text has changed.

Implementation: `src/engine/text-triggers.ts`
Verification: `src/engine/text-triggers.test.ts`

## DOCE-EDITING-10 - Writing helpers

### DOCE-EDITING-10.1 - Counting words and characters

`countDocument(doc)` shall count the words and the characters of a document's body and footnotes, leaving out page headers and footers, an inline object counting one character; each block is counted once for as long as it is unchanged.

The model, status bar and limit shall share the same word and character totals for an immutable document. When a single block changes, the totals shall subtract the removed content and add its replacement without looking up every unchanged sibling. A projected continuation shall exclude its copies of a table's header rows.

The limit, status bar, selection and model shall count words by the same rule (DOCE-LAYOUT-3.1). A hard break or inline object separates adjacent words and costs one character. The limit shall count `one`, a hard break and `two` as two words and seven characters.

Implementation: `src/engine/writing-helpers.ts`, `src/model/document-words.ts`, `src/engine/document-statistics.ts`
Verification: `src/engine/writing-helpers.test.ts`, `src/model/document-words.test.ts`

### DOCE-EDITING-10.2 - A content limit

`limit` (`createContentLimit`) shall refuse a local change that increases a configured count past its limit. The word count is checked even when the edit leaves the text the same length or shortens it. Changes from elsewhere are accepted. `getContentLimit(state)` gives the configured limits.

A local edit that reduces an already excessive count shall remain possible if it respects the other limit. Pasting a third word after a hard break between two words shall fail under a two-word limit.

Implementation: `src/engine/writing-helpers.ts`, `src/engine/document-editing.ts`, `src/model/document-words.ts`
Verification: `src/engine/writing-helpers.test.ts`

### DOCE-EDITING-10.3 - A trailing paragraph

`trailingParagraph` (`createTrailingParagraph`) shall add an empty paragraph at the end of each section's content that ends with a block that is no paragraph, after each of the writer's own edits; it is off by default. It adds none after a remote, derived or system change, nor where the edit lock holds the section's end, and the paragraph is a derived change: no suggestion and no undo step of its own.

Implementation: `src/engine/writing-helpers.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/writing-helpers.test.ts`

### DOCE-EDITING-10.4 - A paragraph in an emptied section

After each of the writer's own edits that leaves a section the writer may edit with no block in its content, such as a delete across sections, the editing (`createSectionFill`) shall put one empty paragraph in it, so the section holds what reading its stored form back gives (DOCE-FORMAT-1.1) and has a place to type. It adds none after a remote, derived or system change, whose writer's own editor adds it, in a section the template or the edit lock holds, and the paragraph is part of the edit's undo step.

Implementation: `src/engine/writing-helpers.ts`, `src/engine/document-editing.ts`
Verification: `src/engine/writing-helpers.test.ts`
