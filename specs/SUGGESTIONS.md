# Suggestions

A suggestion is a change a writer proposes rather than makes. Its text stays in the document as suggested insertions (`ins`) and deletions (`del`), and the blocks it adds or removes are marked with their suggestion kind (`data-suggestion-split-kind`). Each part carries the suggestion's id and the writer's id (`data-au`), so a reader accepts or rejects a suggestion whole. Suggestions are stored with the document (DOCE-FORMAT); the comment thread a suggestion is discussed in is named by its `commentId`.

## DOCE-SUGGESTIONS-1 - Suggest mode

### DOCE-SUGGESTIONS-1.1 - Suggested insertions

`suggestTransaction(tr, state, { author })` shall rewrite a local change so the text it adds carries a suggested insertion by `author`. Text typed next to the same writer's suggested insertion shall join that suggestion, and the caret shall end after the inserted text. Text the writer types in their own suggested block, such as a paragraph they added with Enter, shall join that block's suggestion, so the block and its text are one suggestion with one thread. Text a pending split copied into its halves (DOCE-SUGGESTIONS-1.4) belongs to the suggestion it was copied from, and text typed beside it does not join that suggestion.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.2 - Suggested deletions

Text a change deletes shall stay in place as a suggested deletion, extending the same writer's adjacent deletion. Replacing text shall give one suggestion that deletes the old text and inserts the new after it. After a backward deletion the caret shall sit before the deleted text, and after a forward one after it.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.3 - A writer's own suggestions

Deleting text, or a whole block (DOCE-SUGGESTIONS-1.4), the same writer suggested inserting shall remove it outright; deleting another writer's suggested insertion shall suggest its deletion, as shall deleting the writer's inserted text that also holds another writer's suggestion, as a split's copy does.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.4 - Suggested blocks

Splitting a text block inside its text, as Enter does, shall keep the block as a suggested deletion and add its two halves after it as suggested insertions, the caret at the start of the second; splitting at its end or start shall suggest an empty block after or before it. The halves shall copy the block's text with the suggestions it holds, any writer's insertions and deletions, the split's insertion added beside them (`markBlocksCopied`), so those suggestions stay pending whichever way the split is decided and are decided once for the struck block and the halves: the copies share their suggestion's id. While the split is pending a copied suggestion is read, listed, placed and discussed where it is in the struck block, its copies left out (`copiedPieces`), and text a split copied keeps its own writer's credit when the split is accepted (DOCE-SUGGESTIONS-2.7). The writer's own suggested block, such as a half or a new paragraph, splits outright into two blocks of its suggestion, so one decision keeps or removes them together. A block suggested for deletion, and a block another writer suggested, shall take no split anywhere in them (DOCE-SUGGESTIONS-1.5), which would nest a suggestion inside the one that decides the block. Whatever order splits, joins and decisions come in, by one writer or several, deciding every suggestion leaves each word of the decided reading once. Whole blocks a change inserts shall be suggested insertions, and a block put in place of an empty text block, as a new block takes a blank line, shall be suggested after it, the empty block kept. Paragraphs, headings, figures, layout sections, equation blocks, linked code, and tables and code blocks with their caption (held by their `table_figure` or `code_figure`, which carries the suggestion and its writer) can be suggested blocks; a block's type and attributes the command sets on the new half are kept. A deletion that covers a whole figure, table, code block, equation block, linked code or layout section, its caption included, shall suggest deleting it as a block, an equation's and code's text, which takes no suggestion marks, with it, its text marked with the same suggestion, so accepting removes the whole object and rejecting keeps it; the writer's own suggested block goes outright. A deletion of a whole block in which no text takes the writer's deletion mark, which names the suggestion the block joins as theirs, as when the block has no text, or its text is all the writer's own suggested insertion or already suggested for deletion, and nothing else the deletion covers does either, cannot be suggested (DOCE-SUGGESTIONS-1.5). A table suggested whole keeps its suggestion on every part the pages split it into, and joined again on the whole table (DOCE-PAGINATION-1.4); text other writers suggest in its cells is theirs, and rows and columns added or removed in it, as any change of a table's structure, cannot be suggested (DOCE-SUGGESTIONS-1.5). Removing rows or columns is refused as a structural change. It must not become a suggestion to erase their text while leaving the grid in place.

Implementation: `src/engine/suggestions.ts`, `src/engine/suggested-blocks.ts`, `src/engine/suggested-objects.ts`, `src/engine/math-views.ts`, `src/model/schema/element-attributes.ts`, `src/model/schema/caption-nodes.ts`, `src/model/schema/caption-holder.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggested-blocks.test.ts`, `src/engine/suggested-blocks-sequences.test.ts`, `src/engine/suggested-tables.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/engine/math-views.test.ts`

### DOCE-SUGGESTIONS-1.5 - What suggest mode leaves alone

A change that does not edit content, a change a suggestion built or decided, a change outside the history, such as the pagination's, a system change (`markSystemChange`), and an undo or redo, which replays changes that were already suggestions, shall be returned as it is. A change a suggestion cannot record shall give null, and the editor shall not make it unsuggested but dispatch in its place a change that only records why (`markSuggestionRefused`), which the state keeps until the writer's next change of the document (`suggestionRefusalOf`, a reason and a count that tells a new refusal from the last) and the editor tells the writer (DOCE-EDITOR-7.8): splitting a list item or a block laid out across pages, splitting a block suggested for deletion or by another writer, and text typed in a block suggested for deletion, where the caret may still rest (DOCE-SUGGESTIONS-1.4, the reason `pending`), a join of blocks that cannot be suggested (DOCE-SUGGESTIONS-1.9), a change of structure around blocks, such as wrapping them in a list, nesting or lifting them, the insertion of a block that cannot be suggested, such as a list or a code block, a deletion that covers a whole figure, table, code block, equation block or layout section none of whose text would take the writer's mark, as an equation block or a code block with no caption selected alone (the reason `object`), a change of the formatting of a block that cannot be suggested (DOCE-SUGGESTIONS-4.2), and a formatting mark set on a node itself. A command that types text with its formatting, as a link typed at a caret (DOCE-OBJECTS-1.6), makes both in one step, so the suggestion records an insertion. A mark that is not formatting, such as a comment's highlight, is made as it is. A footnote inserted while suggesting is suggested by its marker, a suggested insertion like typed text; its entry, which follows its marker (DOCE-FOOTNOTES-1.3), is inserted as it is, and no number is set (DOCE-FOOTNOTES-2.2), so accepting the marker keeps the footnote and rejecting it removes the entry with it. The refusal to split a laid-out block part also applies at its end.

Implementation: `src/engine/suggestions.ts`, `src/engine/suggested-footnotes.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggested-blocks.test.ts`, `src/engine/suggestion-refusal.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`, `src/engine/suggested-footnotes.test.ts`, `src/engine/template-sync.test.ts`, `e2e/shared-room.spec.ts`

### DOCE-SUGGESTIONS-1.6 - Suggestions in canonical order

Suggest mode shall add suggested insertions and deletions in canonical order (DOCE-SCHEMA-5.1), so text that carries several suggestions of one kind, as concurrent edits can leave it, holds them by suggestion id.

Implementation: `src/engine/suggestions.ts`, `src/model/schema/mark-order.ts`
Verification: `src/model/schema/mark-order.test.ts`

### DOCE-SUGGESTIONS-1.7 - Replacing by deleting, then typing

Text typed beside the same writer's suggested deletion, as after Backspace or Delete, shall join that deletion's suggestion, so deleting then typing gives one replacement.

Implementation: `src/engine/suggestions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-1.8 - Editing beside a suggestion without suggesting

Text a writer adds without suggesting shall stay outside the suggestions beside it. The suggested insertion and deletion marks shall end at their text (`inclusive: false`), so text typed right after a suggestion takes neither. With the caret inside text a suggestion deletes, typing shall take the formatting there without the deletion (`typingMarks`, which the footnote plugin sets on the caret, keeping marks the writer chose), so accepting the deletion never removes it, and plain text pasted there takes the formatting marks alone (DOCE-EDITING-5.3). Text typed over a selection inside such text shall likewise take the formatting across the selection without the deletion (`keepCommentsTyped`, DOCE-COMMENTS-1.16). Text typed inside a suggested insertion joins it. While suggesting, typed text is the writer's own insertion as before (DOCE-SUGGESTIONS-1.1). A block suggested for deletion, such as the struck original of a pending split or join (DOCE-SUGGESTIONS-1.4), goes whole when its suggestion is accepted, so an edit inside it, typing, a deletion or a join that starts or ends in it, shall not be made directly: the editor dispatches in its place a change that records why (`keepStruckBlocks`, the reason `struck`), which it tells the writer (DOCE-EDITOR-7.8), and the caret may still rest there. Edits in the blocks suggested in its place, deleting the whole block, decisions, remote changes and an undo or redo are made as they are.

Implementation: `src/model/schema/marks.ts`, `src/engine/typing-marks.ts`, `src/engine/footnotes.ts`, `src/engine/clipboard-text.ts`, `src/engine/comment-typing.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/typing-marks.test.ts`, `src/engine/clipboard.test.ts`, `src/engine/comment-typing.test.ts`, `src/engine/struck-block-edits.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`

### DOCE-SUGGESTIONS-1.9 - Joining blocks while suggesting

Joining text blocks while suggesting, as Backspace at a block's start, Delete at its end, a deletion that runs from one block into another or text typed over such a selection do, shall keep the blocks as suggested deletions, whole, and add after them the block they join into as a suggested insertion of the same suggestion: the first block's type and attributes, with the text before the range, what was typed and the text after it, the caret where the blocks meet, after what was typed. Accepting the suggestion shall leave the joined block, which takes the first block's element id, writer and identity attributes (DOCE-SUGGESTIONS-2.2); rejecting it shall leave the blocks as they were. This is a split suggested the other way round (DOCE-SUGGESTIONS-1.4), so it is stored, read in a shared room and laid out as a split is. The writer's own suggested blocks join outright, and their own empty suggested block, as after Enter, goes outright when it is joined to another block. Joining the writer's own suggested block, such as their joined paragraph or a paragraph they added, with blocks that can be joined extends its suggestion: those blocks are struck under its id and the joined block takes the own block's place after them, so three or more paragraphs join as one suggestion; the writer's own blocks of different suggestions cannot be joined. A join shall be refused (DOCE-SUGGESTIONS-1.5) when the blocks are not siblings, as a list item and the paragraph after its list, when one of them is a suggested block already, other than the writer's own, or a part of a block laid out across pages, when the joined text does not fit the first block's type, when a block with text starts with text already suggested for deletion, since a shared room reads the writer of a block's deletion from its first deletion mark (DOCE-COLLAB-6.6), when no block holds text the join strikes, which would name the writer, and when a block it would strike holds another writer's pending suggestion, in the text it deletes, the text it copies or a block between, which accepting the join would remove unread (the reason `pending`). An empty block joined with blocks that have text, as Delete at the end of a paragraph before an empty one does, goes with them, named the writer's by their struck text; deleting an empty block alone, as Backspace after an empty line does, is refused. Objects, lists and quotes between the two text blocks go with them (DOCE-SUGGESTIONS-1.14). A deletion across blocks that are not siblings, which holds text or objects, is suggested as before, its blocks left apart.

Implementation: `src/engine/suggested-joins.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-decisions.ts`, `src/engine/suggestion-refusal.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/suggestion-refusal.test.ts`, `src/engine/suggested-join-objects.test.ts`, `src/collab/room-changes.test.ts`, `e2e/suggestions.spec.ts`

### DOCE-SUGGESTIONS-1.10 - Who suggests

The document editor's suggestions shall be by its `author`, and, with no `author`, by the reader its `comments` identity names, the same person the editor decides suggestions as (`editorSuggestionPolicy`); with neither, a suggestion names no writer.

Implementation: `src/components/document-editor/suggestion-policy.ts`, `src/components/document-editor/editor-body.tsx`, `src/components/document-editor/use-editor-layout.tsx`
Verification: `src/components/document-editor/suggestion-policy.test.tsx`

### DOCE-SUGGESTIONS-1.11 - Replacing whole blocks while suggesting

A change that puts closed text blocks in place of whole blocks of one parent, as Select All then Delete or typing does in each page's body, shall be suggested, not refused: the writer's own suggested text blocks go outright; the rest is suggested deleted as a deletion records it (DOCE-SUGGESTIONS-1.2), each text block whole, as a join deletes it (DOCE-SUGGESTIONS-1.9), when its text starts with that deletion, the text blocks of a list or a quote too, and a figure, table, code block, equation block or layout section as a block (DOCE-SUGGESTIONS-1.4); and the new text blocks, with what was typed, go before them as a suggested insertion of the same suggestion, the caret at the end of what was typed. Accepting leaves the new blocks, the lists and quotes it empties going with their text blocks (DOCE-SUGGESTIONS-1.13); rejecting leaves the document as it was. An empty text block, which no text names as the writer's deletion, keeps its place, and a deletion that cannot be suggested, such as a figure with no text that would name the writer, is refused with its own reason (DOCE-SUGGESTIONS-1.5). A shared room reads it as it reads a join (DOCE-COLLAB-6.6).

Implementation: `src/engine/suggested-replacement.ts`, `src/engine/suggestions.ts`
Verification: `src/engine/suggested-replacement.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/collab/room-change-guard-security.test.ts`

### DOCE-SUGGESTIONS-1.12 - Pasting paragraphs while suggesting

Pasting more than one paragraph into text while suggesting, as a paste or a cut and paste does, shall be suggested as a split is (DOCE-SUGGESTIONS-1.4), not refused: inside a block, or over a selection across sibling blocks, the blocks the paste touches are kept as suggested deletions, whole, and after them come the blocks the paste makes, as suggested insertions of one suggestion: the first block's text before the paste with the first pasted text, the pasted blocks between, and the last pasted text with the last block's text after the paste. The text they keep is copied with the suggestions it holds (`markBlocksCopied`) and its writers, as a split's halves keep them (`noteCopiedStep`), and the pasted text is the writer's insertion, marked as theirs. At the end of a block, the first pasted text joins it as a suggested insertion and the other pasted blocks follow it as suggested blocks; at its start, the last pasted text joins it and the others come before it. The writer's own suggested block takes the paste outright, the pasted blocks joining its suggestion. The caret ends after the pasted text. Accepting leaves the document as the paste made directly would; rejecting leaves it as it was. A shared room accepts the paste when its blocks copy every other writer's suggestion in the struck blocks, in order, with its marks (DOCE-COLLAB-7.2). A paste shall be refused (DOCE-SUGGESTIONS-1.5) when a pasted block cannot be suggested, as a list or a table, or the paragraphs cannot go where they are pasted, as in a caption (the reason `block`), when it would replace another writer's pending suggestion or lands in a paragraph that starts with text suggested for deletion (the reason `pending`), and where a split or a join cannot be suggested: across blocks that are not siblings, in a block suggested for deletion or by another writer, or in a block that starts with text suggested for deletion.

Implementation: `src/engine/suggested-paste.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-refusal.ts`, `src/collab/guard-splits.ts`
Verification: `src/engine/suggested-paste.test.ts`, `src/collab/guard-content.test.ts`

### DOCE-SUGGESTIONS-1.13 - Lists and quotes a decision empties

A decision that removes every text block of a list, a list item or a quote, as accepting a deletion of them all or rejecting their insertion does, shall remove the list, item or quote with them, as deleting it would, rather than leave it empty; its empty text blocks go with it. A list, item or quote that keeps any text block with text stays, and the blocks the decision removes leave it, as before. A shared room decides it the same way (DOCE-COLLAB-7.2).

Implementation: `src/engine/suggested-containers.ts`, `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggested-replacement.test.ts`, `src/engine/suggested-whole-blocks.test.ts`, `src/collab/guard-whole-blocks.test.ts`

### DOCE-SUGGESTIONS-1.14 - Joining across objects

A deletion, or text typed over a selection, that runs from one text block into a later sibling across figures, tables, code blocks, equation blocks, linked code, layout sections, lists, quotes or empty paragraphs, as a selection from the middle of one paragraph to the middle of another does, shall be suggested as a join is (DOCE-SUGGESTIONS-1.9), as Select All then Delete suggests the same blocks (DOCE-SUGGESTIONS-1.11): the two text blocks and every text block between are struck whole, each object between is suggested deleted as a block (DOCE-SUGGESTIONS-1.4), its caption's and cells' text struck, each text block of a list or a quote between is struck, and an empty paragraph between goes as a block; the joined block follows them as the insertion of the same suggestion. Accepting leaves the document as the deletion made directly would, the lists and quotes it empties going with their text blocks (DOCE-SUGGESTIONS-1.13); rejecting leaves it as it was. A shared room reads it as the writer's suggestion, the writer of a block with no deletion marks of its own, as an equation or an empty paragraph, read from its suggestion's marks (DOCE-COLLAB-6.6), and admits it and a decider's decision on it (DOCE-COLLAB-7.2). The join shall be refused (DOCE-SUGGESTIONS-1.5) when a block between is suggested already, other than the writer's own, or is a block that cannot be suggested, such as a page break.

Implementation: `src/engine/suggested-joins.ts`, `src/collab/room-change-walk.ts`
Verification: `src/engine/suggested-join-objects.test.ts`, `src/collab/guard-whole-blocks.test.ts`

### DOCE-SUGGESTIONS-1.15 - Editing another writer's pending suggestion

A writer who may both edit and decide, not suggesting, may change another writer's pending suggestion directly, as they could accept it and then edit its text: type inside it, which joins it (DOCE-SUGGESTIONS-1.8), delete part of it, format across it, type in text it formats and press Enter in it. The suggestion keeps its writer, a block it inserts keeps its writer when split (DOCE-EDITING-1.8), and a shared room admits the change (DOCE-COLLAB-7.2). A writer who may edit but not decide shall not make such a change, which the room would refuse and cut them off for: the editor dispatches in its place a change that records why (`keepOthersSuggestions`, the reason `othersSuggestion`), which it tells the writer (DOCE-EDITOR-7.8), and sends nothing. Text typed right beside the suggestion, outside it, the writer's own suggestions, decisions, remote changes and an undo or redo are made as they are. The editor reads both rights from its capabilities (`writerChange`, DOCUMENT-EDITOR `capabilities`). This is the chosen rule: keeping such changes to managers of proposals alone, and refusing them to every other writer, was considered and declined, since a writer who may decide could accept the suggestion and then edit its text anyway.

Implementation: `src/engine/others-suggestion-edits.ts`, `src/engine/writer-change.ts`, `src/engine/suggestion-refusal.ts`, `src/components/document-editor/use-editor-engine.ts`
Verification: `src/engine/others-suggestion-edits.test.ts`, `src/collab/guard-honest-writers.test.ts`, `src/components/document-editor/suggestion-refused-banner.test.tsx`

## DOCE-SUGGESTIONS-2 - Deciding suggestions

### DOCE-SUGGESTIONS-2.1 - One suggestion

`listSuggestions(doc)` shall give each suggestion in reading order with its id, writer, comment thread, range, inserted and deleted text, a line break between the text of different blocks. It shall read a document once and give the same frozen list for it again, since the margin, the panel and the editor ask for it many times on each change. `acceptSuggestion(id)` shall keep what the suggestion inserts and remove what it deletes; `rejectSuggestion(id)` the reverse. Other suggestions shall stay.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.2 - Every suggestion

`acceptAllSuggestions` and `rejectAllSuggestions` shall decide every suggestion, blocks included: accepting removes blocks suggested for deletion and keeps inserted ones, rejecting removes inserted blocks and keeps the others. `decideSuggestions(tr, decision, { ids })` shall do the same on a transaction. Accepting a split (DOCE-SUGGESTIONS-1.4) shall leave the element it split in its first half: that half takes the removed block's element id, writer and the host's identity attributes (DOCE-SCHEMA-2.3), so what refers to the element by id still finds it, and the second half is the new element, as after a split made directly (DOCE-EDITING-2.3).

Implementation: `src/engine/suggestion-decisions.ts`, `src/engine/suggested-split.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.3 - Stored suggestions

A suggestion's marks shall be stored with their id and writer, and read back unchanged.

Implementation: `src/model/schema/marks.ts`, `src/model/format/document-format.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.4 - Parts grouped by thread

A suggestion's parts discussed in the same comment thread (`commentId`) shall be one suggestion, whatever their ids, named by the first part's id. A part with no id of its own shall belong to its thread's suggestion, named by the thread's id, and parts of different threads shall stay apart. Deciding the suggestion shall decide every part. Grouping must support long discussions without consuming a call frame for every part.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.5 - The writer of an unattributed suggestion

`suggestionAuthor(suggestion, threadAuthor)` shall give the suggestion's writer, or, when it records none, the writer of the thread it is discussed in. `decideSuggestions` shall take the same fallback as its `threadAuthor` option.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.6 - The decision report

`decideSuggestions` shall return what it decided, or null when the document did not change: the decision, the suggestions decided, as they were before, and the other suggestions the decision removed, such as those inside a rejected insertion, each with the decided suggestion it depended on. The transaction shall carry the same report, read with `suggestionDecisionOf(tr)`, so a comment store records the decision on every path.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.7 - Accepted text keeps its writer

Accepting an insertion shall mark its text, where no contributor is named, as its writer's (the contributor mark), so authorship outlives the suggestion. Generated text, whose contributor names a session (an agent's, DOCE-AUTOMATION-1.2, or a taken completion's, DOCE-AUTOMATION-3.5), shall be credited to the person who accepts it (`decideSuggestions`' `decider`, the policy's `me` in `decideWithPolicy`, `decider` in `decideStoredSuggestions`), keeping its session, so it reads as theirs and as generated (decision: the accepting person, marked AI). A person's own suggestion keeps its writer whoever accepts it, and with no `decider` generated text stays its agent's. In a guarded room, accepting may leave a contributor as it is, name the suggester where none is named, or credit generated text to the writer who accepts it with its session, and nothing else (DOCE-COLLAB-7.2): the writer is the name the guard's `authorOf` gives, so the policy's `me` must be that same name, and a writer the host gives no author name passes no decider, since their accept of generated text with a credit is refused. An element's own author and session, who made a block an agent added, stay the agent's when the block is accepted; only the text's contributor moves.

Implementation: `src/engine/suggestion-decisions.ts`, `src/engine/suggestion-policy.ts`, `src/document/stored-suggestions.ts`, `src/collab/guard-marks.ts`
Verification: `src/engine/suggestions.test.ts`, `src/engine/accepted-credit.test.ts`, `src/collab/room-change-guard-security.test.ts`, `e2e/session-room.spec.ts`

### DOCE-SUGGESTIONS-2.8 - One decide policy

`suggestionPermissions(suggestion, policy)` shall say whether the reader may accept a suggestion and reject it: a reader who may decide (`canDecide`) may do both unless the policy's `decide` narrows it, which is asked for a reader the policy does not name too (`me` null), and a writer may withdraw (reject) their own suggestion while `canWithdraw`, even while suggesting; an unattributed suggestion is its thread's writer's (DOCE-SUGGESTIONS-2.5). `decideWithPolicy(policy, decision, ids)` shall decide only the suggestions the policy allows, and fail when it allows none. It shall also fail when a decision would take with it another suggestion the policy does not let the reader decide so, as withdrawing a table takes the text another writer suggested in its cells, which a shared room would refuse (DOCE-COLLAB-7.2).

Implementation: `src/engine/suggestion-policy.ts`
Verification: `src/engine/suggestion-policy.test.ts`, `src/engine/suggested-tables.test.ts`

### DOCE-SUGGESTIONS-2.9 - Text two writers suggested alike

Text two writers suggested deleting alike, or inserting alike, as a shared room merges two writers' deletion of the same words, carries two suggestions of one kind. Deciding them shall remove the text once and no text beside it: accepting both deletions, or rejecting both insertions, in one paragraph or across blocks. Accepting one of the deletions, or rejecting one of the insertions, shall remove the text and report the other as a dependent (DOCE-SUGGESTIONS-2.6); deciding one the other way shall leave the other pending. Accepting both insertions shall credit the text to the first one's writer (DOCE-SUGGESTIONS-2.7). Text a pending split copied into its halves (DOCE-SUGGESTIONS-1.4) carries the split's insertion beside the suggestion it copies: accepting the split's insertion credits no one while another insertion stays on the text, and accepting both credits the copied suggestion's writer, whatever the order.

Implementation: `src/engine/suggestion-decisions.ts`
Verification: `src/engine/suggestions.test.ts`

### DOCE-SUGGESTIONS-2.10 - One suggestion decided twice at once

Whatever two readers do to one suggestion at the same moment, each deciding it as they see it pending before the other's decision reaches them, as two readers in a shared room do while offline or on a slow connection, everyone shall end with exactly its accepted form or exactly its rejected form, each word once. The same decision made twice leaves that decision's form. An acceptance and a rejection of an insertion leave the text out, and of a deletion leave the text out too. An acceptance and a rejection of a suggested split or join (DOCE-SUGGESTIONS-1.4, DOCE-SUGGESTIONS-1.9) leave its accepted form.

A split's halves and a join's joined block copy the blocks they replace, and a shared room cannot move text from one block to another, so the two decisions cannot be sent in a way that keeps both forms whole: an acceptance and a rejection of a split each delete the copy of the second half the other keeps, and two acceptances of a join each add the joined text. The editor of each reader that decides a split or join remembers its two forms, for the last sixteen it decided, while the editor stays open. When a change from elsewhere leaves a split's later halves gone, their text not at the end of its first block, after the change deleted those halves or cut exactly the second half's text from the first block, the editor puts the halves back after the first block, as the change found them or, where it never had them, as accepting leaves them. When a change from elsewhere adds a joined block's text a second time to the joined block it accepted, the editor removes the second copy. Both editors that decided may repair at once: two halves put back alike are one too many, and each editor removes the later one, so every editor makes the same change. In a guarded room the second half put back is refused as a second holder of its element id (DOCE-COLLAB-7.5), and its writer reloads the room's document (DOCE-SESSION-3.11), which holds the accepted form. A reader who deletes a whole second half while the editor of a reader who accepted it remembers it sees it put back once, the change that cannot be told from a rejection made at the same moment.

Implementation: `src/engine/decision-repair.ts`, `src/engine/decided-blocks.ts`
Verification: `src/engine/decision-repair.test.ts`

### DOCE-SUGGESTIONS-2.11 - Typing in an insertion as it is rejected

Text a writer types into their own pending insertion while another reader rejects it, before either change reaches the other, shall stay the writer's pending insertion, the rest of the insertion rejected. A shared room keeps an insertion's formatting at its two ends, which the rejection deletes with the text, so the typed text arrives with no formatting: the writer's editor, which finds text it held as part of its own insertion left plain by a change that deleted some of that insertion, marks it as that insertion again. Text typed inside an insertion another reader accepts at the same moment is accepted with it. A change that brings back every character of the insertion's text unmarked and in order, in however many runs and with whatever other writers typed between them, is an acceptance and is never marked again: a writer who only receives another reader's decision on their insertion, or on a suggestion beside it, sends nothing back for it. The same words typed plain by another writer as a rejection lands stay plain. In a guarded room the room reads a suggest-only writer's typed text without its formatting before their editor marks it again, and answers it as a conflict (DOCE-COLLAB-7.4): the writer stays connected, reloads, and the session writes the text again as a new pending insertion of theirs (DOCE-SESSION-3.11), so the outcome is the same text pending as theirs.

Implementation: `src/engine/kept-typing.ts`, `src/session/room-refused-typing.ts`
Verification: `src/engine/kept-typing.test.ts`, `src/collab/guard-decided-insertion.test.ts`, `src/session/room-refused-typing.test.ts`

## DOCE-SUGGESTIONS-3 - Suggesting in the editor

### DOCE-SUGGESTIONS-3.1 - Suggesting

The document editor shall, while `editable` and `suggesting`, rewrite each local change as a suggestion by its `author`, marking its root `data-suggesting`, so typed text shows as an insertion and deleted text stays, struck, attributed to the writer.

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

## DOCE-SUGGESTIONS-4 - Tracked formatting

Formatting changes made while suggesting are tracked as suggestions (D20): the new formatting shows at once, and the suggestion records the formatting it replaced, so it is decided like text.

### DOCE-SUGGESTIONS-4.1 - Text formatting

While suggesting, a change that adds or removes a formatting mark (any mark but suggestions, comment highlights, contributors and references) shall be made, and each run it changed shall carry a format change mark (`format_change`) with the writer, a suggestion id, the mark types the writer changed (`changed`) and the run's formatting before the writer's first tracked change of them (`before`). A later change by the same writer that brings a type back to what was recorded shall drop it from the mark, and the mark once it names none. Accepting shall drop the mark; rejecting shall restore the recorded formatting of the types it changed and drop it. A mark without `changed`, as stored before writers' changes could stand beside each other, changes the types its `before` holds otherwise than the run, less those the run's other format changes name. `listSuggestions` shall name such a suggestion `formatted`.

Implementation: `src/engine/suggested-formatting.ts`, `src/engine/suggestions.ts`, `src/engine/suggestion-decisions.ts`, `src/model/schema/marks.ts`
Verification: `src/engine/suggested-formatting.test.ts`

### DOCE-SUGGESTIONS-4.2 - Block type and attributes

While suggesting, a change of a block's type or formatting attributes (any attribute but layout attributes and the identity attributes its type declares, DOCE-SCHEMA-2.3, which cover the suggestion attributes and a host's own) on a block that can be suggested (DOCE-SUGGESTIONS-1.4) shall be made and recorded in the block's `suggestionFormat`: the suggestion id, the writer, and the block's type and non-default attributes before the first tracked change. A change back shall clear it. Accepting shall clear it; rejecting shall restore the type and attributes and clear it, leaving the identity attributes as they are then. On a block that cannot be suggested, such as a code block or a table cell, a change of its type or formatting attributes shall give null (DOCE-SUGGESTIONS-1.5), while a change of its identity or layout attributes alone is made as it is.

Implementation: `src/engine/suggested-formatting.ts`, `src/model/schema/element-attributes.ts`
Verification: `src/engine/suggested-formatting.test.ts`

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

A writer's formatting suggestion shall never undo or take over another writer's: each writer's change of a run is a format change of their own, which stands beside the others or over them, and each is listed, carded, accepted and rejected by itself. While suggesting, a change of a type no other writer's format change on the run changes, such as italic over their suggested bold, is recorded beside theirs, its `before` the formatting as their suggestion leaves it. A change of a type another writer's format change changes, such as unbolding their suggested bold, is recorded over it: the writer's format change names the format changes it was recorded over (`over`), so the format changes of each type stand oldest to newest, and it records the formatting the newest left. Rejecting the newest format change of a type shall restore what it recorded; rejecting one under another shall leave the formatting as it is and have the one over it record what the rejected one recorded instead. Accepting a format change shall settle each type it changes, so the older format changes of that type no longer change it. A format change left changing a type to what it recorded shall drop the type, and one left changing none shall go, as unbolding another writer's suggested bold goes when that bold is rejected. Rejecting every suggestion shall leave each type as its oldest format change recorded it. A change shall give null with the reason `othersFormatting` (DOCE-SUGGESTIONS-1.5), which the editor tells the writer, when it changes a type the writer's own format change changes under another writer's, when another writer's format change on the run stands over the writer's own and changes one of its types, or when another writer's format change there names no types (DOCE-SUGGESTIONS-4.1); and a change of the type or formatting attributes of a block that holds another writer's block record (DOCE-SUGGESTIONS-4.2) shall give null with the same reason. A shared room's guard (DOCE-COLLAB-7.2) shall refuse, from a writer who may not edit, a change of a run's formatting that is neither the writer's own newest format change of the type, recording what was there, nor a decision the writer may make restoring what the newest one recorded; a change that removes, rewrites or re-attributes another writer's format change or block record other than as such a decision leaves it; and a change that leaves the format changes of a type without one order. It shall refuse a rewrite in place of another writer's format change other than as a decision the writer may make leaves it from a writer who may edit too, whose own formatting is otherwise made directly.

Implementation: `src/engine/suggested-formatting.ts`, `src/engine/format-change-marks.ts`, `src/engine/format-change-decisions.ts`, `src/engine/suggestion-refusal.ts`, `src/collab/guard-format-changes.ts`, `src/collab/guard-attributes.ts`, `src/model/schema/marks.ts`, `src/model/format/left-out.ts`
Verification: `src/engine/suggested-formatting.test.ts`, `src/collab/room-change-guard-security.test.ts`

## Hooks

| Hook                         | Kind      | Values                      | Description                                                |
| ---------------------------- | --------- | --------------------------- | ---------------------------------------------------------- |
| `data-suggesting`            | state     | `true`                      | On the editor while it takes suggestions.                  |
| `data-suggestion-split-kind` | attribute | `insertion`, `deletion`     | On a block a suggestion inserts or deletes.                |
| `data-format-change`         | attribute | the replaced marks, as JSON | On text whose formatting a suggestion changed.             |
| `data-format-changed`        | attribute | the changed types, as JSON  | On the same text: the mark types that suggestion changed.  |
| `data-format-over`           | attribute | suggestion ids, as JSON     | On the same text: the format changes it was recorded over. |
| `data-suggestion-format`     | attribute | the block's record, as JSON | On a block whose type or attributes a suggestion changed.  |
