# Document editor reliability review · Round 3

**56 proposals** · 10 critical · 32 high · 14 medium

Two people delete the last two columns while a third adds a column with text. In four of six delivery orders, the entire table disappears for all three writers and for a reader who joins later. Replacing just the table repair with the implementation from before PR #834 preserves the new text in all six orders, but leaves an invalid table when nobody adds a column.

The companion dependency update moves UI Components from ef9e9fc to b84edb3. Hosts should use the same commit. The migration guide on the sync branch compares six changes to shared controls. All proposed editor changes below await approval. See the [dependency comparison](https://github.com/FlamboyantEngineer/document-editor/blob/codex/editor-review-round-3/docs/MIGRATION.md#moving-from-ef9e9fc-to-b84edb3) and [round two](https://github.com/FlamboyantEngineer/document-editor/blob/a8b40cc35ca4ba55127ecf4d142caf016537be1f/docs/reviews/2026-12-12/review-round-2.md) for the previous proposals.

[Interactive review and diagnostics](document-editor-review-round-3.html). Choose **Download raw file** on GitHub and open the HTML locally. Search by ID, filter the findings and copy decisions into chat. You can also reply with the IDs directly. Each proposed outcome below is an acceptance criterion.

## Recommended order

- **Preserve shared work.** [R35](#r35) · [R36](#r36) · [R37](#r37) · [R40](#r40) · [R42](#r42) — Keep the empty-table repair, protect edits in merged cells and check the saved file after Undo or Restore.

- **Make pagination predictable.** [P17](#p17) · [P18](#p18) · [P19](#p19) · [P20](#p20) — Check the same document after a live edit and a fresh open. Type at a page boundary and inspect the resulting text.

- **Prevent unintended writes.** [H7](#h7) · [H8](#h8) · [U27](#u27) · [U21](#u21) · [U22](#u22) — Keep the template identity fixed during creation. Protect changes while switching templates and apply keyboard commands to the intended text.

- **Check published content.** [F21](#f21) · [F22](#f22) · [F23](#f23) · [F25](#f25) — Keep deleted headers out of print and avoid misleading footnotes, citations and approvals.

## Evidence

The shared-editing tests check the intended result as well as agreement. In 66 cases the writers, guards and late readers agreed. In 30 of those cases the result still failed the content or Undo check. The session probes cover 12 scenarios. The comment probes found the same 13 differences and two passing controls on all three UI commits. These case counts describe the diagnostic fixtures. They do not estimate real-world frequency. T10 and T11 come from source review.

With bddbbf3, releasing a controlled side panel width of 340 px without a persistence key reverted to 300 px. With b84edb3 it stayed at 340 px. Two quick upward wheel steps on the status zoom from 100% previously requested 125% twice. They now request 125% and 150%. Both changes were verified in the editor.

Critical findings can lose or misplace work, expose hidden text or misrepresent an approval. High priority covers correctness, recovery and interaction failures. Medium priority covers narrower integration and usability issues or repeated work.

Reviewed [document-editor 4ad6b59f](https://github.com/FlamboyantEngineer/document-editor/commit/4ad6b59fc646dccccd3ced6e65986f1be0994c52) and [UI Components b84edb32](https://github.com/FlamboyantEngineer/ui-components/commit/b84edb32be8d39ace93efbcc3ebab1b5ff34bc43). Tests used synthetic English documents on Linux with Node 24.22.1, npm 11.9.0 and Chromium 156.0.8078.79. The room and store fixtures run locally. Word comparisons inspect generated XML and reimport. Production networks, desktop Word and cross-platform font differences were outside this round.

The keyboard and clipboard lab results matched on ef9e9fc and bddbbf3 after excluding generated IDs. With b84edb3 we repeated the pagination, room, history, comment, file, workspace and model checks. All seven pagination observations and the same 30 room failures reproduced. We repeated the 66 shared-editing cases after PR #836 on document-editor 4ded1f09 with UI Components b84edb3. Every recorded result matched the earlier run, including all six R35 delivery orders. Source links point to the original reviewed editor revision. Download the ZIP from the HTML report and follow REPRODUCE.md in a disposable checkout.

[Pagination](#pagination) · [Rooms and history](#rooms-and-history) · [Editing and review](#editing-and-review) · [Files and templates](#files-and-templates) · [Host integration](#host-integration) · [Performance and cleanup](#performance-and-cleanup)

## Pagination

Compare the live editor with a fresh layout, verify what fits, and check the document position that receives a real click.

[P17](#p17) · [P18](#p18) · [P19](#p19) · [P20](#p20) · [P21](#p21) · [P22](#p22) · [P23](#p23)

### P17

**Keep typing on the blank page the writer clicked** · High · Chromium

**Before**

Put two consecutive page breaks between “First page” and “Last page”. Click the blank middle sheet and type TEST. Chromium changed the source to “First pageTEST” on sheet one. With a header, the same click selected “Annual report” in the header and the body received nothing.

**Proposed**

Keep the caret search inside the clicked body. On a sheet containing only a manual break, insert a paragraph immediately before that break when editing is allowed. Typing should produce “First page”, “TEST”, “Last page” on three sheets.

The marker makes the body look nonempty. The backward search then crosses a page or region boundary. An editable click on this kind of blank sheet would create a real paragraph, with the same history and permissions as filling an empty body.

**Check**

Click and type with and without a header or footer. Check two consecutive breaks survive, the middle body receives the text, undo restores the original source and read-only or locked bodies stay unchanged.

[src/pagination/page-caret.ts:51-68](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/page-caret.ts#L51-L68) · [src/pagination/projection-input-plugin.ts:39-43](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-input-plugin.ts#L39-L43) · [DOCE-PAGINATION-7.21](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L602) · [Top](#recommended-order)

### P18

**Place clicks between paragraphs near the pointer** · High · Chromium

**Before**

On a page with 20 short paragraphs, click 4 px below paragraph one in its 8 px gap. Type TEST. The source and display both append TEST to paragraph twenty. Clicking below the last paragraph produces exactly the same edit.

**Proposed**

Check that the pointer is actually below the final visible block before applying the end-of-page shortcut. Within a gap, use the nearest editable line. Here the caret should be at the end of paragraph one or start of paragraph two.

Both positions target the page body element. The handler ignores the pointer height, prevents the browser selection and jumps to the last text. This changes ordinary and Shift clicks in gaps. Keep the shortcut in the unused area below the last block.

**Check**

Click around both sides of an interior gap and below the final paragraph, then type and undo. Check Shift selection and a page ending in a table, where an earlier gap must not append a paragraph after the table.

[src/pagination/page-caret.ts:12-24](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/page-caret.ts#L12-L24) · [src/pagination/page-caret.ts:56-67](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/page-caret.ts#L56-L67) · [src/pagination/projection-input-plugin.ts:39-43](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-input-plugin.ts#L39-L43) · [DOCE-PAGINATION-7.21](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L602) · [Top](#recommended-order)

### P19

**Recheck a page break when typing moves a footnote marker** · High · Chromium

**Before**

On A4, place a five-line paragraph with one footnote between 34 short paragraphs and 32 more. Insert “independently ” before “reviewed”. The marker moves from line two to three, but the paragraph stays 90 px tall. The settled editor and its print HTML keep three pages. A fresh layout of the identical source takes two.

**Proposed**

Recheck whether the beginning of the edited paragraph now fits on the preceding page when a note can change the split. The first two lines should move there without the 31 px note. The two sheets then use 920 and 886 px of body text.

The typing shortcut compares whole-block height and sees an unsplit paragraph. It skips layout and declares the snapshot settled even when the lines carrying the citation changed. Numbering is unchanged. Keep the shortcut for edits known to preserve the split decision.

**Check**

Move the marker over a line boundary by typing and deleting, with both footnote numbering modes. Require the settled projection, a fresh view and print to agree. Check that only the page with the marker reserves its note.

[src/pagination/typing-probe.ts:107-118](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/typing-probe.ts#L107-L118) · [src/pagination/typing-probe.ts:204-213](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/typing-probe.ts#L204-L213) · [src/pagination/projection-session.ts:290-293](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-session.ts#L290-L293) · [src/pagination/layout-document.ts:184-213](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/layout-document.ts#L184-L213) · [DOCE-PAGINATION-5.17](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L370) · [DOCE-PAGINATION-2.7](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L117) · [DOCE-PAGINATION-7.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L441) · [Top](#recommended-order)

### P20

**Count the quote margins on each page of a checklist item** · High · Chromium

**Before**

Put “Check this”, a quote of 100 short paragraphs and “Signed” in one checklist item. Page two reports 928 px in a 930.52 px A4 body. Both the editor and layout print HTML draw 952 px, extending 21.48 px into the margin. Checked and clear items both fail. An ordinary bullet uses exactly 928 px.

**Proposed**

Measure the top and bottom margins of the visible children on each checklist fragment. With the current 12 px quote margins, move one quoted paragraph from the middle sheet to the next. The 35 remaining paragraphs and margins take 926 px.

The splitter carries the original item's outside spacing into every fragment. The middle fragment starts and ends with a quote whose margins stay inside the checklist's flex box. Keep ordinary lists, checkbox state and the one stored item intact.

**Check**

Compare reported and rendered heights of every fragment in editor and print, including unchecked items and a table beside a quote. Rejoin and check all paragraphs in order, preserving the checkbox and item ID.

[src/layout-engine/blocks/containers.ts:59-79](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/layout-engine/blocks/containers.ts#L59-L79) · [src/model/pagination/container-split.ts:232-268](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/pagination/container-split.ts#L232-L268) · [src/pagination/block-edges.ts:34-40](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/block-edges.ts#L34-L40) · [src/pagination/block-edges.ts:65-76](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/block-edges.ts#L65-L76) · [DOCE-PAGINATION-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L196) · [DOCE-PAGINATION-10.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L874) · [DOCE-PAGINATION-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L78) · [Top](#recommended-order)

### P21

**Stop repeating a table header taller than the sheet** · High · Engine probe

**Before**

Make a two-column A4 table with 50 short rows, the first 30 entirely header cells. The engine produces 20 overflowing pages, each 1,086 px in 930.52 px, and renders 620 rows. With all 50 marked as headers, it puts 1,751 px on one page even with repetition disabled.

**Proposed**

If the leading header group itself exceeds a full body, allow breaks at closed row boundaries within that group. Treat those styled rows as single occurrences. For this fixture, 26 and 24 rows fit in 911 and 841 px across two sheets. Keep normal headers repeating.

The split starts after every leading header row and repeats all of them before one body row at a time. This changes the rule forbidding breaks among oversized headers. Preserve header styling and cell types, merged spans and every original row when saving.

**Check**

Test both repeat settings, an entirely header-styled table, an ordinary one-row header and row spans near the boundary. Require original rows once, any copied headers identified explicitly, correct editing and no avoidable overflow.

[src/model/pagination/table-headers.ts:9-14](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/pagination/table-headers.ts#L9-L14) · [src/model/pagination/table-split.ts:55-70](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/pagination/table-split.ts#L55-L70) · [src/model/pagination/table-split.ts:80-97](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/pagination/table-split.ts#L80-L97) · [src/model/pagination/table-split.ts:159-165](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/pagination/table-split.ts#L159-L165) · [DOCE-PAGINATION-4.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L221) · [DOCE-LABS-4.4](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/LABS.md?plain=1#L281) · [Top](#recommended-order)

### P22

**Resize the intended column beneath a merged header** · High · Chromium

**Before**

In the public createProjectionView default, use a two-page table with three unsized columns and a header spanning the first two. Widen column two from 120 to 150 px. The resize plugin requests [0, 150] for the merged cell. The source receives [0, 0], and even the last row gets a zero in column one and no width in column two.

**Proposed**

Treat zero and an absent width as equivalent for untouched columns. Identify the actual changed grid column across the resize steps. Store [0, 150] in the merged header and 150 for column two in every body row.

The router compares only the first step. It mistakes the leading zero in a newly allocated width array for a resize. This affects apps using the default projection resizer. DocumentEditor disables that resizer and supplies its own.

**Check**

Drag a border in both fragments, with merged and unmerged headers, previously unset and explicit widths, then undo and reopen. Verify all target cells and every untouched column.

[src/pagination/projection-input.ts:222-238](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-input.ts#L222-L238) · [src/pagination/projection-input.ts:256-275](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-input.ts#L256-L275) · [src/pagination/projection-session.ts:362-367](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection-session.ts#L362-L367) · [src/components/document-editor/start-paging.ts:369-370](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/start-paging.ts#L369-L370) · [DOCE-PAGINATION-7.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L516) · [DOCE-FORMAT-1.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L74) · [Top](#recommended-order)

### P23

**Keep projected table widths consistent at different zoom levels** · Medium · Chromium

**Before**

Use the default createProjectionView resizer with three stored 120 px columns. Widen the middle one by 30 document pixels. At 50%, 100% and 200% CSS zoom the equivalent drags are 15, 30 and 60 screen pixels. The stored widths are 135, 150 and 180 px.

**Proposed**

Convert pointer movement to document units using the active scale and the measured column box. All three drags should store 150 px in column two on both pages. Leave adjacent 120 px columns alone.

The public projection installs the stock border plugin, which adds the screen delta directly. DocumentEditor already uses a separate scale-aware handler. Share its scale calculation while preserving the projection's resizeColumns opt-out and single-column behavior.

**Check**

Repeat the same drag at several scales and device pixel ratios. Compare canonical widths, the preview, a freshly opened copy and undo. Confirm a host supplying its own plugin handles the gesture once.

[src/pagination/projection.ts:108-112](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection.ts#L108-L112) · [src/pagination/projection.ts:284-285](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/pagination/projection.ts#L284-L285) · [src/engine/table-resize.ts:228-235](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/table-resize.ts#L228-L235) · [src/engine/table-resize.ts:250-252](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/table-resize.ts#L250-L252) · [src/components/document-editor/start-paging.ts:369-370](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/start-paging.ts#L369-L370) · [DOCE-PAGINATION-7.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L516) · [DOCE-PAGINATION-10.12](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L947) · [Top](#recommended-order)

## Rooms and history

Check the intended content with every writer, the room and a reader who joins later. Also test recovery, restoring history and changing templates.

[R35](#r35) · [R36](#r36) · [R37](#r37) · [R38](#r38) · [R39](#r39) · [R40](#r40) · [R41](#r41) · [R42](#r42) · [R43](#r43) · [R44](#r44) · [R45](#r45) · [R46](#r46) · [R47](#r47) · [R48](#r48)

### R35

**Keep a new column when two peers delete the last original columns** · Critical · Guarded writers

**Before**

A deletes column one and B deletes column two. C adds a third column containing “PEER”. With #834, the room, all three writers and a fresh reader lose the entire table in four of six delivery orders. Before #834 every order kept “PEER”.

**Proposed**

Keep an empty table and its wrapper out of layout and commands. Preserve the shared table identity until outstanding edits are accounted for. If a concurrent column arrives, show that column in the original table with its caption. Leave a genuinely empty table out of the saved document.

A writer who has deleted one column immediately deletes the whole table on seeing the other deletion. That repair also removes a new column the writer has yet to receive. Both guards admit every update.

**Check**

Replay ABC, BAC, ACB and BCA alongside CAB and CBA. Each must retain just the new column and “PEER”. Keep the empty table out of view when no one adds a column, and verify reconnection and Undo.

[src/collab/shape-repair.ts:40-65](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/shape-repair.ts#L40-L65) · [src/collab/shape-repair.ts:68-88](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/shape-repair.ts#L68-L88) · [src/collab/shape-repair.ts:106-117](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/shape-repair.ts#L106-L117) · [src/collab/sync-observer.ts:39-56](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/sync-observer.ts#L39-L56) · [src/collab/sync-observer.ts:65-72](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/sync-observer.ts#L65-L72) · [DOCE-COLLAB-4.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L207) · [DOCE-TABLES-1.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TABLES.md?plain=1#L60) · [Top](#recommended-order)

### R36

**Preserve text from every cell involved in a merge** · Critical · Guarded writers

**Before**

Merge the first two cells as a peer types a star in the second. Both orders discard the star. If the peer instead merges that second cell with the cell below it, the lower cell’s original text disappears, although neither writer deleted any words.

**Proposed**

Keep each source cell’s content attached to its shared identity through a merge. Resolve intersecting spans without dropping any source text. If the merge cannot be represented safely, report a conflict before losing content.

The row update deletes a cell missing from the result and writes its earlier text into the retained cell. A concurrent change to the absorbed cell loses its target. A gap can then read as an empty cell.

**Check**

Check horizontal and vertical merges, intersecting merges and typing in the retained cell. Require every original word and the new star exactly once across both orders, including in a fresh reader.

[src/components/document-editor/table-actions.ts:229-230](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/table-actions.ts#L229-L230) · [src/collab/table-diff.ts:220-241](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/table-diff.ts#L220-L241) · [src/collab/table-read.ts:242-269](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/table-read.ts#L242-L269) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L194) · [DOCE-TABLES-1.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TABLES.md?plain=1#L60) · [Top](#recommended-order)

### R37

**Restore overlapping deletions only once across two writers’ Undo actions** · Critical · Guarded writers

**Before**

Both writers delete the same “b” in “abcde”. After each presses Undo once, the room holds “abbcde”. Deleting “bc” and “cd” instead yields “abccde”. Concurrent replacements of the same letter also duplicate the original when undone.

**Proposed**

Track which original shared characters each writer removed and which have already been restored. Restore only the missing part of an overlap. Leave distinct characters and independent identical inserts intact.

Ordinary text deletions use the shared history manager. Both histories can restore the same original character. Testing equality of strings would also collapse legitimate repeated letters.

**Check**

Run both delivery orders and alternate who undoes first. Require “abcde” after both undos. Two independent insertions of “X” must give “aXXbcde”, then “aXbcde”, then “abcde”. Check disjoint deletions and Redo.

[src/collab/undo.ts:56-64](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo.ts#L56-L64) · [src/collab/undo.ts:80-85](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo.ts#L80-L85) · [src/collab/undo-inverse.ts:65-92](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo-inverse.ts#L65-L92) · [DOCE-COLLAB-6.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L297) · [DOCE-COLLAB-6.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L371) · [Top](#recommended-order)

### R38

**Delete the full selection across a queued paragraph split** · High · Guarded writers

**Before**

A splits “abcde” after “ab”. Deliver the update while B still sees the original paragraph. B deletes “bcd” and sees “ae”. After sync the two paragraphs read “ab” and “e”. Splitting after “abc” instead leaves “a” and “de”.

**Proposed**

Use the original character positions when only a paragraph boundary changed. Keep short spans supported by that identity. Check the full deletion against the mapped characters before accepting a partial edit.

The matching rule drops runs shorter than three characters unless they cover both whole blocks. A split can then make one end of the deletion disappear from the mapped range, even though the original text survives.

**Check**

Split at both positions in either client order. Expect “a” and “e” with delayed rendering and with both writers working independently. Check replacement, Undo and a peer insertion within the range.

[src/collab/kept-text.ts:155-191](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/kept-text.ts#L155-L191) · [src/collab/rebase.ts:151-168](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/rebase.ts#L151-L168) · [src/collab/rebase-flow.ts:338-368](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/rebase-flow.ts#L338-L368) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L194) · [DOCE-COLLAB-4.13](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L228) · [Top](#recommended-order)

### R39

**Retain both variable values when one refresh waits to appear** · High · Guarded writers

**Before**

A fills the missing document name with “Letter”. Deliver it while B’s view is paused, then have B fill only the missing owner with “Ada”. The committed name disappears. Reversing the two refreshes loses the owner.

**Proposed**

Compute the keys explicitly added, changed or removed against the writer’s starting values. Apply that difference to the current record before publishing it, preserving every other key.

A refresh sets the entire values record in one editor step. Replaying that old record treats a newly arrived value as a removal even though the room stores each key independently.

**Check**

Run both refresh directions and both client orders. Require “Letter” and “Ada” together, as already happens with isolated or fully synchronized writers. Verify explicit removals, changes to one key and Undo.

[src/engine/document-values.ts:95-98](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/document-values.ts#L95-L98) · [src/collab/rebase.ts:151-168](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/rebase.ts#L151-L168) · [src/collab/delta.ts:122-133](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/delta.ts#L122-L133) · [DOCE-COLLAB-6.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L345) · [DOCE-COLLAB-4.13](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L228) · [DOCE-PAGINATION-8.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/PAGINATION.md?plain=1#L723) · [Top](#recommended-order)

### R40

**Keep the citation when Undo protects a peer’s footnote text** · Critical · Guarded writers

**Before**

A inserts a footnote. After sync, B types “PEER” in its entry and syncs. A presses Undo and gets the kept-content notice. The marker vanishes. Both editors and a new reader retain an uncited entry, but writing the document drops “PEER”.

**Proposed**

Treat a new footnote’s marker and entry as one unit when undoing the insertion. If another writer has filled the entry, keep its citation too and consume the step with the kept-content notice.

Undo protects the entry and independently removes its marker. The stored format includes footnote text only at a citation, so an entry retained solely in the live room disappears on save.

**Check**

Verify both client orders, reader pages and a stored-file round trip. Require one marker and one entry with “PEER”. A peer edit confined to the body should still allow removing the empty footnote.

[src/collab/undo-inverse.ts:217-235](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo-inverse.ts#L217-L235) · [src/collab/undo-inverse.ts:319-355](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo-inverse.ts#L319-L355) · [src/model/format/document-format-write.ts:145-158](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-write.ts#L145-L158) · [src/model/format/document-format-write.ts:178-188](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-write.ts#L178-L188) · [DOCE-COLLAB-6.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L371) · [DOCE-FOOTNOTES-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FOOTNOTES.md?plain=1#L21) · [DOCE-FOOTNOTES-1.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FOOTNOTES.md?plain=1#L74) · [Top](#recommended-order)

### R41

**Stop Undo at a text edit another writer has replaced** · High · Guarded writers

**Before**

A makes two separate edits, “PRE” in the first paragraph and “ABC” in the second. B replaces all of “ABC” with “XYZ”. A presses Undo once. “XYZ” survives but “PRE” silently disappears, with no kept-content notice.

**Proposed**

When the most recent recorded text change has been fully superseded, stop at that item and report the kept change. Leave the previous edit available for a separate Undo.

A shared history reversal with no remaining change advances to the next item. The existing stop for a superseded move does not cover ordinary text. One command can therefore erase unrelated work.

**Check**

Try complete replacement and complete deletion in either client order. One Undo must leave “PRE” intact. When only “AB” is replaced, Undo should still remove the remaining “C”. Check that an unrelated peer edit allows ordinary Undo.

[src/collab/undo.ts:56-64](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo.ts#L56-L64) · [src/collab/undo.ts:67-93](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/collab/undo.ts#L67-L93) · [DOCE-COLLAB-6.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L297) · [DOCE-COLLAB-6.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L371) · [Top](#recommended-order)

### R42

**Restore the template and document as one change** · Critical · Session fixture

**Before**

Without a host restore service, try to restore “Archive” with template Memo over “Live” with no template. An editor filter rejects the body. Restore reports failure, yet a flush writes “Live” with Memo as revision 3. Even after a successful restore, Undo brings back “Live” with Memo still attached.

**Proposed**

Stage the template and content together. Publish both only on acceptance. One Undo or Redo should switch both. A rejected change should leave the original file and save state alone.

Hosts using the fallback path will stop receiving partial restores. Template validation and fixed sections still apply. Host-managed restores keep their existing route.

**Check**

Inspect the persisted file after rejection, acceptance, Undo and Redo. Include a change of parent template and one restoring to no template.

[src/session/version-restore.ts:18-43](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/version-restore.ts#L18-L43) · [src/session/versions.ts:295-304](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L295-L304) · [DOCE-VERSIONS-4.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L253) · [Top](#recommended-order)

### R43

**Confirm a restored version reached storage** · High · Session fixture

**Before**

Keep a store session open without change notifications. A peer changes paragraph two. Restore an archive changing paragraph one. The merge succeeds locally and Restore says it succeeded, but the store still has “Live / Peer Beta”. Immediately reopening shows that old content plus a recovery draft.

**Proposed**

Return success only after saving the merged restore. If the merge cannot be committed, retain the draft and report the pending save or conflict. Bound retries when peers keep editing.

The fallback awaits save and then reads the latest error. A clean merge clears that error while the session remains dirty. Callers using success to close or leave may now wait for another save.

**Check**

Open a second session immediately after Restore returns. It must see “Archive / Peer Beta” on success. Exercise a second racing save and an offline retry.

[src/session/version-restore.ts:37-43](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/version-restore.ts#L37-L43) · [src/session/store-saving.ts:146-151](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/store-saving.ts#L146-L151) · [src/session/store-saving.ts:177-190](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/store-saving.ts#L177-L190) · [DOCE-VERSIONS-4.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L253) · [Top](#recommended-order)

### R44

**Respect the history setting during loading and after it changes** · High · Session fixture

**Before**

With the initial history decision still pending, the versions controller loads two revisions. A subsequent denial leaves both listed. In a second test, switching history off during an open archive leaves its text, two list entries and both groups available even after refreshing.

**Proposed**

Wait for a positive history grant. When it ends, cancel pending requests, clear the archive, entries and groups, and safely resume the current document. A temporary service failure while still allowed can keep the previous list.

Hosts may see a later first request and an automatic exit from history. This is stale controller state with an in-memory adapter. Services must still enforce their own access checks.

**Check**

Delay the initial response, toggle history during list and comparison requests, then restore the grant. Check the archive, groups and subscription count.

[src/session/versions.ts:147-169](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L147-L169) · [src/session/versions.ts:203-226](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L203-L226) · [src/session/versions.ts:245-266](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L245-L266) · [DOCE-VERSIONS-4.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L221) · [DOCE-VERSIONS-4.7](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L275) · [Top](#recommended-order)

### R45

**Leave the live room on every visit to history** · High · Session fixture

**Before**

Open history, return during a brief connection failure, and use Retry. The next history view opens while the live session stays connected in edit mode. A host edit through that session reaches a new reader. The first visit correctly closed the connection.

**Proposed**

Let Retry and Resume finish the same transition. Entering history should always flush and leave the current connection before exposing the archive. Fail the switch if leaving cannot complete.

The separate history editor remains read-only. The affected surface is the live session a host still holds, including presence. Resuming a failed connection must reset the previous suspension state.

**Check**

Repeat the cycle twice. During every view check the socket, presence, mode and a second reader. After returning, require one live connection.

[src/session/room-pause.ts:73-99](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-pause.ts#L73-L99) · [src/session/room-pause.ts:101-119](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-pause.ts#L101-L119) · [src/session/room-session.ts:169-179](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-session.ts#L169-L179) · [src/session/versions.ts:203-212](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L203-L212) · [DOCE-SESSION-3.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SESSION.md?plain=1#L195) · [DOCE-VERSIONS-5.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L291) · [Top](#recommended-order)

### R46

**Keep refused edits separate through repeated reconnect attempts** · High · Session fixture

**Before**

A room refuses an edit. The first Retry correctly requests a clean connection but encounters an outage. Once editing is allowed again, a second Retry sends the previously refused draft. A new peer sees the text and the writer has no lastReload notice.

**Proposed**

Carry the clean-rejoin instruction and the writer’s recovery copy through temporary failures. Show the committed document and retain the previous text for an explicit recovery decision.

The retry path falls back to a normal first opening when the original connection is gone. The local reproduction restores editing rights before the second attempt. The issue is automatic publication of text the writer saw refused.

**Check**

Check the reconnect options, the recovery notice and a late reader after zero, one and two outages. Separately confirm that ordinary offline edits still resume.

[src/session/room-session.ts:151-179](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-session.ts#L151-L179) · [src/session/room-follow.ts:123-136](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-follow.ts#L123-L136) · [DOCE-SESSION-3.12](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SESSION.md?plain=1#L221) · [Top](#recommended-order)

### R47

**Preserve existing element IDs during version capture** · High · Session fixture

**Before**

Open two paragraphs without store notifications. A peer changes the first ID from a0000001 to b0000001. If only the second paragraph lacks an ID, Save Version accepts the stale first ID and writes it back. When both paragraphs have IDs the operation correctly reports a conflict before the host hook.

**Proposed**

Allow only IDs assigned during opening to differ. Compare every stored ID that already existed and reject a stale baseline before running the hook or creating a version.

Legacy documents can still acquire missing IDs. Stable IDs used by integrations and anchors will survive unrelated repairs. Some saves will now return a conflict.

**Check**

Repeat with missing IDs before and after the changed block, nested tables and new IDs only. Assert the stored ID, revision and hook calls.

[src/session/prepare-version.ts:16-45](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/prepare-version.ts#L16-L45) · [src/session/prepare-version.ts:54-63](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/prepare-version.ts#L54-L63) · [DOCE-VERSIONS-4.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L237) · [DOCE-SESSION-1.7](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SESSION.md?plain=1#L57) · [Top](#recommended-order)

### R48

**Retain local Undo when a peer changes just the template** · High · Session fixture

**Before**

Type “Mine ” and wait for the peer to see it. Undo is available. The peer picks a template that changes no body text. After the update, editing works again, yet Undo is unavailable and the typed words remain for both writers.

**Proposed**

Keep the writer’s history on a template-only update when the body is unchanged. Revalidate before undoing against changed locks or structure. Keep the peer’s template selected.

The pin update rebuilds the binding with a new undo plugin. This is separate from mapping an edit through a move. A genuine room reset can still require new history.

**Check**

Undo local text after the new template loads and verify the peer and a late join. Include a fixed cover and a lock change that makes the previous edit unavailable.

[src/session/room-session.ts:240-244](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-session.ts#L240-L244) · [src/session/room-reload.ts:158-172](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-reload.ts#L158-L172) · [src/session/room-binding.ts:263-273](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-binding.ts#L263-L273) · [DOCE-COLLAB-6.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COLLABORATION.md?plain=1#L297) · [DOCE-SESSION-3.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SESSION.md?plain=1#L154) · [Top](#recommended-order)

## Editing and review

Exercise actual selection, keyboard and clipboard commands, then vary the order of comment responses.

[U21](#u21) · [U22](#u22) · [U23](#u23) · [U24](#u24) · [U25](#u25) · [U26](#u26) · [U27](#u27) · [U28](#u28) · [U29](#u29) · [U30](#u30) · [U31](#u31) · [U32](#u32) · [U33](#u33) · [U34](#u34) · [U35](#u35) · [U36](#u36)

### U21

**Advance Replace past the change just suggested** · High · Chromium

**Before**

Type “cactus cactus cactus tail”, enable Suggesting with All markup and search for “cactus”. Click the single Replace button three times with “fern”. No markup then reads “fernfernfern cactus cactus tail”. Starting in No markup produces “fern fern fern tail”. A view probe reproduces the duplication in Original as well.

**Proposed**

Advance past the full suggested replacement, including its struck text, and process one new occurrence on each click. In the search pane, preserve the writer’s existing caret. Our pane probe moved it from inside “tail” to the first replacement.

Suggesting rebuilds the transaction and drops the search position used to advance it. Carry the search intent through the rewrite, calculating positions in the rewritten document. Keep struck matches available for review and skip already proposed replacements when stepping through edits. No new host API needed.

**Check**

Repeat with a shorter, longer and empty replacement in every reading. Include a replacement containing the query, forward wrapping and Undo. Verify the pane caret by its surrounding words.

[src/engine/search.ts:155-168](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/search.ts#L155-L168) · [src/engine/suggestions.ts:373-383](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/suggestions.ts#L373-L383) · [src/engine/search-state.ts:239-253](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/search-state.ts#L239-L253) · [src/components/document-editor/use-editor-engine.ts:55-62](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/use-editor-engine.ts#L55-L62) · [DOCE-SEARCH-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SEARCH.md?plain=1#L23) · [DOCE-SEARCH-1.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SEARCH.md?plain=1#L41) · [DOCE-SUGGESTIONS-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SUGGESTIONS.md?plain=1#L231) · [Top](#recommended-order)

### U22

**Decide the revision under the pointer** · High · Chromium

**Before**

In the full editor lab suggest “First ” before “The log”, then stop suggesting. Select from “First” into Grace’s existing replacement “each”. Right-click “First” and choose Accept suggestion. Grace’s every → each is accepted. The clicked insertion is still pending.

**Proposed**

Accept or reject only the revision on the clicked word. Keep the wider selection available to Copy and Comment. If no revision actually covers the clicked position, omit decision commands. A separate probe shows an unmarked gap between two pieces of a change reported as that revision.

The menu already computes a pointer target. Its decision entries instead use the selection head, and both lookups treat all text between the first and last pieces as changed. Resolve actual pieces before grouping, preserve permissions and revalidate the chosen ID on activation. Host context providers should get the same target.

**Check**

Test forward and backward selections across authors, unchanged gaps, a revision removed by another writer while the menu is open, and Shift+F10 at the caret. Assert the exact remaining pending IDs.

[src/components/document-editor/document-context-menu.tsx:62-68](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/document-context-menu.tsx#L62-L68) · [src/components/document-editor/document-context-menu.tsx:239-257](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/document-context-menu.tsx#L239-L257) · [src/components/document-editor/context-entries.ts:78-105](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/context-entries.ts#L78-L105) · [src/components/document-editor/context-entries.ts:245-246](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/context-entries.ts#L245-L246) · [src/components/document-editor/context-target.ts:147-159](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/context-target.ts#L147-L159) · [DOCE-EDITOR-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L109) · [DOCE-EDITOR-3.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L125) · [DOCE-EDITOR-3.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L146) · [DOCE-SUGGESTIONS-2.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SUGGESTIONS.md?plain=1#L150) · [Top](#recommended-order)

### U23

**Apply link actions to one complete link** · High · Chromium

**Before**

Select “manual or sheet” with separate links on the two words. Right-click “sheet”. Copy link address copies the address of “manual”, and Remove link removes both. In “datasheet”, select only “tashe” and use Remove link on the hover card. The first “da” and last “et” stay linked.

**Proposed**

Resolve a single link range from the pointer or card. Open and Copy should use that address. Edit and Remove should use that entire link range, preserving every other link and the underlying text. Keep the toolbar’s deliberate operation over a selection.

The menu reads the first selected link and edits every selected range. The card accepts a partial selection as if it covered the whole link. Use the existing linkRangeAt lookup and confirm the target before dispatch. Host link handlers would receive the clicked address.

**Check**

Cover adjacent links, nested bold text, a reversed selection and a partial selection. Test both menus in reading and editing modes, including a target modified while the dialog is open.

[src/components/document-editor/link-entries.ts:23-40](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/link-entries.ts#L23-L40) · [src/components/document-editor/element-entries.ts:265-272](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/element-entries.ts#L265-L272) · [src/components/document-editor/link-card.tsx:108-112](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/link-card.tsx#L108-L112) · [src/components/document-editor/link-card.tsx:134-151](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/link-card.tsx#L134-L151) · [src/engine/object-commands.ts:309-318](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/object-commands.ts#L309-L318) · [src/engine/object-commands.ts:333-351](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/object-commands.ts#L333-L351) · [DOCE-EDITOR-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L109) · [DOCE-EDITOR-3.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L160) · [DOCE-EDITOR-3.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L174) · [DOCE-EDITOR-4.33](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L417) · [Top](#recommended-order)

### U24

**Copy the displayed names and current field values** · High · Chromium

**Before**

Copy “Ask @Ana later” from the lab into plain text. It becomes “Ask later”. In a separate document Find sees “Ask @Ana about Unit 25” after the fixed field changes. Plain copy gives “Ask about Pump 7” and HTML still contains the earlier field value. A manual line break in “Rent” followed by “due” also vanishes from plain text, producing “Rentdue”.

**Proposed**

Copy “Ask @Ana about Unit 25”. Use the current field value for exported HTML while retaining its key and mention identity. Preserve manual line breaks in plain text and flatten them to spaces inside spreadsheet cells.

The plain serializer walks stored text and misses inline objects. Reuse the editor’s displayed value logic with clipboard-specific handling for breaks and empty fields. Hosts consuming copied text and HTML would receive the displayed values. Stored documents remain unchanged.

**Check**

Check one paragraph, multi-block selections and table cells in both layouts. Include a field explicitly cleared after a previous value, mentions, manual breaks, rich paste back into the editor and plain paste elsewhere.

[src/engine/clipboard-text.ts:70-74](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/clipboard-text.ts#L70-L74) · [src/engine/clipboard-text.ts:94-103](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/clipboard-text.ts#L94-L103) · [src/engine/clipboard-text.ts:125-135](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/clipboard-text.ts#L125-L135) · [src/engine/clipboard.ts:119-144](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/clipboard.ts#L119-L144) · [src/engine/search-text.ts:60-69](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/search-text.ts#L60-L69) · [DOCE-EDITING-5.4](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L283) · [DOCE-SEARCH-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SEARCH.md?plain=1#L48) · [Top](#recommended-order)

### U25

**Make the two Paste menu commands match their shortcuts** · Medium · Chromium

**Before**

Select “datasheet” and paste a plain web address. Ctrl+V keeps “datasheet” and links it. The menu’s Paste replaces the label with an unlinked URL. Inside bold “datasheet”, Ctrl+Shift+V inserts ordinary text while the menu’s Paste as plain text makes it bold.

**Proposed**

Both ordinary Paste routes should preserve the selected label and apply the address. Both unformatted routes should insert literal text with no inherited formatting. Keep the existing rejection when the selection or document has changed during the clipboard read.

The menu uses view.pasteText for both cases. It loses the clipboard text needed by the URL handler and skips the shortcut’s explicit unformatted mode. Pass the available clipboard formats through the same paste handlers and use pasteUnformattedText for the plain command. No new host API needed.

**Check**

Compare both routes with a URL, plain words and mixed HTML/text. Include an already linked selection, code, bold text, blocked clipboard access and a delayed read after a collaborator changes the document.

[src/components/document-editor/clipboard-entries.ts:41-53](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/clipboard-entries.ts#L41-L53) · [src/components/document-editor/clipboard-entries.ts:69-81](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/clipboard-entries.ts#L69-L81) · [src/components/document-editor/plain-paste.ts:37-44](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/plain-paste.ts#L37-L44) · [src/engine/clipboard-text.ts:148-170](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/clipboard-text.ts#L148-L170) · [src/engine/address-links.ts:135-145](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/address-links.ts#L135-L145) · [DOCE-EDITOR-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L118) · [DOCE-EDITING-5.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L276) · [DOCE-EDITING-5.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L303) · [DOCE-EDITING-6.7](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L361) · [Top](#recommended-order)

### U26

**Keep selection modifiers from opening web links** · Medium · Chromium

**Before**

In Reading mode, Shift-click or Alt-click a web link. Each click opens a new tab. Ctrl+Shift-click also opens one in Editing mode. The browser probe serves the destination locally and observes one new tab per modified click.

**Proposed**

Shift and Alt should always suppress link activation, even combined with Ctrl or Cmd. Preserve ordinary and middle clicks in Reading, Ctrl or Cmd clicks in Editing, and keyboard activation of a focused link.

Web links use a separate modifier check that omits Shift and Alt. Share the modifier rule with the other document links while retaining the documented middle-click behavior. Hosts would stop receiving unintended open requests from selection gestures.

**Check**

Exercise Shift, Alt, Ctrl or Cmd, combinations, primary and middle clicks and Enter in both modes. Count host callbacks and opened tabs and keep the original document in place.

[src/components/document-editor/editor-body.tsx:68-84](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/editor-body.tsx#L68-L84) · [src/utils/link-opening.ts:63-68](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/utils/link-opening.ts#L63-L68) · [src/engine/link-follow.ts:6-9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/link-follow.ts#L6-L9) · [DOCE-EDITOR-3.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L174) · [DOCE-HOST-1.27](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/HOST-ADAPTERS.md?plain=1#L221) · [Top](#recommended-order)

### U27

**Keep unselected text in its table cell when pressing Enter** · Critical · Chromium

**Before**

From the paragraph “FirstPart”, Shift-click inside the first cell “AlphaOne” so “rt” and “Alph” are selected. Press Enter. The cell is now blank and “aOne” is a body paragraph. Selecting from “LastPart” back into the last cell pulls the unselected “stPart” into the table. With an explicit text selection across opposite cells, the engine also collapses four cells into one.

**Proposed**

Delete the selected text in place as Delete already does, then insert the paragraph break at the start of that range. Keep the other text on its original side of the table boundary. If the break is invalid there, refuse the change as a whole.

Enter currently passes the entire selection to a block split that joins the two ends. Extend the existing handling for typing and Delete to Enter. This changes keyboard behavior without changing the format or host API.

**Check**

Select text across the first cell boundary in both directions and repeat at the last cell. Also test an explicit text selection across cells, separately from a rectangular cell selection. Check remaining text, table shape, cell IDs, caret and one-step Undo.

[src/engine/document-editing.ts:184-200](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/document-editing.ts#L184-L200) · [src/engine/editing-commands.ts:102-118](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/editing-commands.ts#L102-L118) · [src/engine/delete-in-place.ts:110-152](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/delete-in-place.ts#L110-L152) · [src/engine/delete-in-place.ts:165-187](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/delete-in-place.ts#L165-L187) · [DOCE-EDITING-2.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L88) · [DOCE-EDITING-2.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L147) · [Top](#recommended-order)

### U28

**Keep a completed checklist item checked when inserting above it** · High · Chromium

**Before**

Place the caret before the first letter of the checked task “Submit Report” and press Enter. The new blank item is checked. The task is now unchecked and has a different item ID. In a separate test, Enter at the end kept the task checked and added an unchecked item.

**Proposed**

At the start of a populated task, insert a fresh unchecked item before it. Keep the completion flag and original item ID with the existing task text. Keep the current behavior at the end.

The checklist split always assigns a new set of attributes to the right half. The identity helper also clears the left half’s identity at the start of a line. Both halves end up with new IDs. Hosts that track task IDs should see one added task.

**Check**

Split checked and unchecked items at the start, middle and end. Check the original item and paragraph IDs, box state, nested items, serialized result and Undo. Compare with a plain list item.

[src/engine/checklists.ts:131-137](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/checklists.ts#L131-L137) · [src/engine/split-identity.ts:29-41](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/split-identity.ts#L29-L41) · [src/engine/split-identity.ts:44-62](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/split-identity.ts#L44-L62) · [src/engine/document-editing.ts:185-196](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/document-editing.ts#L185-L196) · [DOCE-EDITING-2.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L88) · [DOCE-EDITING-7.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L386) · [Top](#recommended-order)

### U29

**Let Backspace remove the only empty bullet** · Medium · React or EditorView · jsdom

**Before**

Press Backspace twice in a document containing one empty bullet. The bullet remains and the item has had three different IDs. Between two paragraphs the empty numbered item also remains, but the caret jumps to the following paragraph. An empty nested bullet is recreated as well.

**Proposed**

Remove the list container when it loses its sole empty item. Leave a plain paragraph where the body needs one. In a nested list return to the parent item. Keep the existing behavior when another item remains.

Removing only the item makes the model fill the list with another item to satisfy its minimum size. Each visually ineffective key press can produce another stored change. Keep the current check that protects items holding content.

**Check**

Test bullet, numbered and checklist forms alone, between paragraphs and nested. Verify no replacement item or unintended numbering appears. Check the caret and Undo, plus the existing two-item control.

[src/engine/editing-commands.ts:33-52](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/editing-commands.ts#L33-L52) · [src/model/schema/core-nodes.ts:174-175](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/schema/core-nodes.ts#L174-L175) · [src/engine/document-editing.ts:198-205](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/document-editing.ts#L198-L205) · [DOCE-EDITING-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L81) · [Top](#recommended-order)

### U30

**Keep peer replies that arrive during a local save** · High · Chromium

**Before**

Post “Local response” and delay its acknowledgment. A second writer posts “Peer observation” on the same thread. After a successful acknowledgment the store has all three comments, but the card omits the peer’s reply. Refuse the local post instead and the peer’s saved reply is still missing.

**Proposed**

Reconcile the latest full report after outstanding writes settle. Keep the peer’s reply in both outcomes. A successful post appears once. A refused post keeps its own error and Retry.

The list drops each incoming version of a thread with a pending write. A late reply then replaces that thread with an older snapshot, or a refusal leaves the old copy untouched. A fresh listing only for ambiguous overlaps can recover the final state without requiring a new host API.

**Check**

Run interleave and snapshot. Check both cards against a fresh listing before another notification, including a peer deletion and two overlapping writes to one thread. Confirm pending rows clear independently.

[src/components/document-comments/comment-thread-list.ts:41-56](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-list.ts#L41-L56) · [src/components/document-comments/comment-thread-list.ts:66-79](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-list.ts#L66-L79) · [src/components/document-comments/comment-thread-list.ts:116-146](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-list.ts#L116-L146) · [src/components/document-comments/use-comment-threads.ts:165-177](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-comment-threads.ts#L165-L177) · [DOCE-COMMENTS-2.14](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L212) · [DOCE-COMMENTS-2.15](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L219) · [DOCE-COMMENTS-2.16](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L228) · [Top](#recommended-order)

### U31

**Wait for existing suggestion discussions before creating another** · High · Chromium

**Before**

One suggestion already has a discussion, “Discuss epsilon”, known only to the store. Hold the first listing past the automatic creation delay. The editor creates a second empty thread, links it to the suggestion and hides the original discussion. In a separate run, accepting before the list arrives removes the suggestion but leaves the discussion open.

**Proposed**

Wait for a successful report from the current store before deciding a discussion is missing. If a decision comes first, match it to the original discussion once listed and record it exactly once. Keep edits responsive while waiting.

The planner checks listing readiness only for recreating a known id. The decision handler looks up the thread once and drops the report if the marks and current list do not identify it. Hosts may see fewer duplicate creates and a delayed decision write.

**Check**

Compare fast-list and slow-list, then run slow-decision. Require one discussion with its original entries. Cover failed listings, a subscription arriving first, Undo before the result and switching documents while waiting.

[src/components/document-comments/use-suggestion-threads.ts:76-88](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-suggestion-threads.ts#L76-L88) · [src/components/document-comments/use-suggestion-threads.ts:129-146](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-suggestion-threads.ts#L129-L146) · [src/components/document-comments/use-suggestion-threads.ts:201-229](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-suggestion-threads.ts#L201-L229) · [src/components/document-comments/use-decision-records.ts:28-55](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-decision-records.ts#L28-L55) · [src/components/document-comments/suggestion-thread-lookup.ts:36-44](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/suggestion-thread-lookup.ts#L36-L44) · [DOCE-COMMENTS-2.19](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L249) · [DOCE-COMMENTS-2.21](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L263) · [DOCE-COMMENTS-2.41](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L405) · [Top](#recommended-order)

### U32

**Keep suggestion decisions in step with Undo and Redo** · High · Chromium

**Before**

Accept a suggestion and undo before the store responds. The text again shows a suggestion, yet its discussion says accepted and resolved. Reverse the timing by redoing while the store takes the decision back. The accepted suggestion is gone while its discussion stays open. A store with only setState also leaves the original open thread resolved after Undo.

**Proposed**

Track each local decision immediately and apply any later Undo or Redo in order for the same discussion. After the last response the editor and store agree. Retain the original resolution details and honor later independent changes to the discussion.

Undo looks only for a decision the store has already returned. Redo drops its saved instruction if the earlier decision still appears in the last snapshot. These races can skip a necessary store call even if all requests succeed.

**Check**

Compare control with undo and redo. Repeat with rapid multiple toggles, an already resolved discussion, a refused decision and a store offering only setState. Verify no duplicate decision on another writer’s behalf.

[src/components/document-comments/use-decision-records.ts:47-69](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-decision-records.ts#L47-L69) · [src/components/document-comments/use-decision-records.ts:77-104](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-decision-records.ts#L77-L104) · [src/components/document-comments/use-decision-records.ts:118-128](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-decision-records.ts#L118-L128) · [src/components/document-comments/comment-thread-actions.ts:59-66](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-actions.ts#L59-L66) · [src/components/document-comments/comment-thread-actions.ts:90-94](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-actions.ts#L90-L94) · [DOCE-COMMENTS-2.19](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L249) · [DOCE-COMMENTS-2.42](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L412) · [DOCE-COMMENTS-2.46](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L440) · [Top](#recommended-order)

### U33

**Stop a previous comment store from resolving the current anchor** · High · Chromium

**Before**

Resolve a thread and keep its store response pending. Replace the store for the same document. Its open thread uses the same id and displays “A different discussion”. Release the old response. The replacement store still says open but the editor has now marked its anchor resolved.

**Proposed**

Allow the first store to finish its own change. Before applying an anchor update, verify that the document and store are still the ones that initiated the operation. Leave the replacement’s anchor open.

The thread list already ignores results from an old store, but the card’s continuation still runs a document command on the live view. The same pattern appears after Delete. An unrelated change can then be saved with the new document.

**Check**

Run replace. Check the new thread and its stored mark agree before and after the old request completes. Repeat with Delete, a different document id and a same-store success. Verify undo history stays unchanged.

[src/components/document-comments/comment-items.tsx:294-309](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-items.tsx#L294-L309) · [src/components/document-comments/comment-controls.ts:48-74](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-controls.ts#L48-L74) · [src/components/document-comments/comment-thread-list.ts:89-96](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-list.ts#L89-L96) · [src/components/document-comments/comment-thread-list.ts:133-145](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-list.ts#L133-L145) · [DOCE-COMMENTS-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L21) · [DOCE-COMMENTS-2.15](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L219) · [Top](#recommended-order)

### U34

**Apply current reply permissions to suggestion cards and retries** · High · Chromium

**Before**

A host denies replies with threadPermissions. A regular card hides Reply, but both suggestion cards offer it and the margin posts “Evidence”. In a second case, set canComment to false after a refused reply. The composer closes but Retry still submits and stores “Held reply”.

**Proposed**

Use the same per-thread reply permission for existing suggestion discussions, ordinary replies and retrying posts. Recheck it at submission. Hide store-changing reply actions when commenting is disabled, while preserving local error dismissal and separately authorized suggestion decisions.

SuggestionCard checks only canComment. Activity rows forward callbacks captured earlier without checking the reader’s current access. The host still enforces authorization. The change prevents the editor from offering and issuing writes the host UI explicitly disabled.

**Check**

Run policy, downgrade and readonly. Check margin and panel, then restore access. Confirm allowed replies work, failed reply text is retained and Retry uses the same id. Verify an independent decision-only role still sees its authorized actions.

[src/components/document-comments/suggestion-card.tsx:219-241](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/suggestion-card.tsx#L219-L241) · [src/components/document-comments/comment-cards.tsx:332-358](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-cards.tsx#L332-L358) · [src/components/document-comments/comment-activity-rows.ts:19-29](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-activity-rows.ts#L19-L29) · [src/components/document-comments/use-thread-activity.ts:66-86](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-thread-activity.ts#L66-L86) · [src/components/document-comments/use-thread-activity.ts:151-164](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-thread-activity.ts#L151-L164) · [DOCE-COMMENTS-2.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L149) · [DOCE-COMMENTS-2.17](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L235) · [DOCE-COMMENTS-2.22](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L270) · [Top](#recommended-order)

### U35

**Show the reply returned by a successful Retry** · Medium · Chromium

**Before**

Use a store without the optional subscription. Retry a failed assistant reply. The store returns success and the new thread contains “Finished reply.” The editor still shows “Assistant failed.” and offers another retry.

**Proposed**

Apply the thread returned by settleEntry to the shared list. Replace the failed row with the completed reply or the returned pending state. Remove a cancelled row when the store confirms cancellation.

The activity handler checks the response for errors and discards a successful thread. Other writes use the list’s change and settlement path. Reusing it lets hosts without push updates work and avoids repeated retry requests.

**Check**

Run settle. Check both the margin and panel after Retry and Cancel with and without subscription support. Refuse a retry once and check its error remains visible, then switch stores before completion and verify the new list is untouched.

[src/components/document-comments/use-thread-activity.ts:170-187](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-thread-activity.ts#L170-L187) · [src/components/document-comments/use-comment-threads.ts:159-177](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/use-comment-threads.ts#L159-L177) · [src/host/comment-adapters.ts:218-222](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/host/comment-adapters.ts#L218-L222) · [src/host/comment-adapters.ts:230-237](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/host/comment-adapters.ts#L230-L237) · [DOCE-COMMENTS-2.14](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L212) · [DOCE-COMMENTS-2.17](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L235) · [DOCE-HOST-1.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/HOST-ADAPTERS.md?plain=1#L70) · [Top](#recommended-order)

### U36

**Explain why the first reply to a suggestion was refused** · Medium · Chromium

**Before**

Reply “Evidence” to a suggestion with no existing discussion. The store refuses to start it with “Review closed.” The editor keeps the typed text but shows no explanation. No thread was created.

**Proposed**

Display the store’s message on the suggestion’s card, keep the text and let the reader submit it again. Clear the message on a new attempt and avoid adding a second error when a thread already exists.

The first reply calls create, whose ordinary composer handles its own refusal. The suggestion instead uses a reply composer that assumes an existing thread will show the error. Neither path displays this particular refusal.

**Check**

Run first. Verify the message and retained text in the margin and panel, then allow a second attempt. Expect one stored post on one discussion, no stale error and no duplicate activity row.

[src/components/document-comments/comment-items.tsx:242-252](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-items.tsx#L242-L252) · [src/components/document-comments/comment-thread-actions.ts:68-72](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-thread-actions.ts#L68-L72) · [src/components/document-comments/comment-cards.tsx:148-153](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/comment-cards.tsx#L148-L153) · [src/components/document-comments/suggestion-card.tsx:228-242](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-comments/suggestion-card.tsx#L228-L242) · [DOCE-COMMENTS-2.15](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L219) · [DOCE-COMMENTS-2.41](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/COMMENTS.md?plain=1#L405) · [Top](#recommended-order)

## Files and templates

Inspect final HTML, Word XML, reimported references, generated reports and new copies. Signed documents and required sections need explicit product decisions.

[F21](#f21) · [F22](#f22) · [F23](#f23) · [F24](#f24) · [F25](#f25) · [F26](#f26) · [F27](#f27) · [F28](#f28)

### F21

**Apply the chosen print reading to headers and footers** · Critical · Engine probe

**Before**

Give a section header a deleted “Old price” paragraph, a deleted obsolete.png figure and an inline deletion of “Cancelled”. Final static HTML contains the old paragraph and image, requests the asset and keeps “Cancelled” in data-page-header. Word exports only “New amount”. Accepting all stored suggestions reports no decisions.

**Proposed**

Resolve the effective header and footer before applying Final or Original. Render only the chosen content and omit the editable region JSON from published HTML. Include the document’s own region overrides in stored decisions while leaving shared templates untouched.

Regions currently appear after the body’s review pass. Hosts will see fewer image callbacks and more accepted IDs. Code reading editable header data from published HTML should use the stored file.

**Check**

Check inherited and overridden headers and footers in all three readings. Inspect the returned HTML, resolved assets and stored decisions. Keep the original file and template unchanged when rendering.

[src/document/print.ts:89-118](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/print.ts#L89-L118) · [src/model/schema/page-nodes.ts:44-55](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/schema/page-nodes.ts#L44-L55) · [src/model/templates/page-regions.ts:114-145](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/templates/page-regions.ts#L114-L145) · [src/document/stored-suggestions.ts:35-50](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-suggestions.ts#L35-L50) · [DOCE-EDITOR-6.16](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L599) · [DOCE-EDITOR-6.27](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L682) · [DOCE-FORMAT-9.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L500) · [Top](#recommended-order)

### F22

**Reject script results that would lose footnote text** · High · Engine probe

**Before**

Return “EU sales” with a footnote reading “EU revenue” from a report script. The run succeeds but the note is empty. If the same note ID already labels “US revenue” elsewhere, both notes now read “US revenue”.

**Proposed**

Reject unsupported footnotes in generated content before replacing any of that block’s previous output. Name the offending block and note in its failure message. Let the other valid scripts finish.

The fragment reader keeps markers and discards note bodies. The editor already disallows inserting notes here. Hosts returning notes will receive a failure instead of a successful report with incorrect citations.

**Check**

Run both stored and interactive scripts with a new ID and a reused ID. Check the old output and timestamp survive, the failure identifies the block, and an unrelated script succeeds.

[src/engine/script-output.ts:44-50](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/script-output.ts#L44-L50) · [src/model/format/document-format-convert.ts:38-48](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-convert.ts#L38-L48) · [src/document/scripts.ts:48-60](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/scripts.ts#L48-L60) · [src/document/scripts.ts:83-89](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/scripts.ts#L83-L89) · [DOCE-OBJECTS-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/OBJECTS.md?plain=1#L171) · [DOCE-OBJECTS-4.4](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/OBJECTS.md?plain=1#L185) · [DOCE-FOOTNOTES-1.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FOOTNOTES.md?plain=1#L14) · [Top](#recommended-order)

### F23

**Keep automatic citations in step with the exported reading** · High · Engine probe

**Before**

Create Intro and Terms, then cite “2. Terms”. Suggest deleting Intro. Word’s contents and Final HTML now number Terms 1 while the citation says 2. Even after accepting the deletion on the server, Markdown says “See 2. Terms” until a separate template refresh.

**Proposed**

Recalculate automatic internal references against the selected reading on a detached copy. For stored decisions and text exports, accept the resolved template and use the base rules only for base documents. Preserve hand-written links, external citations and the live editor’s pending suggestions.

Hosts can export immediately after acceptance without running replaceTemplate. Custom numbering needs the matching resolved template. Updated labels can change line breaks, and lost targets should retain their text with a broken-reference indication.

**Check**

Compare Word contents, printed heading numbers and the citation after accepting or rejecting a deletion or insertion. Cover a renamed heading, custom numbering and a deleted target. Verify export leaves live review state alone.

[src/document/stored-suggestions.ts:39-49](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-suggestions.ts#L39-L49) · [src/document/print.ts:91-114](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/print.ts#L91-L114) · [src/model/format/docx.ts:117-129](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/docx.ts#L117-L129) · [src/engine/references.ts:224-245](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/references.ts#L224-L245) · [DOCE-REFERENCES-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/REFERENCES.md?plain=1#L21) · [DOCE-FORMAT-9.8](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L500) · [DOCE-FORMAT-5.13](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L331) · [Top](#recommended-order)

### F24

**Keep generated links on the report section they cite** · High · Engine probe

**Before**

A script returns a heading named Target with ID c0000002, a fragment link and an automatic reference to it. The heading becomes 63942d9f while both links stay on c0000002. They go nowhere, or jump to an unrelated earlier heading that already has that ID.

**Proposed**

Build a mapping from returned element IDs to their generated IDs. Rewrite local links and references before comparing and saving output. A target in the same result takes precedence. Preserve references to other documents and destinations outside the result.

Script authors can use their own local IDs without predicting the editor’s hash. A runner that reuses a local ID to mean an unrelated document heading must disambiguate it.

**Check**

Check stored runs, preview and editor runs with and without an existing target. Click both links, inspect the saved marks and repeat the same run. The second run should make no change.

[src/engine/script-output.ts:107-121](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/script-output.ts#L107-L121) · [src/engine/script-output.ts:144-151](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/script-output.ts#L144-L151) · [src/document/scripts.ts:55-57](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/scripts.ts#L55-L57) · [src/document/scripts.ts:89](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/scripts.ts#L89) · [DOCE-OBJECTS-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/OBJECTS.md?plain=1#L171) · [DOCE-OBJECTS-4.4](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/OBJECTS.md?plain=1#L185) · [DOCE-EDITING-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L42) · [Top](#recommended-order)

### F25

**Make a new document start without inherited approvals** · Critical · Engine probe

**Before**

Copy a signed “Amount 10” report as Henry and change it to “Amount 25”. The new print shows Sam’s signature strokes, the original revision revA and “Approved by Sam”. Its script record also still lists Sam’s approval of revA.

**Proposed**

Clear signed content and approval records in a fresh copy. Remove an inline signature, and invalidate signed script output so its approval wording is regenerated for the new file. Offer an explicit historical-copy option to keep the exact signed rendering.

This is a proposed copy policy. The old strokes remain a drawing of the original signature, with no check that the new content was approved. Hosts that duplicate signed originals for archival purposes would choose the preservation option.

**Check**

Cover directly inserted signatures and script-generated signatures with host evidence. Check a fresh copy before any rerun, a later legitimate signing, an archival copy, and that the source retains its original signature.

[src/model/format/document-format-ids.ts:146-184](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-ids.ts#L146-L184) · [src/model/schema/inline-atom-nodes.ts:133-148](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/schema/inline-atom-nodes.ts#L133-L148) · [src/model/schema/script-nodes.ts:25-34](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/schema/script-nodes.ts#L25-L34) · [src/document/print-content.ts:51-64](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/print-content.ts#L51-L64) · [DOCE-EDITING-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L42) · [DOCE-EDITING-5.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L269) · [DOCE-OBJECTS-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/OBJECTS.md?plain=1#L141) · [Top](#recommended-order)

### F26

**Detach a document copy from the source discussion and contributor records** · High · Engine probe

**Before**

Copy as Joe. A pending insertion still points at source thread c99, which the copy lists as open. Jane’s old contributor mark and assistant session survive. A header keeps its previous author and ID, even when the body receives that same ID as new.

**Proposed**

Apply one fresh identity policy to the body and stored region overrides. Remove inherited contributor marks, assistant sessions and thread pointers. Keep the authors and substance of pending suggestions, without carrying the original discussion across.

Current copying removes comment marks and reassigns body elements only. Contributor lists, discussion counts and header IDs will change. Hosts intentionally migrating review history need to map discussions into the destination explicitly.

**Check**

Copy body text, reviewed text, notes and both page regions. Check no old thread is reported, Joe and the pending suggestion author remain, IDs are unique and linked targets still resolve. Leave the source intact.

[src/model/format/document-format-ids.ts:37-49](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-ids.ts#L37-L49) · [src/model/format/document-format-ids.ts:133-182](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/document-format-ids.ts#L133-L182) · [src/document/stored-elements.ts:173-193](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-elements.ts#L173-L193) · [src/document/stored-contributors.ts:39-60](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-contributors.ts#L39-L60) · [DOCE-EDITING-1.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L35) · [DOCE-EDITING-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/EDITING.md?plain=1#L42) · [DOCE-FORMAT-9.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L486) · [DOCE-FORMAT-9.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L514) · [Top](#recommended-order)

### F27

**Keep automatic references editable through Word** · Medium · Engine probe

**Before**

Send a document that cites “2. Terms” through Word export and import. It comes back as an ordinary link. Insert Summary at the start and explicitly refresh the template. The outline says “3. Terms” while the link still reads “2. Terms”.

**Proposed**

Write an automatic internal citation distinctly from a hand-written hyperlink, using a Word REF field to the bookmark with a clickable cached result. Restore the citation on import. Keep ordinary fragment links as links.

Word users can update a field and the editor can renumber it again. Field refresh may use Word’s own presentation, so preserve the current visible label in the saved result and check it in a word processor.

**Check**

Round-trip a heading reference, caption reference and a manual link to the same bookmark. Renumber and rename the targets. Check only automatic references update and missing targets retain useful text.

[src/model/format/docx/inline.ts:77-89](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/docx/inline.ts#L77-L89) · [src/import/docx/docx-inline.ts:290-299](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/import/docx/docx-inline.ts#L290-L299) · [src/import/docx/docx-fields.ts:65-78](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/import/docx/docx-fields.ts#L65-L78) · [DOCE-FORMAT-5.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L310) · [DOCE-IMPORT-2.11](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/IMPORT.md?plain=1#L106) · [DOCE-REFERENCES-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/REFERENCES.md?plain=1#L21) · [Top](#recommended-order)

### F28

**Offer a required-section check for the final reading** · Medium · Engine probe

**Before**

An empty paragraph fails the required Terms check. A deleted sentence, three spaces, an unset client field or a page break alone all pass, even though the final reading has no visible terms.

**Proposed**

Keep the existing structural check as the default. Add an opt-in final-reading check that resolves suggestions and values, ignores whitespace and layout breaks, and counts meaningful objects such as figures and equations.

This is an optional publishing rule. The documented check treats anything beyond empty paragraphs as content. Hosts that use it as a release gate could opt in without changing draft validation.

**Check**

Check all four empty examples, a real sentence, a resolved field, a figure and an equation. Preserve missing-section handling and the exemption for locked sections. Confirm existing two-argument calls are unchanged.

[src/document/stored-template.ts:39-40](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-template.ts#L39-L40) · [src/document/stored-template.ts:60-74](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/document/stored-template.ts#L60-L74) · [DOCE-FORMAT-9.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L479) · [DOCE-FORMAT-9.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/FORMAT.md?plain=1#L458) · [Top](#recommended-order)

## Host integration

Protect drafts, template identities and host callbacks while writes or route changes are pending.

[H6](#h6) · [H7](#h7) · [H8](#h8) · [H9](#h9) · [H10](#h10) · [H11](#h11) · [H12](#h12)

### H6

**Call the version snapshot method on its adapter** · Medium · Session fixture

**Before**

A class adapter can list versions and load a snapshot directly. Open and Restore both fail because the snapshot method loses its receiver. The same adapter works with bound methods.

**Proposed**

Call loadSnapshot through its adapter so a method can read its own fields. Keep the signal, version, error handling and content-only fallback unchanged.

Hosts can use class methods without manually binding this. A failed snapshot must still stop the operation.

**Check**

Exercise class, bound and plain function implementations, including a failed snapshot and an absent method. Verify the requested revision, cancellation and captured discussion.

[src/session/open-version.ts:15-29](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/open-version.ts#L15-L29) · [src/session/versions.ts:255-267](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L255-L267) · [src/session/versions.ts:295-304](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/versions.ts#L295-L304) · [DOCE-VERSIONS-5.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L321) · [DOCE-HOST-1.18](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/HOST-ADAPTERS.md?plain=1#L158) · [Top](#recommended-order)

### H7

**Lock the template ID during the first save** · Critical · React or EditorView · jsdom

**Before**

With an existing Memo at rev-1, create Letter and delay the first save. Change its Id from letter to memo before the response. The field locks to memo with Letter’s rev-1. Click Save again. The memory store replaces Memo at rev-2 with Letter’s settings. No conflict appears.

**Proposed**

Lock just the ID until creation settles. Keep unrelated edits as unsaved changes. Attach a returned revision only to its original store and template ID. On failure let the writer correct the ID.

Revision strings can repeat across templates. They are safe only together with the identity that owns them. A host with globally unique revisions may instead see a conflict today.

**Check**

Use the real Id field and buttons. Hold creation, edit the name and attempt an ID change, then release. The next save must update Letter only. Repeat after a failed create and a route change.

[src/components/template-editor/template-identity.tsx:105-133](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-editor/template-identity.tsx#L105-L133) · [src/components/template-workspace/workspace-parts.tsx:136-150](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-parts.tsx#L136-L150) · [src/components/template-workspace/workspace-requests.ts:60-71](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L60-L71) · [src/components/template-workspace/workspace-requests.ts:110-145](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L110-L145) · [src/components/template-workspace/workspace-requests.ts:181-188](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L181-L188) · [DOCE-TEMPLATE-EDITOR-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L190) · [DOCE-TEMPLATE-EDITOR-3.3](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L197) · [DOCE-TEMPLATE-EDITOR-3.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L239) · [Top](#recommended-order)

### H8

**Protect edits made while a different template loads** · Critical · React or EditorView · jsdom

**Before**

Change the host route from Memo to Letter. Hold the load after the unsaved changes check. Memo’s preview still accepts a header edit and the workspace marks it dirty. Release Letter. There is no second prompt, and reopening Memo shows the original file.

**Proposed**

Detect edits made after the initial check. Before replacing the outgoing draft, offer Save, Discard or Stay if it changed. Keep the old draft on cancellation or a failed save and put its ID back in the route.

The request checks whether a newer navigation started. That does not detect a newer edit on the same template. Hosts can keep showing the previous document while loading, with a second prompt only if necessary.

**Check**

Use a deferred load and a host preview. Exercise an edit made after the original prompt, uncommitted property text, a second route change, a failed load and a clean switch.

[src/components/template-workspace/use-workspace-controls.ts:37-72](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-workspace-controls.ts#L37-L72) · [src/components/template-workspace/use-template-workspace.ts:113-143](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-template-workspace.ts#L113-L143) · [src/components/template-workspace/workspace-parts.tsx:176-192](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-parts.tsx#L176-L192) · [DOCE-TEMPLATE-EDITOR-3.7](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L225) · [DOCE-TEMPLATE-EDITOR-3.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L239) · [DOCE-TEMPLATE-EDITOR-3.12](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L260) · [Top](#recommended-order)

### H9

**Compose preview edits against the current template** · High · React or EditorView · jsdom

**Before**

A custom preview clears both header and footer in the same action. Both callbacks read the same draft. Only the footer is set, while separate actions keep both. A callback retained from the editable preview can also change the hidden current draft while viewing history.

**Proposed**

Apply each region or section change to the latest draft. Invalidate callbacks from a preview that has closed or switched to a historical view. Preserve unrelated properties and inherited settings.

Host previews keep the same callback signatures. A host can submit several edits together and should obtain fresh callbacks when returning from history.

**Check**

Compare combined and separate header and footer actions, then mix a section and a region change. Hold an old callback through a version switch, invoke it and check the active version and returned draft.

[src/components/template-workspace/workspace-parts.tsx:176-192](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-parts.tsx#L176-L192) · [src/components/template-workspace/use-template-workspace.ts:268-283](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-template-workspace.ts#L268-L283) · [src/components/template-workspace/use-open-template.ts:37-54](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-open-template.ts#L37-L54) · [DOCE-TEMPLATE-EDITOR-3.6](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L218) · [DOCE-TEMPLATE-EDITOR-3.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L239) · [Top](#recommended-order)

### H10

**Keep a missing template revision from opening as editable current content** · High · React or EditorView · jsdom

**Before**

Request Memo at revision “missing”. The workspace announces a null revision and exposes the current template with editing callbacks and no alert. The version lookup treats no match as a request to return to Current.

**Proposed**

Show that the revision is unavailable. Keep the previous view when possible. On first open, offer an explicit action to open Current and withhold editing until the reader chooses it. Wait for a requested historical version before enabling live edits.

Hosts that rely on an automatic fallback will need to handle unavailable revisions explicitly. An intentional null revision still returns to Current.

**Check**

Start on a stale route and try a missing revision from an existing historical view. Test missing versions service, delayed lookup and an explicit Current action. Verify callbacks, banners and write availability.

[src/components/template-workspace/use-template-workspace.ts:81-105](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-template-workspace.ts#L81-L105) · [src/components/template-workspace/use-template-workspace.ts:120-136](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-template-workspace.ts#L120-L136) · [src/components/template-workspace/workspace-requests.ts:149-178](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L149-L178) · [DOCE-TEMPLATE-EDITOR-3.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L211) · [DOCE-TEMPLATE-EDITOR-3.12](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L260) · [Top](#recommended-order)

### H11

**Follow revision changes independently of the template ID** · Medium · React or EditorView · jsdom

**Before**

Open Memo using defaultTemplateId and revision set to null. Change only revision to rev-1. The workspace makes no version request and stays on the editable latest version. Supplying the same templateId as well opens rev-1 read-only.

**Proposed**

Resolve a changed revision against the currently open template when the host leaves template selection to the workspace. A null revision should return to the same live draft.

Hosts can control history without controlling the template picker. Keep the existing behavior for fully controlled routes and a workspace with no saved template.

**Check**

Test null → rev-1 → null with and without templateId, including an unsaved live draft, an outstanding open and a change of store.

[src/components/template-workspace/use-workspace-controls.ts:37-72](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/use-workspace-controls.ts#L37-L72) · [src/components/template-workspace/template-workspace-types.ts:77-95](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/template-workspace-types.ts#L77-L95) · [DOCE-TEMPLATE-EDITOR-3.12](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L260) · [Top](#recommended-order)

### H12

**Serialize repeated saves and report the latest outcome** · High · React or EditorView · jsdom

**Before**

Commit a header edit but delay its acknowledgment. Add a footer and click Save again. Both writes use rev-1. The workspace says someone else saved the template. When the first response arrives the warning disappears and the button says Saved, although the footer is still dirty and absent from storage.

**Proposed**

Queue one follow-up save for newer changes. Use the revision from the first successful write. A late response must never clear a newer error or announce a dirty draft as saved. Retain real external conflicts.

Hosts see fewer concurrent writes and no self-conflict. Duplicate clicks with no additional changes can share one pending request.

**Check**

Delay the first response after storage accepts it and issue Save twice. Inspect both baselines, the button and stored content. Repeat with a concurrent peer edit and a failed first write.

[src/components/template-workspace/workspace-toolbar.tsx:72-88](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-toolbar.tsx#L72-L88) · [src/components/template-workspace/workspace-toolbar.tsx:111-120](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-toolbar.tsx#L111-L120) · [src/components/template-workspace/workspace-requests.ts:59-71](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L59-L71) · [src/components/template-workspace/workspace-requests.ts:133-146](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L133-L146) · [src/components/template-workspace/workspace-requests.ts:181-188](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-requests.ts#L181-L188) · [DOCE-TEMPLATE-EDITOR-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L190) · [DOCE-TEMPLATE-EDITOR-3.9](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L239) · [Top](#recommended-order)

## Performance and cleanup

T8 and T9 measure repeated work. T10 and T11 identify duplicate implementation code. All four should preserve the visible result and public contract.

[T8](#t8) · [T9](#t9) · [T10](#t10) · [T11](#t11)

### T8

**Compute template parent choices in one traversal** · Medium · Work count

**Before**

For a chain of 100, 200, 400 and 800 descendants, building the parent menu reads 5,050, 20,100, 80,200 and 320,400 parent links. Each candidate walks the same ancestry again. The properties component rebuilds the menu as the workspace renders.

**Proposed**

Build a parent-to-children index once and mark all descendants of the open template in one walk. Reuse the result until the catalog or current ID changes. Preserve menu order, labels and cycle flags.

The counts measure work per menu build on deep chains. They do not predict elapsed time in a shallow catalog. No public API or output change is proposed.

**Check**

Compare each option and cycle flag in chains, branches, broken links and unrelated cycles. Count reads at the same four sizes and confirm linear growth and reuse on ordinary edits.

[src/components/template-workspace/template-requests.ts:89-104](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/template-requests.ts#L89-L104) · [src/components/template-workspace/workspace-parts.tsx:138-151](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/template-workspace/workspace-parts.tsx#L138-L151) · [src/model/format/template-format-resolve.ts:232-258](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/model/format/template-format-resolve.ts#L232-L258) · [DOCE-TEMPLATE-EDITOR-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/TEMPLATE-EDITOR.md?plain=1#L183) · [Top](#recommended-order)

### T9

**Bound the number of allocations in version comparison** · Medium · Work count

**Before**

Shortening a 4,000-word paragraph to “brief” creates 8,000 separate typed arrays for the matching table. Reversing the comparison creates two arrays with exactly the same total number of cells. At 16,000 words the gap is 32,000 arrays versus two.

**Proposed**

Store each comparison table in one flat typed array with a row stride. Keep the current cell limit, matching order and tie-breaking rule.

The existing limit counts comparison pairs. Each row also allocates a separate object, so a very uneven comparison pays extra overhead. Allocation counts do not measure total time. Do not swap inputs just to reduce row count, as that can change matches.

**Check**

Compare both directions on short and long paragraphs, repeated words and punctuation. Require identical match pairs, version highlights and room positions. Count arrays and cells separately.

[src/engine/common-subsequence.ts:9-14](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/common-subsequence.ts#L9-L14) · [src/engine/common-subsequence.ts:35-67](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/common-subsequence.ts#L35-L67) · [src/engine/common-subsequence.ts:117-125](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/common-subsequence.ts#L117-L125) · [src/engine/text-diff.ts:72-90](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/text-diff.ts#L72-L90) · [src/session/room-text-map.ts:115-125](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/session/room-text-map.ts#L115-L125) · [DOCE-VERSIONS-1.5](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/VERSIONS.md?plain=1#L35) · [Top](#recommended-order)

### T10

**Use one keyboard handler for the link card and selection toolbar** · Medium · Source review

**Before**

Two hooks independently install nearly identical key listeners, locate the first enabled button, distinguish a handled Escape from a prevented default and send the configured toolbar shortcut to that button.

**Proposed**

Use one internal hook that accepts the active editor view, the row and a dismiss callback. Keep the link card’s caret check and each surface’s own dismissal state at the call site.

This removes duplicate keyboard logic while preserving focus priority, Escape handling and host shortcuts. There is no observed behavior change or proposed public API change.

**Check**

Exercise both surfaces with no enabled buttons, the default and a remapped shortcut, an Escape already handled by another control, hover-only links and an editor remount. Confirm the document toolbar still works when neither surface is active.

[src/components/document-editor/link-card.tsx:162-188](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/link-card.tsx#L162-L188) · [src/components/document-editor/link-card.tsx:236](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/link-card.tsx#L236) · [src/components/document-editor/selection-toolbar.tsx:132-159](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/selection-toolbar.tsx#L132-L159) · [src/components/document-editor/selection-toolbar.tsx:242](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/components/document-editor/selection-toolbar.tsx#L242) · [DOCE-EDITOR-4.21](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L331) · [DOCE-EDITOR-4.33](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L417) · [Top](#recommended-order)

### T11

**Reuse the existing child comparison for suggestion ranges** · Medium · Source review

**Before**

The count cache and the suggestion range cache independently scan identical child nodes from both ends. Both compute the same three indices. The range cache repeats the scan in its own helper.

**Proposed**

Have the range cache use changedChildren when the replaced node and its cached children exist. Keep the existing fast path for an uncached subtree. Keep the two caches independent.

There is no reason for these boundary calculations to diverge. This removes one copy of the algorithm while keeping identity comparisons, relative offsets and the single-child optimization. No speedup is assumed.

**Check**

Compare every suggestion range and thread grouping after inserting or deleting the first, middle and last child, changing a nested child and reusing an unchanged subtree. Verify that the same subtrees are skipped.

[src/engine/child-sums.ts:28-43](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/child-sums.ts#L28-L43) · [src/engine/suggestion-pieces.ts:159-171](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/suggestion-pieces.ts#L159-L171) · [src/engine/suggestion-pieces.ts:179-197](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/src/engine/suggestion-pieces.ts#L179-L197) · [DOCE-SUGGESTIONS-2.4](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/SUGGESTIONS.md?plain=1#L171) · [DOCE-EDITOR-6.10](https://github.com/FlamboyantEngineer/document-editor/blob/4ad6b59fc646dccccd3ced6e65986f1be0994c52/specs/DOCUMENT-EDITOR.md?plain=1#L557) · [Top](#recommended-order)
