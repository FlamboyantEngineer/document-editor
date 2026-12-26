# Outline

The document's outline, for a host's navigation panel: its headings and the one the reader is in.

## DOCE-OUTLINE-1 - The outline

### DOCE-OUTLINE-1.1 - Headings

`listOutline(state)` shall list the document's headings in order, only its structural headings (`isStructuralHeading`, DOCE-CONTENTS-1.1): not the document's title, nor a heading in a list, a table, a quote or a page header or footer, and each once though the pages split it, with its element id, level, text and position, and mark the one the selection is under: the last heading at or before the selection's head. A host takes the reader to a heading with the editor's handle (DOCE-EDITOR-6.3).

Every outline lists the same entry, `OutlineEntry` (element id, level, text and number), one function for each input, each adding what its input knows: the editor's state (`listOutline`, `EditorOutlineEntry`: position, current, highlight), a stored document (`listStoredOutline`, `StoredOutlineEntry`: span, DOCE-FORMAT) and the pages (`listPageOutline`, `PageOutlineEntry`: page and top, DOCE-EDITOR).

A heading that continues on another page has one outline label containing the text of all its parts, and the leading part supplies its navigation position. A continuation does not end the heading’s span. In an unsectioned document, the last span includes the trailing content through the document end.

Implementation: `src/engine/outline.ts`
Verification: `src/engine/outline.test.ts`

### DOCE-OUTLINE-1.2 - Numbers

Given the template, `listOutline(state, template)` shall give each heading its number as the template numbers it (DOCE-CONTENTS-1.1), and an empty number without one.

Implementation: `src/engine/outline.ts`
Verification: `src/engine/outline.test.ts`

### DOCE-OUTLINE-1.3 - A heading's span

`findHeadingSectionSpan(doc, pos)` shall give the span a structural heading heads: from the heading to the next structural heading of its level or above, across the document's sections, or else to the end of its last content; and null for a position that holds no structural heading. A host scopes a review or a comparison to it (DOCE-VERSIONS-2.6).

Implementation: `src/engine/outline.ts`
Verification: `src/engine/outline.test.ts`

### DOCE-OUTLINE-1.4 - Highlights

Given highlights by heading element id (`listOutline(state, template, { highlights })`), such as the sections a review covers, each heading shall carry the highlight it is under: its own, or else the nearest heading's above it; else null.

Implementation: `src/engine/outline.ts`
Verification: `src/engine/outline.test.ts`, `e2e/full-editor-options.spec.ts`

### DOCE-OUTLINE-1.5 - Headings kept by block

The internal `listOutlineHeadings(doc, template)` shall give the headings `listOutline` lists, with their numbers and positions and without the current one, from the document alone, with no editor state: it keeps the headings found inside each node by the node, and finds a new version of a node's headings from its version before: the children both share at the start and at the end keep theirs (those after the change moved by its size), and only the children it changed are read, so a letter typed reads at most the one block it changed and not the other blocks of its page. It asks the template's numbers again only when the headings it numbers (their levels and whether each is numbered) or the sections they are in change. The same document gives the same list. The outline panel, the search results and the stored outline read the outline through it, so a letter typed costs no walk of the document. The outline panel builds its rows again only when the headings it shows (their ids, levels, numbers and text) or the heading the caret is under change, and reads their positions only to find the current one.

Implementation: `src/engine/outline.ts`
Verification: `src/engine/outline.test.ts`, `src/components/document-panels/side-panel-counts.test.tsx`

## DOCE-OUTLINE-2 - The outline panel

### DOCE-OUTLINE-2.1 - Navigating by heading

`DocumentOutline`, inside an editor or given its context, shall show the document's headings with element ids as the base library's `Outline`, each with its number and text, the one the selection is under current, collapsing below `collapseBelowLevel`, leaving out the headings `include` refuses (each entry’s `active` reflects the current selection, as in DOCE-OUTLINE-1.1); choosing one takes the reader to it without moving the selection (`revealElement`), at the heading's place when it is chosen, scrolling only the area that scrolls the document, vertically (DOCE-EDITING-2.12). It shall draw again only when the headings it shows (their ids, numbers, texts and levels) or the current one change, so a letter typed outside a heading draws nothing (DOCE-EDITOR-1.7), and ask `include` again only when the document's headings or the heading the selection is under change.

Implementation: `src/components/document-panels/document-outline.tsx`
Verification: `e2e/document-panels.spec.ts`, `src/components/document-panels/document-outline.test.tsx`, `src/components/document-panels/side-panel-counts.test.tsx`, `e2e/reveal.spec.ts`

## DOCE-OUTLINE-3 - Content addresses

### DOCE-OUTLINE-3.1 - The selection's address

`getSelectionAddress(state)` shall give the selection's address: the text block holding it, by element id, with the selection's offsets in its text, each inline object counting as one; for a selection across blocks, the nearest element with an id holding both, without offsets; null when there is none. A host keeps it to come back to the same text.

Implementation: `src/engine/reveal.ts`
Verification: `src/engine/reveal.test.ts`

### DOCE-OUTLINE-3.2 - Revealing a range

`revealRange(view, address, options)` shall scroll the range of an element's text an address names into view, as `revealElement` does, selecting it when asked, and return false when the document has no such element or range.

Implementation: `src/engine/reveal.ts`
Verification: `src/engine/reveal.test.ts`
