# References

References citing a heading, figure, table, code block or equation of the document, or another document a host finds, and abbreviations citing a glossary's entries.

## DOCE-REFERENCES-1 - References

### DOCE-REFERENCES-1.1 - Targets

`listReferenceTargets(doc, template)` shall list the headings, figures, tables, code blocks and equations with an element id, in reading order by kind, each with its kind, its number as the stylesheet prints it, its title (a heading's text, an object's caption, linked code's source as its caption names it, none for an equation, which its number names) and its label, the number then the title.

Implementation: `src/engine/references.ts`
Verification: `src/engine/references.test.ts`

### DOCE-REFERENCES-1.2 - Inserting a reference

`insertReference(source)` shall insert a reference in place of the selection, or change the reference holding the selection: to a target of the document, as the template formats its kind (`formatInternalReference`, from `references.formats`, the label by default), or to a citation a host found, keeping what it records of the document cited and the attributes a host's own reference type records beside it (`attrs`: a sub-target, a catalogue revision and its label, a publisher, authors, pages). A new reference is refused where a reference may not go (`canInsertReference`): outside body text (DOCE-REFERENCES-1.6), or in text that takes no marks; a reference already in the text is changed wherever it is. An internal reference records its target's number, title and label (`referenceBaseline`, DOCE-REFERENCES-1.8).

Implementation: `src/engine/references.ts`
Verification: `src/engine/references.test.ts`, `e2e/references.spec.ts`

### DOCE-REFERENCES-1.3 - Following the target

After each change, `createReferences({ template })` shall bring every internal reference up to date, out of the undo history (`updateReferences`): its text as its target reads now, or, when the target is gone, marked broken with its text kept, telling the host the targets whose references became broken (`onBroken`). A suggestion changes no reference: a writer's suggested change brings none up to date, and every writer reads the targets from the document as it reads with each pending suggestion rejected, its insertions left out, its deletions kept and its blocks not counted, so a reference follows a suggested change of its target, a new number or title, once that suggestion is accepted, and one whose target only a pending suggestion holds keeps its text until then. While `enabled` says no, the plugin brings no reference up to date: a host passes whether its writer edits directly, so a writer who may only suggest never rewrites a reference, one that went out of date elsewhere included, which the room would refuse (DOCE-COLLAB-7.2). A click on an internal reference in a read document, or a Ctrl or Cmd click in an edited one (DOCE-EDITOR-3.10), takes the reader to its target, scrolling the target's element, a figure's, table's or code block's caption included, smoothly to the start of the view (`revealElement`; a stylesheet's `scroll-margin-top` keeps it just below the view's top); a Shift or Alt click, which extends or adjusts the selection, does not.

Implementation: `src/engine/references.ts`, `src/engine/reveal.ts`
Verification: `src/engine/references.test.ts`, `src/collab/editor-upkeep-room.test.ts`, `e2e/references.spec.ts`

### DOCE-REFERENCES-1.4 - Removing a reference

`removeReference` shall remove the reference holding the selection, keeping its text; while suggesting, the removal is a suggestion (DOCE-SUGGESTIONS-1.17). `findReferenceAt(state)` gives that reference and `listReferences(doc)` every reference.

Implementation: `src/engine/references.ts`, `src/engine/suggested-references.ts`
Verification: `src/engine/references.test.ts`, `src/collab/reference-changes-room.test.ts`

### DOCE-REFERENCES-1.5 - Citations as they are now

`createReferenceStatus({ source, delay })` shall resolve the document's external citations through the host's reference source a moment after each change (500 milliseconds by default), each citation once, a new request aborting the one in flight, and mark a reference whose document or target cannot be found `unavailable`, one whose document the reader can read but no longer holds its target `broken`, and one whose document's revision, as named or as a snapshot of it (`revisionId`), number or title, or its target's, changed since it was cited `update` (`data-reference-status`, `findReferenceStatusAt`), each with a hint the pointer and assistive technology read (`title`, `REFERENCE_STATUS_HINTS`, `hints`), and tell the host each broken citation once (`onBroken`). The marks are derived: they change no text, mark, history or saved state. `updateReference(template)` takes the update of the reference at the selection, and of that run of text only, recording the citation as it is now and reading as the template formats it (`getReferenceUpdateText`, DOCE-REFERENCES-1.10), rewriting only the text that changes. The context menu offers it through a dialog that shows what the reference reads now and what it will read, and changes nothing until it is confirmed. Typing walks no reference: a change that only types or deletes text moves the marks, unless it inserts text carrying an external reference, as a paste may, which marks it as the host resolved it. Target identifiers may contain hash and percent characters. The broken-reference callback reports the original document and target identifiers. A pending lookup applies only to citations still present and awaiting its answer, preserving newer answers supplied by the host.

Implementation: `src/engine/reference-status.ts`, `src/engine/host-status.ts`, `src/components/document-editor/element-entries.ts`
Verification: `src/engine/references.test.ts`

### DOCE-REFERENCES-1.6 - Where references go

A reference shall go in body text only (`isReferencePlace`): a paragraph, also in a list, a body cell, a quote or a layout column, or a footnote. A heading, a header cell, code, a script's output and a page header or footer take none. `updateReferences` shall leave a reference outside body text as it reads, so a heading that cites itself never grows. `repairPastedReferences(slice, state)`, a paste filter for the clipboard, shall take the references off pasted text that lands where none may go, keeping the text; pasted internal references then read as the template formats them, or broken without their target. After the writer's own changes that move text into another block (changing a block's type, wrapping or splitting it), `createReferences` shall take the references off text that now lies where none may go, keeping the text (`repairMovedReferences`); a reference that already lay there is left. The toolbar's reference menu, Mod-K and the dialog ask the same question (`canInsertReference`): a new reference goes only where one may go, and a reference already in the text may be changed wherever it is; Mod-K does nothing elsewhere.

Implementation: `src/engine/reference-places.ts`, `src/engine/references.ts`
Verification: `src/engine/reference-places.test.ts`, `src/engine/references.test.ts`

### DOCE-REFERENCES-1.7 - Typing walks no reference

`createReferences` shall walk the document's references only after a change that may change what one reads (`isReferenceChange`): a change that only replaces inline text of a paragraph or a footnote, adding and removing no reference, walks none. Nor does a remote change (`isRemote`, `isRemoteTransaction` by default), which already carries the sender's updates.

Implementation: `src/engine/reference-updates.ts`, `src/engine/references.ts`
Verification: `src/engine/reference-places.test.ts`

### DOCE-REFERENCES-1.8 - What an internal reference records

An internal reference shall record its target as it last read, its number, title and label (`referenceBaseline`, read with `getReferenceBaseline`), when inserted and each time it follows its target. `refreshReferences(template)` shall render every reference in body text again as the template formats it now, out of the undo history, such as after the template changed: an internal one from its target, a citation of another document from what it recorded when cited (DOCE-REFERENCES-1.10); it is refused when none changes. A reference in a script block's output is the script's: neither `refreshReferences` nor the plugin's own updates rewrite it, so the text, number and record it was produced with stay until the script runs again. Nor do they rewrite a reference whose text holds a pending suggestion, which rewriting would change, as the room would refuse (DOCE-SUGGESTIONS-1.19): a suggested insertion, deletion or change of formatting over part of it, or a suggested split or new paragraph its text runs to the edge of (`holdsSuggestion`). It is left as it reads and follows its target once that suggestion is decided; `refreshReferences` records how many it left (`getReferencesLeft`, until the next change of the document), and is not refused when it left one.

Implementation: `src/engine/references.ts`, `src/engine/reference-targets.ts`
Verification: `src/engine/reference-places.test.ts`, `src/collab/editor-upkeep-room.test.ts`

### DOCE-REFERENCES-1.9 - Citations out of reach and asked again

A reference whose citation the host resolves as `no-access` (DOCE-HOST-1.9) shall be marked `no-access`, and takes no update. `refreshReferenceStatus` shall ask the host again for every citation, also when nothing was resolved before, as when the host knows its documents changed, discarding replies to lookups made before the refresh, keeping each reference's status until the host answers, and keeping it when the host fails. `updateReference` shall cite the target as the host names it now (`targetId`), so a citation whose target moved follows it.

Implementation: `src/engine/reference-status.ts`
Verification: `src/engine/references.test.ts`

### DOCE-REFERENCES-1.10 - How a citation reads

`formatCitation(citation, template)` shall give the text of a citation of another document as the template formats its type, refined by its target's kind (DOCE-SCHEMA-4.3), and without a format `formatCitationLabel(citation)`: for the built-in type, the document's number, or its id without one, and its title, joined by `-`, then its revision when the citation shows it, then a heading after `§` as the cited document labels it, an equation's number after `Eq.`, or an object's number; for a host's own type, its recorded label. A citation's text is written when it is inserted, when pasted text brings it in, when its update is taken (DOCE-REFERENCES-1.5) and by `refreshReferences`, never when a document opens. Each rewrites only the text that changes (`rewriteReference`): the start and end the old and new text share keep their own marks, and a change of what the reference records alone leaves its text as it is.

Implementation: `src/engine/reference-text.ts`, `src/engine/references.ts`
Verification: `src/engine/reference-text.test.ts`

### DOCE-REFERENCES-1.11 - Targets in another document

A reference source may list the targets a document holds (`targets(documentId)`, DOCE-HOST-1.9): its headings, figures, tables, code blocks and equations as a citation records them. While it does, a citation may name one of them, and the in-memory host's source resolves such a citation while the document holds the target.

Implementation: `src/host/adapters.ts`, `src/host/memory-references.ts`
Verification: `src/host/memory-host.test.ts`, `e2e/references.spec.ts`

### DOCE-REFERENCES-1.12 - The host's own reference types

`referenceKinds` on the document editor shall add the host's own reference types to the reference menu after the editor's, each opening the host's dialog of its name (`dialogs`) with `{ refType }`, and the context menu's edit entry on a reference of such a type shall open that dialog too, instead of the editor's. A host dialog inserts or changes the reference with `insertReference` and the attributes the type records (DOCE-REFERENCES-1.2).

Implementation: `src/components/document-editor/insert-controls.tsx`, `src/components/document-editor/element-entries.ts`
Verification: `e2e/references.spec.ts`

### DOCE-REFERENCES-1.13 - Unbreakable citation identifiers

The document editor shall mark the parts of each citation of another document that identify what it cites, its document's number, its revision label and its target's number, wherever its text reads them, each as one part (`data-reference-identifier`, `createReferenceIdentifiers`), so a stylesheet keeps each whole on one line (`white-space: nowrap`) while the citation's title may wrap. The marks move with the text and are made again only after a change that may move or change an identifier: typing or deleting text in a block that holds no citation, adding none, moves them, so typing in a heading or a list walks no other block. The text layout engine keeps the same parts whole on its lines (DOCE-PAGINATION-9.4).

Implementation: `src/engine/reference-identifiers.ts`, `src/model/citation-identifiers.ts`, `src/components/document-editor/layout-own-plugins.ts`
Verification: `src/engine/reference-identifiers.test.ts`, `e2e/inline-geometry.spec.ts`

## DOCE-REFERENCES-2 - Abbreviations

### DOCE-REFERENCES-2.1 - Inserting and switching

`insertAbbreviation(entry, display)` shall insert an abbreviation of a glossary entry in place of the selection, shown in full or short, carrying the marks of the text it replaces, and leave the caret right after it, so the writer's typing goes on after the abbreviation; `setAbbreviationDisplay(display)` switches the abbreviation selected between its forms, and `unlinkAbbreviation` turns it into plain text as it reads, keeping its marks.

Implementation: `src/engine/abbreviations.ts`
Verification: `src/engine/references.test.ts`, `src/engine/abbreviation-health.test.ts`, `e2e/references.spec.ts`

### DOCE-REFERENCES-2.2 - Refreshing from the glossary

`refreshAbbreviations(entries, asRead)` shall bring the abbreviations of the entries given up to date with them, leaving those that read as none of the readings `asRead` gives their entry, which changed while the glossary was asked; `listDocumentAbbreviations(doc)` gives the entries the document cites, as they last read, and `listAbbreviationReadings(doc)` every reading of them.

Implementation: `src/engine/abbreviations.ts`
Verification: `src/engine/references.test.ts`

### DOCE-REFERENCES-2.3 - Abbreviation issues

`createAbbreviationHealth({ glossary, delay })` shall resolve the entries the document's abbreviations cite through the host's glossary a moment after each change that adds an entry it has not asked for, or whose last resolve failed (500 milliseconds by default), and mark an abbreviation whose entry the glossary no longer has `missing`, one whose entry is archived `archived`, and one that reads the same abbreviation, ignoring case, as another entry the document cites `duplicate` (`data-abbreviation-issue`, `findAbbreviationIssueAt`). `checkAbbreviations(doc, answer)` gives those issues from the glossary's answer, judging only the entries it was asked for, and `listAbbreviationIssues(state)` those the state marks. They count in the proofing status and the next issue visits them with the proofing issues (`listDocumentIssues`, DOCE-PROOFING-2.3, DOCE-PROOFING-3.1), each as an issue of category `abbreviation-<issue>`, even while language checking is absent; an abbreviation's own text is never checked for spelling. In an editable document, the context menu on an abbreviation with an issue shall offer to cite another entry through the abbreviation dialog (`relinkAbbreviation` label) and, for a duplicate, each other entry the document cites that reads the same (`useAbbreviation`, `relinkAbbreviation(entry)`, `listAbbreviationAlternatives`), before its form and turning it into text.

Implementation: `src/engine/abbreviation-health.ts`, `src/engine/abbreviations.ts`, `src/engine/proofing-commands.ts`, `src/components/document-editor/abbreviation-entries.ts`
Verification: `src/engine/abbreviation-health.test.ts`, `src/engine/proofing-options.test.ts`, `src/components/document-editor/abbreviation-entries.test.ts`, `e2e/full-editor-options.spec.ts`

### DOCE-REFERENCES-2.4 - Glossary input on a server

`isGlossaryEntryId(value)` shall tell whether text is a glossary entry id: 1 to 64 letters, digits or hyphens. `normalizeGlossaryInput({ abbreviation, expansion })` shall trim a new or changed entry and throw an `Error` for an abbreviation outside 1 to 32 characters or an expansion outside 1 to 256, so a host's glossary service checks what it stores by the editor's rules. `ABBREVIATION_CACHE_REFRESH_META` is the stable transaction meta name a host marks a change with that only refreshes the abbreviation text it caches.

Implementation: `src/model/glossary.ts`
Verification: `src/model/glossary.test.ts`

### DOCE-REFERENCES-2.5 - Refreshing abbreviations a writer adds

`createAbbreviationRefresh({ glossary, enabled })` shall, after each of the writer's own changes that puts in an abbreviation (inserting, pasting, undoing a deletion), resolve the entries those abbreviations cite through the glossary and bring the abbreviations whose entry reads otherwise now up to date (`refreshAbbreviations`), as one change marked `ABBREVIATION_CACHE_REFRESH_META` that undo does not take back and suggestion tracking leaves; an abbreviation that changed while the glossary was asked is left as it is, and a reply that arrives after the writer stops editing directly changes nothing. Remote, derived and system changes and its own refreshes ask nothing, nor does a writer who cannot edit or who suggests (`enabled`). The document editor installs it while the host gives a `glossary`, for a writer who edits directly.

Implementation: `src/engine/abbreviation-refresh.ts`, `src/components/document-editor/layout-own-plugins.ts`
Verification: `src/engine/abbreviation-refresh.test.ts`, `e2e/references.spec.ts`

## DOCE-REFERENCES-3 - In the editor

### DOCE-REFERENCES-3.1 - The reference dialog

The toolbar's reference menu shall offer a reference in this document and, while the host gives `references`, a reference to another document, then the host's own types (DOCE-REFERENCES-1.12), each opening its own dialog (`data-reference`), titled as its menu entry whether it inserts or edits; Mod-K opens the first. The dialog for this document picks the target's kind (`REFERENCE_TARGET_KINDS`: heading, figure, table, code block, equation), then the target among those of the kind by its label, a new kind clearing a target that no longer fits; Insert stays unavailable without a target. The one for another document picks a citation the host finds, its rows showing the host's description and icon. An answer to an aborted search cannot change the citation behind a visible result. While the host lists targets (DOCE-REFERENCES-1.11), the dialog also offers a target type, the whole document by default, then a target of that type in the document picked, a new document or type clearing the target. The original target is available only with its original citation. Insert stays unavailable while a type has none. The dialog shows the revision when asked (`includeRevision`), the citation recording it either way, and reads as `formatCitation` gives. Each inserts the reference or changes the one at the selection, and editing a reference opens the dialog of its kind filled with what it cites: its target, or its document, target and revision setting. Escape or a click outside closes either dialog without a change, keeping the selection it would have replaced. The context menu on a reference offers editing it, removing it and going to its target.

Implementation: `src/components/document-editor/reference-dialog.tsx`, `src/components/document-editor/external-reference-dialog.tsx`, `src/components/document-editor/element-entries.ts`
Verification: `src/components/document-editor/external-reference-dialog.test.tsx`, `e2e/references.spec.ts`

### DOCE-REFERENCES-3.2 - The abbreviation dialog

While the host gives a `glossary`, the toolbar's abbreviation button, and the context menu's `createAbbreviation` entry on text selected within one block where an abbreviation may go, shall open the abbreviation dialog. It finds the glossary's entries, or writes a new one prefilled from the selected text (`prefillAbbreviation`), and shows the host's notice on what the glossary may hold (`glossaryNotice`, none when empty). The writer picks whether the abbreviation reads in full or short (`abbreviationDisplay`, the selected abbreviation's form or full by default) and sees how it will read (`data-abbreviation-preview`). Its one primary action inserts the entry picked (`useGlossaryEntry`), or, with none picked, adds the entry written and inserts it (`addToGlossary`, unavailable while the abbreviation or expansion is blank). An entry written as the glossary already has it, ignoring case and outer spaces, is not added again: the dialog says so (`glossaryDuplicate`, `data-abbreviation-duplicate`) and its action inserts that entry; and when the glossary refuses a new entry as a `conflict` because another writer added it meanwhile, that entry is inserted. Closing the dialog discards a pending insertion. Replacing its glossary discards the previous glossary’s selection, matches and pending insertion while retaining the typed draft. A failed search, including a lookup that throws, leaves the draft editable. The entry picker shows `glossarySearchFailed` (or the host's message) until a search succeeds; a failed add shows `glossaryFailed`. The context menu on an abbreviation offers to cite another entry through the dialog (`relinkAbbreviation`), its form and turning it into text, each with its glyph.

Implementation: `src/components/document-editor/abbreviation-dialog.tsx`, `src/components/document-editor/abbreviation-entries.ts`, `src/components/document-editor/context-entries.ts`
Verification: `e2e/references.spec.ts`, `src/components/document-editor/abbreviation-entries.test.ts`, `src/components/document-editor/dialog-lifecycle.test.tsx`

### DOCE-REFERENCES-3.3 - Refreshing abbreviations on opening

With `refreshAbbreviationsOnOpen` and a glossary, the document editor shall, once for each document it is given, however many views it makes of it, resolve the entries the document's abbreviations cite and bring those whose abbreviation or expansion the glossary has changed up to date (`refreshAbbreviations`), as one change marked `ABBREVIATION_CACHE_REFRESH_META` that undo does not take back, for a writer who edits directly. The change is made in the view that shows the document: a view that does not show it yet when the glossary answers, as one about to give way to another does, writes nothing, and the next view of the document refreshes it. A document whose abbreviations are current, a reader who cannot edit, one who suggests, and an editor without the option write nothing on opening. If direct editing or the refresh option is turned off, or the glossary is removed or replaced, the editor cancels an unfinished refresh and ignores its answer. An eligible document that has yet to refresh starts when a glossary becomes available.

Implementation: `src/components/document-editor/opening-abbreviations.ts`
Verification: `src/components/document-editor/opening-abbreviations.test.tsx`, `e2e/full-editor-options.spec.ts`

### DOCE-REFERENCES-3.4 - An abbreviation's tooltip from the keyboard

While the host gives a `glossary`, the abbreviation the keyboard is on, the one selected in the focused editor or the one a reader tabs to, shall show its tooltip, the abbreviation and its expansion as hovering shows them (`de-document-editor__abbreviation-tip`, `role="tooltip"`), below its left edge in the editor body (`--de-abbreviation-tip-x`, `--de-abbreviation-tip-y`). Moving off it or leaving the editor hides it.

Implementation: `src/components/document-editor/abbreviation-tip.tsx`
Verification: `e2e/references.spec.ts`
