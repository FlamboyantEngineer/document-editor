# Suggestions

A suggestion is a change a writer proposes rather than makes. Its text stays in the document as suggested insertions (`ins`) and deletions (`del`), and the blocks it adds or removes are marked with their suggestion kind (`data-suggestion-split-kind`). A paragraph break it adds or takes away is a record on the block after the break (`data-suggestion-break`). Each part carries the suggestion's id and the writer's id (`data-au`), so a reader accepts or rejects a suggestion whole. Suggestions are stored with the document (DOCE-FORMAT); the comment thread a suggestion is discussed in is named by its `commentId`.

## DOCE-SUGGESTIONS-1 - Suggest mode

### DOCE-SUGGESTIONS-1.1 - Suggested insertions

`suggestTransaction(tr, state, { author })` shall rewrite a local change so the text it adds carries a suggested insertion by `author`. Text typed next to the same writer's suggested insertion shall join that suggestion, and the caret shall end after the inserted text. Text the writer types in their own suggested block, such as a paragraph they added with Enter, shall join that block's suggestion, so the block and its text are one suggestion with one thread. Text the writer types where they suggested taking a paragraph break away, at the start of the block after it or the end of the block before it, joins that suggestion (DOCE-SUGGESTIONS-1.9).

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.2 - Suggested deletions

Text a change deletes shall stay in place as a suggested deletion, extending the same writer's adjacent deletion. Replacing text shall give one suggestion that deletes the old text and inserts the new after it. After a backward deletion the caret shall sit before the deleted text, and after a forward one after it.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.3 - A writer's own suggestions

Deleting text, or a whole block (DOCE-SUGGESTIONS-1.4), the same writer suggested inserting shall remove it outright; deleting another writer's suggested insertion shall suggest its deletion, as shall deleting the writer's inserted text that also holds another writer's suggestion, as another writer's suggested formatting of it, which removing the text would decide. Deleting the writer's own suggested footnote marker whose entry holds text that is not the writer's suggested insertion, as a word another writer typed in it, shall suggest the marker's deletion, since removing it would delete that text with its entry (DOCE-FOOTNOTES-1.8).

Implementation: `src/engine/suggestions.ts`, `src/engine/suggested-footnotes.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggested-formatting.test.ts`, `src/engine/suggested-footnotes.test.ts`

### DOCE-SUGGESTIONS-1.4 - Suggested blocks

Splitting a text block while suggesting, as Enter does, shall split it for real and record the paragraph break it adds on the block after the break (`suggestionBreak`, `{ change: 'insert', id, author }`): the first block keeps its element id, attributes and text; the second is a new element of the writer's, with a fresh id, the text after the split and the type and attributes the command sets on it, except that when the block carries another writer's pending block format change (DOCE-SUGGESTIONS-4.2), the second block takes the type and attributes from before that change, without its record, which stays theirs to decide on the first block; the caret goes to its start. No text is copied, so each suggestion the text holds stays where it is, once: a split inside another writer's pending insertion or deletion leaves that suggestion reading the same, and a shared room admits it from a writer who may only suggest (DOCE-COLLAB-7.2). Accepting the split shall clear the record; rejecting it shall join the second block back into the first, which keeps its type, attributes and element id (`joinBreak`). A pending suggested break shall draw a paragraph sign (¶, `de-suggested-break`) at the end of the text block before it, or at the start of its own block where no text block stands before it, in the block's own font: underlined in the colour of an insertion when the break is added, struck in the colour of a deletion when it is taken away (`data-suggestion-break-sign`); both blocks are barred, and the text shows once. Only the markup that shows every suggestion draws the sign; a markup that shows suggestions as decided, and a print of it, shows the break with none, and the pages lay the sign out as a word of the block (DOCE-PAGINATION-11.11, DOCE-PAGINATION-11.12). A record names its block's place in the document only: it is an identity attribute (DOCE-SCHEMA-2.3), cleared on a copy. Text the writer types in their own new block, and a split there, belong to the same suggestion while the block holds only their text of it. The writer's own block suggested whole, such as a block they pasted, splits outright into two blocks of its suggestion, so one decision keeps or removes them together. A block suggested for deletion, and a block another writer suggested whole, shall take no split anywhere in them (DOCE-SUGGESTIONS-1.5), which would nest a suggestion inside the one that decides the block. Whatever order splits, joins and decisions come in, by one writer or several, deciding every suggestion leaves each word of the decided reading once. Whole blocks a change inserts shall be suggested insertions, and a block put in place of an empty text block, as a new block takes a blank line, shall be suggested after it, the empty block kept, and with no second empty block of its type ahead of it, such as the paragraph a list item takes before a table when the block fits in. Paragraphs, headings, figures, layout sections, equation blocks, linked code, and tables and code blocks with their caption (held by their `table_figure` or `code_figure`, which carries the suggestion and its writer) can be suggested blocks; a block's type and attributes the command sets on the new half are kept. A deletion that covers a whole figure, table, code block, equation block, linked code or layout section, its caption included, shall suggest deleting it as a block, an equation's source, which takes no suggestion marks, with it, the code's text and the captions' marked with the same suggestion, so accepting removes the whole object and rejecting keeps it; the writer's own suggested block goes outright. A deletion of a whole block in which no text takes the writer's deletion mark, which names the suggestion the block joins as theirs, as when the block has no text, or its text is all the writer's own suggested insertion or already suggested for deletion, and nothing else the deletion covers does either, cannot be suggested (DOCE-SUGGESTIONS-1.5). A table suggested whole keeps its suggestion on every part the pages split it into, and joined again on the whole table (DOCE-PAGINATION-1.4); text other writers suggest in its cells is theirs, and rows and columns added or removed in it, as any change of a table's structure, cannot be suggested (DOCE-SUGGESTIONS-1.5). Removing rows or columns is refused as a structural change. It must not become a suggestion to erase their text while leaving the grid in place.

Implementation: `src/engine/suggestions.ts`, `src/engine/suggested-break-marks.ts`, `src/engine/suggested-blocks.ts`, `src/engine/suggested-objects.ts`, `src/engine/math-views.ts`, `src/model/schema/element-attributes.ts`, `src/model/schema/caption-nodes.ts`, `src/model/schema/caption-holder.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggested-blocks.test.ts`, `src/collab/room-change-guard-security.test.ts`, `src/collab/suggested-break-room.test.ts`, `src/collab/suggested-split-format-room.test.ts`, `src/engine/suggested-blocks-sequences.test.ts`, `src/engine/suggested-tables.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/engine/math-views.test.ts`

### DOCE-SUGGESTIONS-1.5 - What suggest mode leaves alone

A change that does not edit content, a change a suggestion built or decided, a change outside the history, such as the pagination's, a system change (`markSystemChange`), and an undo or redo, which replays changes that were already suggestions, shall be returned as it is. A change a suggestion cannot record shall give null, and the editor shall not make it unsuggested but dispatch in its place a change that only records why (`markSuggestionRefused`), which the state keeps until the writer's next change of the document (`getSuggestionRefusal`, a reason and a count that tells a new refusal from the last) and the editor tells the writer (DOCE-EDITOR-7.8): splitting a list item or a block laid out across pages, splitting a block suggested for deletion or by another writer, and text typed in a block suggested for deletion, where the caret may still rest (DOCE-SUGGESTIONS-1.4, the reason `pending`), a join of blocks that cannot be suggested (DOCE-SUGGESTIONS-1.9), a change of structure around blocks, such as wrapping them in a list, nesting or lifting them, the insertion of a block that cannot be suggested, such as a list or a code block, a deletion that covers a whole figure, table, code block, equation block or layout section none of whose text would take the writer's mark, as an equation block selected alone, or a list of contents or a script block, which hold no text a deletion marks (a script's output takes no marks) (the reason `object`), a change of the formatting of a block that cannot be suggested (DOCE-SUGGESTIONS-4.2), a formatting mark set on a node itself, and typing, pasting or deleting inside text that takes no suggestion marks, an equation's source or a variable's (the reason `unmarked`), so the edit is neither made unsuggested nor made as nothing; deleting such an object whole stays a suggestion (DOCE-SUGGESTIONS-1.4). A command that types text with its formatting, as a link typed at a caret (DOCE-OBJECTS-1.6), makes both in one step, so the suggestion records an insertion. A mark that is not formatting, such as a comment's highlight, is made as it is. A footnote inserted while suggesting is suggested by its marker, a suggested insertion like typed text; its entry, which follows its marker (DOCE-FOOTNOTES-1.3), is inserted as it is, and no number is set (DOCE-FOOTNOTES-2.2), so accepting the marker keeps the footnote and rejecting it removes the entry with it. The refusal to split a laid-out block part also applies at its end.

Implementation: `src/engine/suggestions.ts`, `src/engine/suggested-footnotes.ts`, `src/engine/suggestion-refusal.ts`, `src/engine/suggested-objects.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggested-blocks.test.ts`, `src/collab/suggested-actions-room.test.ts`, `src/engine/suggestion-refusal.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`, `src/engine/suggested-footnotes.test.ts`, `src/engine/template-sync.test.ts`, `e2e/shared-room.spec.ts`

### DOCE-SUGGESTIONS-1.6 - Suggestions in canonical order

Suggest mode shall add suggested insertions and deletions in canonical order (DOCE-SCHEMA-5.1), so text that carries several suggestions of one kind, as concurrent edits can leave it, holds them by suggestion id.

Implementation: `src/engine/suggestions.ts`, `src/model/schema/mark-order.ts`
Verification: `src/model/schema/mark-order.test.ts`

### DOCE-SUGGESTIONS-1.7 - Replacing by deleting, then typing

Text typed beside the same writer's suggested deletion, as after Backspace or Delete, shall join that deletion's suggestion, so deleting then typing gives one replacement.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.8 - Editing beside a suggestion without suggesting

Text a writer adds without suggesting shall stay outside the suggestions beside it. The suggested insertion and deletion marks shall end at their text (`inclusive: false`), so text typed right after a suggestion takes neither. With the caret inside text a suggestion deletes, typing shall take the formatting there without the deletion (`typingMarks`, which the footnote plugin sets on the caret, keeping marks the writer chose), so accepting the deletion never removes it, and plain text pasted there takes the formatting marks alone (DOCE-EDITING-5.3). Text typed over a selection inside such text shall likewise take the formatting across the selection without the deletion (`keepCommentsTyped`, DOCE-COMMENTS-1.16). Text typed inside a suggested insertion joins it. While suggesting, typed text is the writer's own insertion as before (DOCE-SUGGESTIONS-1.1). A block suggested for deletion, such as the struck original of a pending paste (DOCE-SUGGESTIONS-1.12), goes whole when its suggestion is accepted, so an edit inside it, typing, a deletion or a join that starts or ends in it, shall not be made directly: the editor dispatches in its place a change that records why (`keepStruckBlocks`, the reason `struck`), which it tells the writer (DOCE-EDITOR-7.8), and the caret may still rest there. Edits in the blocks suggested in its place, deleting the whole block, decisions, remote changes and an undo or redo are made as they are.

Implementation: `src/model/schema/marks.ts`, `src/engine/typing-marks.ts`, `src/engine/footnotes.ts`, `src/engine/clipboard-text.ts`, `src/engine/comment-typing.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/typing-marks.test.ts`, `src/engine/clipboard.test.ts`, `src/engine/comment-typing.test.ts`, `src/engine/struck-block-edits.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`

### DOCE-SUGGESTIONS-1.9 - Joining blocks while suggesting

Joining text blocks while suggesting, as Backspace at a block's start, Delete at its end, a deletion that runs from one block into another or text typed over such a selection do, shall keep the blocks where they are and record on each text block after a break the join takes away that the break is suggested taken away (`suggestionBreak`, `{ change: 'delete', id, author }`): the text the range covers is struck under the same suggestion, as any deletion is (DOCE-SUGGESTIONS-1.2), what was typed is its insertion, and the caret goes where the blocks meet, after what was typed. Nothing is copied. Accepting the suggestion shall join each such block into the block before it, which keeps its element id, writer, type and identity attributes (DOCE-SUGGESTIONS-2.2); rejecting it shall clear the records, leaving the blocks as they were. The writer's own suggested blocks join outright, as does a block whose break the writer's own pending split added: Backspace after their Enter takes the split back. Taking away a break next to the writer's own pending break, or taking several away one after another, extends that suggestion, so three or more paragraphs join as one suggestion. A join shall be refused (DOCE-SUGGESTIONS-1.5) when the blocks are not siblings, as a list item and the paragraph after its list, when a text block of it is a block suggested whole, other than the writer's own, or a part of a block laid out across pages, when the joined text does not fit the first block's type, and when a block it joins holds another writer's pending record, a block suggested whole, a suggested formatting or a suggested break, which accepting the join would decide unread (the reason `pending`). An empty block takes its break away as any text block does, whether joined with blocks that have text, as Delete at the end of a paragraph before an empty one does, or deleted alone, as Backspace on an empty line does; an empty block with no text block before it, as the first of a page's body, takes away the break after it instead. Objects, lists and quotes between the two text blocks go with them (DOCE-SUGGESTIONS-1.14). A deletion across blocks that are not siblings, which holds text or objects, is suggested as before, its blocks left apart.

Implementation: `src/engine/suggested-joins.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-decisions.ts`, `src/engine/suggestion-refusal.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggestion-refusal.test.ts`, `src/engine/suggested-join-objects.test.ts`, `src/collab/room-change-walk.test.ts`, `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-1.10 - Who suggests

The document editor's suggestions shall be by its `author`, and, with no `author`, by the reader its `comments` identity names, the same person the editor decides suggestions as (`editorSuggestionPolicy`); with neither, a suggestion names no writer.

Implementation: `src/components/document-editor/suggestion-policy.ts`, `src/components/document-editor/editor-body.tsx`, `src/components/document-editor/use-editor-layout.tsx`
Verification: `src/components/document-editor/suggestion-policy.test.tsx`

### DOCE-SUGGESTIONS-1.11 - Replacing whole blocks while suggesting

A change that puts closed text blocks in place of whole blocks of one parent, as Select All then Delete or typing does in each page's body, shall be suggested, not refused: the writer's own suggested text blocks go outright; the rest is suggested deleted as a deletion records it (DOCE-SUGGESTIONS-1.2), each text block whole (DOCE-SUGGESTIONS-1.4) when its text starts with that deletion, the text blocks of a list or a quote too, and a figure, table, code block, equation block or layout section as a block (DOCE-SUGGESTIONS-1.4); and the new text blocks, with what was typed, go before them as a suggested insertion of the same suggestion, the caret at the end of what was typed. Accepting leaves the new blocks, the lists and quotes it empties going with their text blocks (DOCE-SUGGESTIONS-1.13); rejecting leaves the document as it was, a paragraph break the writer had suggested taking away before one of the deleted blocks with it, its record gone. An empty text block, which no text names as the writer's deletion, keeps its place, and a deletion that cannot be suggested, such as a figure with no text that would name the writer, is refused with its own reason (DOCE-SUGGESTIONS-1.5). A shared room reads it as it reads a join (DOCE-COLLAB-6.6).

Implementation: `src/engine/suggested-replacement.ts`, `src/engine/suggestions.ts`
Verification: `src/engine/suggested-replacement.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/collab/room-change-guard-security.test.ts`

### DOCE-SUGGESTIONS-1.12 - Pasting paragraphs while suggesting

Pasting more than one paragraph into text while suggesting, as a paste or a cut and paste does, shall be suggested, not refused, and copy no text. Inside a block, the block splits for real where the paste goes, as a suggested break does (DOCE-SUGGESTIONS-1.4): the first block keeps its element id, attributes and the text before the paste, followed by the first pasted text; the pasted blocks between are suggested whole; and the block after the break, a new element of the writer's that records the break and takes the last pasted block's type and attributes, as a paste made directly does, holds the last pasted text followed by the text after the paste, which moves there with its marks and writers (`noteCopiedStep`), the suggestions it holds staying where they are, once. The pasted text, the pasted blocks and the break are one suggestion, the writer's insertion. Over a selection, the selection is suggested for deletion as typing over it is, a deletion across blocks taking the breaks between them away (DOCE-SUGGESTIONS-1.9), and the paste goes where the selection ends, as a suggestion of its own. At the end of a block, the first pasted text joins it as a suggested insertion and the other pasted blocks follow it as suggested blocks; at its start, the last pasted text joins it and the others come before it. The writer's own suggested block takes the paste outright, the pasted blocks joining its suggestion, and so does the block their own pending split made while it holds only their text of it (DOCE-SUGGESTIONS-1.4). The caret ends after the pasted text. Accepting leaves the document as the paste made directly would; rejecting leaves it as it was. A shared room accepts the paste beside and inside another writer's pending suggestion, which keeps its own text (DOCE-COLLAB-7.2). A paste shall be refused (DOCE-SUGGESTIONS-1.5) when a pasted block cannot be suggested, as a list or a table, or the paragraphs cannot go where they are pasted, as in a caption (the reason `block`), where the selection's deletion cannot be suggested, and where a split cannot be: in a block suggested whole for deletion or by another writer, or in a block laid out across pages.

Implementation: `src/engine/suggested-paste.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-refusal.ts`, `src/collab/guard-anchors.ts`
Verification: `src/engine/suggested-paste.test.ts`, `src/collab/guard-content.test.ts`, `src/collab/suggested-paste-room.test.ts`

### DOCE-SUGGESTIONS-1.13 - Lists and quotes a decision empties

A decision that removes every text block of a list, a list item or a quote, as accepting a deletion of them all or rejecting their insertion does, shall remove the list, item or quote with them, as deleting it would, rather than leave it empty; its empty text blocks go with it. A list, item or quote that keeps any text block with text stays, and the blocks the decision removes leave it, as before. A decision that removes no text block of it, as rejecting a table suggested after a list item's empty paragraph does, leaves it as it was, its empty text blocks too. A shared room decides it the same way (DOCE-COLLAB-7.2).

Implementation: `src/engine/suggested-containers.ts`, `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggested-replacement.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/collab/guard-whole-blocks.test.ts`, `src/collab/guard-empty-list-item.test.ts`

### DOCE-SUGGESTIONS-1.14 - Joining across objects

A deletion, or text typed over a selection, that runs from one text block into a later sibling across figures, tables, code blocks, equation blocks, linked code, layout sections, lists, quotes or empty paragraphs, as a selection from the middle of one paragraph to the middle of another does, shall be suggested as a join is (DOCE-SUGGESTIONS-1.9): the text it covers is struck, each text block after the first between them records its break taken away, each object between is suggested deleted as a block (DOCE-SUGGESTIONS-1.4), its caption's and cells' text struck, and each text block of a list or a quote between is struck whole, all under the same suggestion. Accepting leaves the document as the deletion made directly would, the lists and quotes it empties going with their text blocks (DOCE-SUGGESTIONS-1.13); rejecting leaves it as it was. A shared room reads it as the writer's suggestion, the writer of a block with no deletion marks of its own, as an equation, read from its suggestion's marks (DOCE-COLLAB-6.6), and admits it and a decider's decision on it (DOCE-COLLAB-7.2). The join shall be refused (DOCE-SUGGESTIONS-1.5) when a block between is suggested already, other than the writer's own, or is a block that cannot be suggested, such as a page break.

Implementation: `src/engine/suggested-joins.ts`, `src/collab/room-change-walk.ts`
Verification: `src/engine/suggested-join-objects.test.ts`, `src/collab/guard-whole-blocks.test.ts`, `src/collab/suggested-break-room.test.ts`

### DOCE-SUGGESTIONS-1.15 - Editing another writer's pending suggestion

A writer who may both edit and decide, not suggesting, may change another writer's pending suggestion directly, as they could accept it and then edit its text: type inside it, which joins it (DOCE-SUGGESTIONS-1.8), delete part of it, format across it, type in text it formats and press Enter in it. The suggestion keeps its writer, a block it inserts keeps its writer when split (DOCE-EDITING-1.8), and a shared room admits the change (DOCE-COLLAB-7.2). A writer who may edit but not decide shall not make such a change, which the room would refuse and cut them off for: the editor dispatches in its place a change that records why (`keepOthersSuggestions`, the reason `othersSuggestion`), which it tells the writer (DOCE-EDITOR-7.8), and sends nothing. Text typed right beside the suggestion, outside it, the writer's own suggestions, decisions, remote changes and an undo or redo are made as they are. The editor reads both rights from its capabilities (`writerChange`, DOCUMENT-EDITOR `capabilities`). This is the chosen rule: keeping such changes to managers of proposals alone, and refusing them to every other writer, was considered and declined, since a writer who may decide could accept the suggestion and then edit its text anyway.

This includes joining away another writer's suggested paragraph break while its suggested text stays under the same proposal.

Implementation: `src/engine/others-suggestion-edits.ts`, `src/engine/writer-change.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/others-suggestion-edits.test.ts`, `src/collab/guard-honest-writers.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`

### DOCE-SUGGESTIONS-1.16 - Code suggested in its block

A code block's text shall take suggestion marks as a paragraph's does, and no other marks: typing, pasting text and deleting inside a code block while suggesting shall be suggested in place, in the same block, typed text a suggested insertion by the writer and deleted text kept, struck, as a suggested deletion, a new line typed in code inserted text like any other, so the block keeps its element id and nothing is copied. Accepting keeps what was typed and removes what was deleted; rejecting the reverse; rejecting every suggestion gives the code back as it was. The writers write a code block's text as its suggestions leave it, accepted or, when asked, rejected (`writtenCode`, DOCE-FORMAT-4.1, DOCE-FORMAT-5.3). An equation's source and a variable's text still take no suggestion marks (DOCE-SUGGESTIONS-1.5).

Implementation: `src/model/schema/code-nodes.ts`, `src/engine/suggestions.ts`, `src/model/format/left-out.ts`
Verification: `src/engine/suggested-code.test.ts`, `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-1.17 - Removing a reference while suggesting

Removing a reference while suggesting (`removeReference`, DOCE-REFERENCES-1.4) shall be suggested as its text replaced by the same text without the reference: the referenced text a suggested deletion and its copy, keeping its other marks, a suggested insertion of the same suggestion, so accepting leaves the text without the reference and rejecting gives the reference back. Text already suggested for deletion is left as it is. A writer who may only suggest makes no change the room refuses (DOCE-COLLAB-7.2).

Implementation: `src/engine/suggested-references.ts`, `src/engine/suggested-formatting.ts`, `src/engine/suggestions.ts`
Verification: `src/collab/reference-changes-room.test.ts`

### DOCE-SUGGESTIONS-1.18 - Actions offered while suggesting

While the writer suggests, the editor shall not offer an action whose change suggest mode refuses (DOCE-SUGGESTIONS-1.5) wherever it is offered, but show it disabled with the reason `reasonSuggesting` (DOCE-EDITOR-4.14). A toolbar item whose change no suggestion records says so with `suggestable: false`, which the toolbar, the menubar's entries of it and the overflow read: the page break, the lists of contents, the variables, the bulleted and numbered lists and the checklist. A context menu entry is judged where the writer is by a dry run of its command (`makesSuggestion`): the change the command would make, made as the writer's editor makes it while suggesting (`writerChange`), and the entry is disabled where that is refused or leaves the document as it is, as adding table rows, a code block's language, a table's or a code block's caption shown or hidden, or deleting an equation block; a submenu all of whose entries are disabled is disabled too. A text style of Format applies only where it changes a block (DOCE-EDITOR-4.10). So every action an editor who suggests is offered changes the document, its selection or opens a dialog at one place at least, each run in a guarded room at every kind of place of the regression documents (`test/command-sweep.ts`), except those acting outside the document: a copy, a refresh of abbreviations with nothing new and going to a place the headless editor cannot scroll to.

Implementation: `src/engine/writer-change.ts`, `src/engine/suggestion-refusal.ts`, `src/engine/suggested-objects.ts`, `src/components/document-editor/toolbar-items.ts`, `src/components/document-editor/command-entries.ts`, `src/components/document-editor/context-entries.ts`
Verification: `src/collab/action-sweep-tables.test.ts`, `src/collab/action-sweep-references.test.ts`, `src/collab/action-sweep-objects.test.ts`, `src/collab/suggested-actions-room.test.ts`, `src/components/document-editor/toolbar-items.test.ts`

### DOCE-SUGGESTIONS-1.19 - Writing at another writer's pending suggestion

Whatever a writer types, pastes, drags or runs at another writer's pending insertion, deletion, change of formatting or suggested split shall leave that suggestion as the room holds it (DOCE-COLLAB-7.2), or be refused by the editor with its reason, never sent and cut off (DOCE-COLLAB-7.10):

- Text typed or pasted right after or over the whole of another writer's change of text formatting takes that change's formatting, which the room holds over what follows its end (`formatChangeTyping`); a paste of paragraphs, a table or a code block there, which would leave text between the change and the place the room holds its end, is refused (`othersMove`). Enter there is kept.
- Replacing whole blocks while suggesting, as typing or pasting over everything does, puts the new blocks at the start of the first page's content when the range starts at a page's structure, and suggests them as an insertion of their own, beside the deletion rather than in place of it, when a block it strikes whole holds another writer's insertion or deletion, so deciding it decides nothing of theirs (DOCE-SUGGESTIONS-1.11).
- A writer who may edit and decide, editing directly: blocks pasted at a caret inside another writer's insertion or deletion land after it, and a drop that would move part of another writer's insertion, deletion or change of formatting is refused (`othersMove`).
- A writer who may edit but not decide shall not move another writer's suggestion, wrap the blocks holding one in a list or quote, change the block parts they suggested (a paragraph break or a block format) or copy them while suggesting, as moving a layout section past them does: refused (`othersSuggestion`, `pending`). Their typing, lists, variables, footnotes, pastes and Enter beside such suggestions are judged as any other writer's.
- A footnote's text pasted while suggesting, with a marker the entry does not belong to, is suggested with its marker, every block of it, so it comes and goes with it.

Implementation: `src/engine/format-change-typing.ts`, `src/engine/suggested-replacement.ts`, `src/engine/others-suggestion-paste.ts`, `src/engine/others-suggestion-places.ts`, `src/engine/others-suggestion-edits.ts`, `src/engine/footnote-reconcile.ts`, `src/engine/writer-change.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/banner-labels.ts`
Verification: `src/collab/others-suggestion-writing.test.ts`, `src/collab/action-sweep-tables.test.ts`, `src/collab/action-sweep-references.test.ts`, `src/collab/action-sweep-objects.test.ts`

## DOCE-SUGGESTIONS-2 - Deciding suggestions

### DOCE-SUGGESTIONS-2.1 - One suggestion

`listSuggestions(doc)` shall give each suggestion in reading order with its id, writer, comment thread, range, inserted and deleted text, a line break between the text of different blocks. No two suggestions shall share an id: a block suggested whole and text suggested in its thread without an id of its own are one suggestion, under the thread's id. It shall read a document once and give the same frozen list for it again, since the margin, the panel and the editor ask for it many times on each change. `acceptSuggestion(id)` shall keep what the suggestion inserts and remove what it deletes; `rejectSuggestion(id)` the reverse. Other suggestions shall stay.

If none of the requested ids remain in the list, the decision shall leave the document unchanged without walking it again.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggestion-decisions.test.ts`, `src/collab/suggested-actions-room.test.ts`

### DOCE-SUGGESTIONS-2.2 - Every suggestion

`acceptAllSuggestions` and `rejectAllSuggestions` shall decide every suggestion, blocks included: accepting removes blocks suggested for deletion and keeps inserted ones, rejecting removes inserted blocks and keeps the others. `decideSuggestions(tr, decision, { ids })` shall do the same on a transaction. A suggested split or join is decided by its break (DOCE-SUGGESTIONS-1.4, DOCE-SUGGESTIONS-1.9): accepting a split, or rejecting a join, clears the record, the blocks staying as they are, so the element it split keeps its element id in the first block and the second is the new element, as after a split made directly (DOCE-EDITING-2.3); rejecting a split, or accepting a join, joins the block into the one before it, which keeps its element id, writer, type and the host's identity attributes (DOCE-SCHEMA-2.3), so what refers to the element by id still finds it. Every joining decision is made last, from the document's end, after the text it decides is gone. A block with no text block before it in its parent, as the first of a list item, keeps its place and loses its record only.

Decisions shall check for suggested formatting as they walk the document, without looking up each unchanged block or run by position. Deciding a block's formatting shall preserve any changes the same decision already made to its break or split.

Implementation: `src/engine/suggestion-decisions.ts`, `src/engine/suggested-split.ts`, `src/engine/suggested-formatting.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggestion-decisions.test.ts`

### DOCE-SUGGESTIONS-2.3 - Stored suggestions

A suggestion's marks shall be stored with their id and writer, and read back unchanged.

Implementation: `src/model/schema/marks.ts`, `src/model/format/document-format.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.4 - Parts grouped by thread

A suggestion's parts discussed in the same comment thread (`commentId`) shall be one suggestion, whatever their ids, named by the first part's id. A part with no id of its own shall belong to its thread's suggestion, named by the thread's id, and parts of different threads shall stay apart. Deciding the suggestion shall decide every part. Grouping must support long discussions without consuming a call frame for every part.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.5 - The writer of an unattributed suggestion

`findSuggestionAuthor(suggestion, threadAuthor)` shall give the suggestion's writer, or, when it records none, the writer of the thread it is discussed in. `decideSuggestions` shall take the same fallback as its `threadAuthor` option.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.6 - The decision report

`decideSuggestions` shall return what it decided, or null when the document did not change: the decision, the suggestions decided, as they were before, and the other suggestions the decision removed, such as those inside a rejected insertion, each with the decided suggestion it depended on. The transaction shall carry the same report, read with `getSuggestionDecision(tr)`, so a comment store records the decision on every path.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.7 - Accepted text keeps its writer

Accepting an insertion shall mark its text, where no contributor is named, as its writer's (the contributor mark), so authorship outlives the suggestion. Generated text, whose contributor names a session (an agent's, DOCE-AUTOMATION-1.2, or a taken completion's, DOCE-AUTOMATION-3.5), shall be credited to the person who accepts it (`decideSuggestions`' `decider`, the policy's `me` in `decideWithPolicy`, `decider` in `decideStoredSuggestions`), keeping its session, so it reads as theirs and as generated (decision: the accepting person, marked AI). A person's own suggestion keeps its writer whoever accepts it, and with no `decider` generated text stays its agent's. In a guarded room, accepting may leave a contributor as it is, name the suggester where none is named, or credit generated text to the writer who accepts it with its session, and nothing else (DOCE-COLLAB-7.2): the writer is the name the guard's `authorOf` gives, so the policy's `me` must be that same name, and a writer the host gives no author name passes no decider, since their accept of generated text with a credit is refused. An element's own author and session, who made a block an agent added, stay the agent's when the block is accepted; only the text's contributor moves.

Implementation: `src/engine/suggestion-decisions.ts`, `src/engine/suggestion-policy.ts`, `src/document/stored-suggestions.ts`, `src/collab/guard-marks.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/accepted-credit.test.ts`, `src/collab/room-change-guard-security.test.ts`, `e2e/session-room.spec.ts`

### DOCE-SUGGESTIONS-2.8 - One decide policy

`getSuggestionPermissions(suggestion, policy)` shall say whether the reader may accept a suggestion and reject it: a reader who may decide (`canDecide`) may do both unless the policy's `decide` narrows it, which is asked for a reader the policy does not name too (`me` null), and a writer may withdraw (reject) their own suggestion while `canWithdraw`, even while suggesting; an unattributed suggestion is its thread's writer's (DOCE-SUGGESTIONS-2.5). `decideWithPolicy(policy, decision, ids)` shall decide only the suggestions the policy allows, and fail when it allows none. It shall also fail when a decision would take with it another suggestion the policy does not let the reader decide so, as withdrawing a table takes the text another writer suggested in its cells, which a shared room would refuse (DOCE-COLLAB-7.2).

Implementation: `src/engine/suggestion-policy.ts`
Verification: `src/engine/suggestion-policy.test.ts`, `src/engine/suggested-tables.test.ts`

### DOCE-SUGGESTIONS-2.9 - Text two writers suggested alike

Text two writers suggested deleting alike, or inserting alike, as a shared room merges two writers' deletion of the same words, carries two suggestions of one kind. Deciding them shall remove the text once and no text beside it: accepting both deletions, or rejecting both insertions, in one paragraph or across blocks. Accepting one of the deletions, or rejecting one of the insertions, shall remove the text and report the other as a dependent (DOCE-SUGGESTIONS-2.6); deciding one the other way shall leave the other pending. Accepting both insertions shall credit the text to the first one's writer (DOCE-SUGGESTIONS-2.7).

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.10 - One suggestion decided twice at once

Whatever two readers do to one suggestion at the same moment, each deciding it as they see it pending before the other's decision reaches them, as two readers in a shared room do while offline or on a slow connection, everyone shall end with exactly its accepted form or exactly its rejected form, each word once. The same decision made twice leaves that decision's form. An acceptance and a rejection of an insertion leave the text out, and of a deletion leave the text out too. An acceptance and a rejection of a suggested split or join (DOCE-SUGGESTIONS-1.4, DOCE-SUGGESTIONS-1.9) leave the blocks joined: one decision clears the break's record and the other joins the block, and a shared room keeps the join, the block's text kept once in the block before it, so a split ends rejected and a join accepted.

No suggestion copies text: a split, a join and a paste record their paragraph breaks on the blocks after them (DOCE-SUGGESTIONS-1.4, DOCE-SUGGESTIONS-1.12), and blocks suggested whole are new blocks or struck ones, so two decisions sent at once always leave one of the two forms and no editor repairs what the other sent.

Implementation: `src/engine/suggested-breaks.ts`, `src/engine/suggestion-decisions.ts`
Verification: `src/engine/decisions-at-once.test.ts`

### DOCE-SUGGESTIONS-2.11 - Typing in an insertion as it is rejected

Text a writer types into their own pending insertion while another reader rejects it, before either change reaches the other, shall stay the writer's pending insertion, the rest of the insertion rejected. A shared room keeps an insertion's formatting at its two ends, which the rejection deletes with the text, so the typed text arrives with no formatting: the writer's editor, which finds text it held as part of its own insertion left plain by a change that deleted some of that insertion, marks it as that insertion again. Text typed inside an insertion another reader accepts at the same moment is accepted with it. A change that brings back every character of the insertion's text unmarked and in order, in however many runs and with whatever other writers typed between them, is an acceptance and is never marked again: a writer who only receives another reader's decision on their insertion, or on a suggestion beside it, sends nothing back for it. The same words typed plain by another writer as a rejection lands stay plain. In a guarded room the room reads a suggest-only writer's typed text without its formatting before their editor marks it again, and answers it as a conflict (DOCE-COLLAB-7.4): the writer stays connected, reloads, and the session writes the text again as a new pending insertion of theirs (DOCE-SESSION-3.11), so the outcome is the same text pending as theirs.

Implementation: `src/engine/kept-typing.ts`, `src/session/room-refused-typing.ts`
Verification: `src/engine/kept-typing.test.ts`, `src/collab/guard-decided-insertion.test.ts`, `src/session/room-refused-typing.test.ts`

## DOCE-SUGGESTIONS-3 - Suggesting in the editor

### DOCE-SUGGESTIONS-3.1 - Suggesting

The document editor shall, while `isEditable` and `isSuggesting`, rewrite each local change as a suggestion by its `author`, marking its root `data-suggesting`, so typed text shows as an insertion and deleted text stays, struck, attributed to the writer.

Implementation: `src/components/document-editor/document-editor.tsx`, `labs/reference/document.css`, `labs/src/suggestions.lab.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.2 - Splitting while suggesting

Pressing Enter inside a paragraph while suggesting shall show the paragraph as a suggested deletion and its halves as suggested insertions, and accepting the suggestion shall leave the two paragraphs.

Implementation: `src/engine/suggestions.ts`, `labs/src/suggestions.lab.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.3 - Deciding in the editor

Accepting or rejecting a suggestion, or all of them, shall update the document and the list of suggestions.

Implementation: `src/engine/suggestion-decisions.ts`, `labs/src/suggestions.lab.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.4 - Deciding on every path

The comments margin, the comments panel and the context menu shall decide suggestions through one policy (`editorSuggestionPolicy`): the reader is the editor's `author`, else the comments' reader; an editable editor that is not suggesting may decide, as the comments' `decide` option narrows it; and an editable writer may withdraw their own suggestion, while suggesting too. The context menu shall offer only the decisions the policy allows, and none on locked content.

Implementation: `src/components/document-editor/suggestion-policy.ts`, `src/components/document-editor/context-entries.ts`, `src/components/document-comments/comment-items.tsx`, `src/components/document-comments/comments-panel.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.5 - Joining while suggesting

Pressing Backspace at the start of a paragraph, or Delete at the end of one, while suggesting shall show both paragraphs as suggested deletions and the joined paragraph after them as a suggested insertion (DOCE-SUGGESTIONS-1.9), with the caret where they meet; accepting the suggestion shall leave the one joined paragraph, and rejecting it the two paragraphs.

Implementation: `src/engine/suggested-joins.ts`, `labs/src/suggestions.lab.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.6 - Deleting across objects while suggesting

Deleting a selection from the middle of one paragraph to the middle of another across an equation and a code block while suggesting shall show the paragraphs, the equation and the code block as suggested deletions and the joined paragraph after them as a suggested insertion (DOCE-SUGGESTIONS-1.14); accepting it shall leave the joined paragraph alone, and rejecting it everything as it was. Under the reference stylesheet the code block's code is struck as deleted text is, and the equation's formula is drawn in the deletion's color with a line through it, its bar beside it as tall as its line, not only its formula's box.

Implementation: `src/engine/suggested-joins.ts`, `labs/src/suggestions.lab.tsx`, `labs/reference/document.css`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-3.7 - Only changes a suggestion records

While the writer suggests, every Tools entry and reference command the editor offers shall either make a change a suggestion records, which the room admits from a writer who may only suggest, or be unavailable, saying why (`reasonSuggesting`): updating every reference, storing every variable's text again and running every script are unavailable (DOCE-EDITOR-4.17), updating every abbreviation is suggested, and inserting, changing and removing a reference are suggested (DOCE-SUGGESTIONS-1.17).

Implementation: `src/components/document-editor/tools-entries.ts`, `src/engine/suggested-references.ts`
Verification: `src/collab/reference-changes-room.test.ts`

### DOCE-SUGGESTIONS-3.8 - Changes of many blocks

Suggesting a change made of many steps, as a heading level set over the whole document, shall map each step onto the suggestion once: only a footnote's bookkeeping step is mapped to be copied as it is. Setting a text style over a selection (`setTextblockType`) shall build its steps from the last block back, so no block's position is mapped through the steps before it.

Implementation: `src/engine/suggestions.ts`, `src/engine/block-type.ts`
Verification: `src/engine/block-type.test.ts`

### DOCE-SUGGESTIONS-3.9 - Composing over a selection while suggesting

While suggesting, text an input method composes over a selection, as Japanese, Chinese or Korean input, a dead key's accent or a phone keyboard's word does, shall end as typing the same text over the same selection does: the selection suggested deleted and the committed text one suggested insertion after it, with no step of the composition left beside it; a cancelled composition leaves the selection suggested deleted, as Delete does. The key an input method sends before it composes (`Process`, key code 229, or `Dead`), or `compositionstart` when it sends no key, first suggests deleting the selection (`deleteBeforeComposing`), so the composition starts at a caret. The browser takes the text it replaces when the composition starts, and the suggestion's redrawing of that text, kept and struck, would otherwise leave the browser composing inside it. Composing at a caret, inside or beside another writer's suggestion, and in a shared room ends as typing does as before.

When a keyless composition first reports a caret in the struck text, the view uses the browser's input target to keep the composition on the new text. In the editing history, deleting the selection and composing its replacement are one undo step that restores the original selection.

Implementation: `src/engine/composition-start.ts`, `src/engine/suggestions.ts`, `src/components/document-editor/editor-body.tsx`
Verification: `src/engine/composition-start.test.ts`, `e2e/composition.spec.ts`

## DOCE-SUGGESTIONS-4 - Tracked formatting

Formatting changes made while suggesting are tracked as suggestions (D20): the new formatting shows at once, and the suggestion records the formatting it replaced, so it is decided like text.

### DOCE-SUGGESTIONS-4.1 - Text formatting

While suggesting, a change that adds or removes a formatting mark (any mark but suggestions, comment highlights, contributors and references) shall be made, and each run it changed shall carry a format change mark (`format_change`) with the writer, a suggestion id, the mark types the writer changed (`changed`) and the run's formatting before the writer's first tracked change of them (`before`). A later change by the same writer that brings a type back to what was recorded shall drop it from the mark, and the mark once it names none. Accepting shall drop the mark; rejecting shall restore the recorded formatting of the types it changed and drop it. A mark without `changed`, as stored before writers' changes could stand beside each other, changes the types its `before` holds otherwise than the run, less those the run's other format changes name. `listSuggestions` shall name such a suggestion `formatted`.

Implementation: `src/engine/suggested-formatting.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-decisions.ts`, `src/model/schema/marks.ts`
Verification: `src/engine/suggested-formatting.test.ts`

### DOCE-SUGGESTIONS-4.2 - Block type and attributes

While suggesting, a change of a block's type or formatting attributes (any attribute but layout attributes and the identity attributes its type declares, DOCE-SCHEMA-2.3, which cover the suggestion attributes and a host's own) on a block that can be suggested (DOCE-SUGGESTIONS-1.4) shall be made and recorded in the block's `suggestionFormat`: the suggestion id, the writer, and the block's type and non-default attributes before the first tracked change. A change back shall clear it. Accepting shall clear it; rejecting shall restore the type and attributes and clear it, leaving the identity attributes as they are then. On a block that cannot be suggested, such as a code block or a table cell, a change of its type or formatting attributes shall give null (DOCE-SUGGESTIONS-1.5), while a change of its identity or layout attributes alone is made as it is.

Implementation: `src/engine/suggested-formatting.ts`, `src/model/schema/element-attributes.ts`
Verification: `src/collab/guard-retyped-blocks.test.ts`, `src/engine/suggested-formatting.test.ts`

### DOCE-SUGGESTIONS-4.3 - What tracked formatting leaves alone

Formatting the writer's own suggested insertion, and system changes (`isSystemChange`), shall not be tracked. A format change inside text another decision removes shall be reported as a dependent (DOCE-SUGGESTIONS-2.6).

Implementation: `src/engine/suggested-formatting.ts`
Verification: `src/engine/suggested-formatting.test.ts`

### DOCE-SUGGESTIONS-4.4 - Stored format changes

A format change shall be stored as a `formatChange` mark with its id, writer, thread, `before`, `changed` and `over`, the marks and mark types listed by their stored names; a block's record as its `suggestionFormat` attribute, its type and attributes in their stored form. Both shall read back unchanged.

Implementation: `src/model/format/format-records.ts`, `src/model/format/document-format.ts`
Verification: `src/engine/suggested-formatting.test.ts`

### DOCE-SUGGESTIONS-4.5 - Formatting while suggesting in the editor

Making text bold while suggesting shall show it bold with its format change marked (`data-format-change`), and rejecting the suggestion shall leave it as it was.

Implementation: `src/engine/suggested-formatting.ts`, `labs/src/suggestions.lab.tsx`
Verification: `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-4.6 - Two writers' formatting

A writer's formatting suggestion shall never undo or take over another writer's: each writer's change of a run is a format change of their own, which stands beside the others or over them, and each is listed, carded, accepted and rejected by itself. While suggesting, a change of a type no other writer's format change on the run changes, such as italic over their suggested bold, is recorded beside theirs, its `before` the formatting as their suggestion leaves it. A change of a type another writer's format change changes, such as unbolding their suggested bold, is recorded over it: the writer's format change names the format changes it was recorded over (`over`), so the format changes of each type stand oldest to newest, and it records the formatting the newest left. Rejecting the newest format change of a type shall restore what it recorded; rejecting one under another shall leave the formatting as it is and have the one over it record what the rejected one recorded instead. Accepting a format change shall settle each type it changes, so the older format changes of that type no longer change it. A format change left changing a type to what it recorded shall drop the type, and one left changing none shall go, as unbolding another writer's suggested bold goes when that bold is rejected. Rejecting every suggestion shall leave each type as its oldest format change recorded it. A change shall give null with the reason `othersFormatting` (DOCE-SUGGESTIONS-1.5), which the editor tells the writer, when it changes a type the writer's own format change changes under another writer's, when another writer's format change on the run stands over the writer's own and changes one of its types, or when another writer's format change there names no types (DOCE-SUGGESTIONS-4.1); and a change of the type or formatting attributes of a block that holds another writer's block record (DOCE-SUGGESTIONS-4.2) shall give null with the same reason. A shared room's guard (DOCE-COLLAB-7.2) shall refuse, from a writer who may not edit, a change of a run's formatting that is neither the writer's own newest format change of the type, recording what was there, nor a decision the writer may make restoring what the newest one recorded; a change that removes, rewrites or re-attributes another writer's format change or block record other than as such a decision leaves it; and a change that leaves the format changes of a type without one order. It shall refuse a rewrite in place of another writer's format change other than as a decision the writer may make leaves it from a writer who may edit too, whose own formatting is otherwise made directly. Format changes compare their attributes with the keys sorted by code point, never by a locale's collation, so every writer of a room finds the same changes equal.

Implementation: `src/engine/suggested-formatting.ts`, `src/engine/format-change-marks.ts`, `src/engine/format-change-decisions.ts`, `src/engine/suggestion-refusal.ts`, `src/collab/guard-format-changes.ts`, `src/collab/guard-attributes.ts`, `src/model/schema/marks.ts`, `src/model/format/left-out.ts`
Verification: `src/engine/suggested-formatting.test.ts`, `src/engine/format-change-marks.test.ts`, `src/collab/room-change-guard-security.test.ts`

## Hooks

| Hook                           | Kind      | Values                      | Description                                                         |
| ------------------------------ | --------- | --------------------------- | ------------------------------------------------------------------- |
| `data-suggesting`              | state     | `true`                      | On the editor while it takes suggestions.                           |
| `data-suggestion-split-kind`   | attribute | `insertion`, `deletion`     | On a block a suggestion inserts or deletes.                         |
| `data-suggestion-break-change` | attribute | `insert`, `delete`          | On a block after a paragraph break a suggestion adds or takes away. |
| `de-suggested-break`           | root      |                             | The paragraph sign a suggested break draws.                         |
| `data-suggestion-break-sign`   | attribute | `insert`, `delete`          | On the sign: whether its break is added or taken away.              |
| `data-format-change`           | attribute | the replaced marks, as JSON | On text whose formatting a suggestion changed.                      |
| `data-format-changed`          | attribute | the changed types, as JSON  | On the same text: the mark types that suggestion changed.           |
| `data-format-over`             | attribute | suggestion ids, as JSON     | On the same text: the format changes it was recorded over.          |
| `data-suggestion-format`       | attribute | the block's record, as JSON | On a block whose type or attributes a suggestion changed.           |
