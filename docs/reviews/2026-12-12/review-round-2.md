# Document editor reliability review · Round 2

**52 proposals** · 14 critical · 21 high · 17 medium

In 22 of 29 shared editing cases, both writers and a new reader agreed with the room but the requested outcome failed. In one case, typing meant for the second section appeared at the end of the first. The same cases failed with both UI commits.

The compatibility branch moves the editor from UI Components 5f8a947 to ef9e9fc and preserves its existing integration behavior where the base APIs changed. These 52 proposals are separate decisions. None is implemented by the sync.

[Download the interactive HTML and diagnostics](document-editor-review-round-2.html) with GitHub’s Download raw file button. Open it locally to search, filter and copy approved IDs. Each proposal below can also be approved in chat by ID. The suggested outcomes are acceptance criteria.

## Recommended order

- **Protect shared text and recovery.** [R15](#r15) · [R16](#r16) · [R17](#r17) · [R18](#r18) · [R19](#r19) · [R23](#r23) · [R24](#r24) · [R25](#r25) · [R26](#r26) — Require the intended text and a recoverable local copy after a move, delayed render, reset or reopen. Agreement alone misses silent loss.

- **Keep exports safe.** [F8](#f8) · [F9](#f9) · [F10](#f10) · [F11](#f11) · [F12](#f12) — Preserve neighboring tables. Exclude stale client values, unposted comments and hidden captions before writing an archive.

- **Make page counts repeatable.** [P10](#p10) · [P11](#p11) · [P12](#p12) · [P13](#p13) — Use the same document to compare live and fresh views. Include a tall inline object, a continued list and a custom split rule.

- **Preserve the chosen reading.** [U13](#u13) · [U14](#u14) · [U18](#u18) · [T7](#t7) — Keep hidden revisions intact when moving text. Decide what service providers may receive. Measure the cost of maintaining the reading.

## Evidence

Reviewed [document-editor 3a61d439](https://github.com/FlamboyantEngineer/document-editor/commit/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2) and [UI Components ef9e9fc1](https://github.com/FlamboyantEngineer/ui-components/commit/ef9e9fc17e60dd1a8402d883fb67adebcd626d91). Linux, Node 24.22.1, npm 11.9.0 and Chromium 156.0.8078.79. The review used synthetic English documents and local transports. It did not use a production room, an external authorization service, desktop Word or a cross-platform font matrix.

The interactive report includes a ZIP with 29 guarded editing cases, 22 session observations, Chromium fixtures and model probes. U19 and U20 are based on source review. All other items have direct observations or work counts.

[Pagination](#pagination) · [Rooms and drafts](#rooms-and-drafts) · [Editing and review](#editing-and-review) · [Files and templates](#files-and-templates) · [Host integration](#host-integration) · [Performance](#performance)

## Pagination

Check live page counts against fresh layouts. Exercise lists, inline images, manual breaks, fractional line heights and custom continuations.

[P10](#p10) · [P11](#p11) · [P12](#p12) · [P13](#p13) · [P14](#p14) · [P15](#p15) · [P16](#p16)

### P10

**Reflow later paragraphs when typing changes their numbers** · High · Chromium

**Before**

On numbered A4, start with a space, eight short paragraphs, “The board reviewed and discussed the annual financial report and approved the budget for the next trimester.” and 26 short paragraphs. Type x before the space. The live view stays on one sheet after the pause and logs layout.skip why=same-height. A fresh layout of the identical document uses two.

**Proposed**

Reuse the numbering predicate when deciding whether typing can skip pagination. If the first block gains a number, reflow the following text. Paragraph 9 becomes 10, wraps and pushes the last paragraph onto page two. The two sheets use 920 and 18 px.

The typing check tests for an empty string. The numbering engine treats whitespace as empty. This can leave an editor and a newly opened copy with different page counts. Preserve the fast path for ordinary letters.

**Check**

Type and delete the last visible letter beside spaces across the 9 to 10 boundary. Compare the settled projection, a newly joined viewer and a fresh layout after each edit and undo.

[src/pagination/typing-probe.ts:154-159](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/typing-probe.ts#L154-L159) · [src/pagination/projection-session.ts:290-294](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/projection-session.ts#L290-L294) · [src/model/numbering/paragraph-numbering.ts:59-73](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/numbering/paragraph-numbering.ts#L59-L73) · [src/pagination/typed-text.ts:39-44](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/typed-text.ts#L39-L44) · [DOCE-PAGINATION-5.17](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L370) · [DOCE-NUMBERING-3.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/NUMBERING.md?plain=1#L109) · [Top](#recommended-order)

### P11

**Keep a tall inline screenshot from stranding the rest of a paragraph** · High · Chromium

**Before**

Place a 470 × 912 px inline screenshot, a line break and 65 short lines in one A4 paragraph. All 2,105 px stay on one sheet with 930.52 px of room. Running ordinary prose directly after the same screenshot also fails, using 2,231 px on one sheet.

**Proposed**

If the two-line rule cannot be met even on an empty page because of a single tall inline object, allow that line alone at the edge. Keep the rest of the text flowing. A control with the image in its own paragraph uses 917, 918 and 270 px on three sheets.

The current minimum on each side prevents any split, so the whole paragraph falls through to the overflow path. This relaxes the widow and orphan rule in that case only. Preserve image size and the original paragraph.

**Check**

Test images at the start and end, with natural wrapping and manual breaks. Compare projection, print and rejoined source. Keep the usual two-line rule when a fresh sheet can satisfy it.

[src/model/pagination/text-line-split.ts:132-145](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/text-line-split.ts#L132-L145) · [src/model/pagination/page-layout.ts:378-394](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/page-layout.ts#L378-L394) · [DOCE-PAGINATION-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L135) · [DOCE-PAGINATION-14.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L1410) · [Top](#recommended-order)

### P12

**Fit the first visible figure in a continued list item** · High · Chromium

**Before**

Give A4 a one-line header. Put “Summary”, a 300 × 1,200 px figure and 40 short paragraphs in one numbered item. Page one uses 18 px. The next page takes 1,658.52 px in 912.52 px, overflowing by 746 px. Without the header the figure and following text already get separate sheets.

**Proposed**

Ignore the invisible continuation paragraph when deciding which child starts a page. Fit the first visible figure to the actual body area. Target three sheets using 18, 912.52 and 720 px. Keep the hidden paragraph required by the list schema.

A split before the figure creates a zero-height placeholder. The fit fallback requires index zero, then rejects the alternative split containing just the placeholder. Displayed dimensions and page counts can change. Keep the source figure and item number.

**Check**

Check a header, a footer, a caption and an indivisible row before more text. Never emit a placeholder-only fragment. Rejoin the stored item and verify its children and dimensions.

[src/model/pagination/container-split.ts:115-132](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/container-split.ts#L115-L132) · [src/model/pagination/container-split.ts:158-177](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/container-split.ts#L158-L177) · [src/model/pagination/container-split.ts:304-317](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/container-split.ts#L304-L317) · [DOCE-PAGINATION-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L196) · [DOCE-PAGINATION-4.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L205) · [DOCE-PAGINATION-10.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L883) · [Top](#recommended-order)

### P13

**Check how far a custom block has progressed before reusing pages** · High · Engine probe

**Before**

Use a host rule with four source units and visually identical 200 px continuations that carry a remaining-unit count. On 100 px pages, grow a lead block from 20 to 40 px. The first layout shows 2, 1 and 1 units. The incremental pass lays out one page and shows 1, 1 and 1. A fresh pass shows all four on four pages.

**Proposed**

Require equivalent remaining work at the point of reuse, including the rule’s splitUnits value and any pending break. If a custom continuation cannot be compared safely, reflow through the source block before reusing later pages.

The equality check accepts the same node, height and measurements even when two different amounts remain. A host can lose a visible fragment until refresh. This affects the rendered projection, with no evidence of stored data loss.

**Check**

Use the four-unit rule with edits in both directions. Compare incremental pages with fresh pages after edit and undo. Check custom rules without a cursor and keep suffix reuse after a complete source boundary.

[src/pagination/incremental-layout.ts:188-200](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/incremental-layout.ts#L188-L200) · [src/model/pagination/page-layout.ts:125-139](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/page-layout.ts#L125-L139) · [DOCE-PAGINATION-5.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L278) · [DOCE-PAGINATION-5.11](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L326) · [Top](#recommended-order)

### P14

**Avoid a blank sheet at an empty template or a quoted page break** · Medium · Chromium

**Before**

After 36 short A4 paragraphs using 928 of 930.52 px, append an empty template block. A second sheet appears with 0 px used. Replace the block with a quote that opens with a page break followed by “After”. The result uses 928, 0 and 18 px. A bare break uses 928 and 18 px.

**Proposed**

Skip empty template output when calculating edge gaps. Allow a leading nested break to end the current page before charging a gap for the enclosing quote. The empty template yields one sheet and the quoted break yields two.

The trailing margin is counted before an invisible block and there is no positive space left to consider a zero-height break. Keep the template and the explicit break in storage, including intentional leading and consecutive breaks.

**Check**

Exercise the same cases with and without room for the paragraph margin. Add and remove generated text, undo, reopen and print. Verify intentional blank sheets survive.

[src/model/pagination/page-layout.ts:277-297](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/page-layout.ts#L277-L297) · [src/model/pagination/page-layout.ts:325-337](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/page-layout.ts#L325-L337) · [src/model/pagination/page-layout.ts:366-394](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/page-layout.ts#L366-L394) · [DOCE-PAGINATION-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L78) · [DOCE-PAGINATION-2.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L92) · [DOCE-PAGINATION-10.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L874) · [Top](#recommended-order)

### P15

**Keep exact fractional line heights through a split** · Medium · Chromium

**Before**

On US Letter with 96 px margins, a 20 px header, 11 px text, 1.2 line height and no paragraph gap, put one line before a 127-line paragraph. The 128 lines take three pages of 63, 63 and 2 lines. The same lines in one paragraph or two 64-line paragraphs take two pages.

**Proposed**

Retain unrounded head and tail heights until the page fit decision is complete. The 844 px body holds 64 lines of 13.1875 px exactly, including the first short paragraph.

The first 63-line fragment is rounded from 830.8125 to 830.813 px before comparing it with the raw remainder. That can reject a valid break. Layout reports can still round at the end. Some documents will have fewer pages.

**Check**

Test the exact fit and adjust available height by 1/64 px in both directions. The smaller area must still break. Compare single, mixed and already separated paragraphs.

[src/model/pagination/text-line-split.ts:145-150](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/text-line-split.ts#L145-L150) · [src/model/pagination/split-search.ts:45](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/split-search.ts#L45) · [src/model/pagination/split-search.ts:76](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/split-search.ts#L76) · [DOCE-PAGINATION-2.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L69) · [DOCE-PAGINATION-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L128) · [Top](#recommended-order)

### P16

**Avoid rereading every remaining table row for one footnote** · Medium · Engine probe

**Before**

Lay out single-cell rows 40 px high on 810 px pages. With one 8 px note on the first or last row, doubling from 2,000 to 4,000 rows raises measured cell attribute reads from 102,980 to 405,980. Without the note they rise from 3,980 to 7,980. All cases fit 20 rows per page.

**Proposed**

Index citations by source row and query only the candidate range plus repeated headers. Leave the remaining rows unbuilt until needed. Keep the page count, footnote reservations and numbering identical.

The existing shortcut skips the remaining table only when the entire source has no citation. A single note causes every remaining fragment to be materialized repeatedly. The measurements count work, not elapsed time.

**Check**

Assert near-linear growth in row visits with a citation at either end. Include repeated headers, an edited note, both numbering modes and a comparison with a fresh complete layout.

[src/pagination/section-places.ts:47-49](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/section-places.ts#L47-L49) · [src/model/pagination/table-split.ts:146-156](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/pagination/table-split.ts#L146-L156) · [DOCE-PAGINATION-4.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L221) · [DOCE-PAGINATION-7.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PAGINATION.md?plain=1#L441) · [Top](#recommended-order)

## Rooms and drafts

R15–R22 cover shared editing, including replay and Undo. R23–R34 cover recovery, saving, template changes and permissions in room and store sessions.

[R15](#r15) · [R16](#r16) · [R17](#r17) · [R18](#r18) · [R19](#r19) · [R20](#r20) · [R21](#r21) · [R22](#r22) · [R23](#r23) · [R24](#r24) · [R25](#r25) · [R26](#r26) · [R27](#r27) · [R28](#r28) · [R29](#r29) · [R30](#r30) · [R31](#r31) · [R32](#r32) · [R33](#r33) · [R34](#r34)

### R15

**Keep peer edits when a section starts with a table or code block** · Critical · Guarded writers

**Before**

Split after “start” just before a table while a peer changes its first cell from “one” to “o*ne”. Both delivery orders silently save “one”. A code block or caption loses the same edit. Moving a layout past a table drops typing in the moving layout.

**Proposed**

Identify a table or code wrapper through the stable ID of the object inside it. Resolve that ID back to the complete wrapper for splits, joins and swaps. Keep the caption with its object.

The wrappers intentionally have no ID. Commands skip the shared move when the wrapper is the target, so a snapshot can replace the live block. Guard, clients and draft readers must interpret the target consistently.

**Check**

Check both delivery orders, typing in the caption and following paragraph, cell identity, anchors, Undo and a late reader. Each character must stay with its original block exactly once.

[src/engine/document-sections.ts:319-320](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/document-sections.ts#L319-L320) · [src/engine/document-sections.ts:350-351](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/document-sections.ts#L350-L351) · [src/engine/layout-sections.ts:203-207](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/layout-sections.ts#L203-L207) · [src/engine/placement.ts:31-36](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/placement.ts#L31-L36) · [src/collab/placement-read.ts:95-111](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-read.ts#L95-L111) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L194) · [DOCE-LAYOUT-2.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/LAYOUT.md?plain=1#L46) · [Top](#recommended-order)

### R16

**Keep the surviving blocks when the first moved block is deleted** · Critical · Guarded writers

**Before**

Split after “one two” and sync. Delete the first paragraph of section two while a peer types “PEER ” before “low high” in its next paragraph. Both orders save “one twoPEER ” in section one and leave “low high” untouched. Deleting the first layout after Halves becomes Single can erase a peer’s edit in the surviving layout.

**Proposed**

Retarget the split to the next surviving block and preserve the original shared columns for surviving layouts. If the boundary cannot be identified safely, keep the live content and show a merge conflict.

Removing the last placement target can clear every placement and rewrite the surviving content from a snapshot. Stable visible IDs alone do not preserve the underlying shared text.

**Check**

Check both delivery orders, deleted and surviving blocks, comments, subsequent edits and Undo. Expect “one two” alone in the first section and “PEER low high” in the second.

[src/collab/placement-write.ts:176-190](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L176-L190) · [src/collab/placement-read.ts:109-124](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-read.ts#L109-L124) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L194) · [DOCE-LAYOUT-2.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/LAYOUT.md?plain=1#L46) · [Top](#recommended-order)

### R17

**Keep both writers’ changes in a new pair of columns** · Critical · Guarded writers

**Before**

Change Thirds with “one”, “two”, “three” to Halves and sync. In the new pair below, one writer fills the empty right slot with “four” as another changes “three” to “t*hree”. Both writers and a fresh reader see “three” and “four”. Neither writer receives a warning.

**Proposed**

Give the new slot shared storage without recreating its neighbor. Preserve the existing column’s text identity and verify it survives before accepting a proposed rewrite.

The empty slot exists only in the displayed layout. Filling it rewrites the physical three-column section as two sections even though both renderings look identical to that writer. Edits to the old third column lose their target.

**Check**

Verify both delivery orders, the existing third column’s anchors and both writers’ Undo. The second pair must read “t*hree” and “four”. The same changes made in sequence already work.

[src/engine/layout-overflow.ts:15-34](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/layout-overflow.ts#L15-L34) · [src/collab/placement-write.ts:125-135](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L125-L135) · [src/collab/placement-write.ts:176-188](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L176-L188) · [DOCE-LAYOUT-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/LAYOUT.md?plain=1#L37) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L194) · [Top](#recommended-order)

### R18

**Keep committed words while a column moves or a section is appended** · Critical · Guarded writers

**Before**

A peer changes “one” to “o*ne”. Deliver it to the other writer but hold the editor refresh. Moving the first table column to the right now silently reverts that cell to “one”. Starting an empty section after the last paragraph can likewise revert an earlier paragraph. The room already held “o*ne” before either command.

**Proposed**

Apply the column order to the latest cells by ID. Append an empty section with an insertion that leaves existing paragraphs in place. Decline an ambiguous stale replacement before writing it.

Only row moves and section splits with a following block currently carry the information needed to rebuild these commands. Generic replay can write an old copy of the entire table or section.

**Check**

Check a delivered update with rendering delayed, an offline pair and a late reader. Keep “o*ne” in its cell or paragraph exactly once, including after Undo. Moving a row already works in this order.

[src/engine/table-line-moves.ts:99-105](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/table-line-moves.ts#L99-L105) · [src/engine/document-sections.ts:319-320](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/document-sections.ts#L319-L320) · [src/collab/placement-rebase.ts:16-20](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-rebase.ts#L16-L20) · [src/collab/rebase.ts:133-138](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/rebase.ts#L133-L138) · [DOCE-COLLAB-4.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L228) · [DOCE-TABLES-1.8](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/TABLES.md?plain=1#L60) · [Top](#recommended-order)

### R19

**Apply a replacement or deletion in a cell whose move is waiting** · Critical · Guarded writers

**Before**

Move row one to the bottom and deliver the change while the other writer’s display is paused. That writer replaces “n” in “one” with “X” and sees “oXe”. On sync it becomes “oXne”. Deleting the same letter saves “one”. Moving the first column has the same effect.

**Proposed**

Find the original textblock by ID and remap both ends of the edit through the move, preserving intervening peer edits. Report any part that cannot be safely replayed.

The fallback for a disappeared range inserts the replacement at a single point. A moved cell still exists and its original range can remain valid. Treating its text as newly inserted also loses formatting changes.

**Check**

Check queued row and column moves, plain insertion, deletion, replacement, bold and Undo. Require “oXe” or “oe” in the moved cell, and “oXne” for a pure insertion.

[src/collab/rebase.ts:151-157](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/rebase.ts#L151-L157) · [src/collab/rebase.ts:207-217](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/rebase.ts#L207-L217) · [src/collab/rebase-flow.ts:162-173](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/rebase-flow.ts#L162-L173) · [src/collab/replay.ts:323-334](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/replay.ts#L323-L334) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L194) · [DOCE-COLLAB-4.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L228) · [DOCE-TABLES-1.8](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/TABLES.md?plain=1#L60) · [Top](#recommended-order)

### R20

**Keep the caret on the right character in repeated text after a move** · High · Guarded writers

**Before**

Move an unrelated table row and sync. In “aaaa”, place the caret after the second letter while a peer prepends another “a”. The caret stays at offset 2 though its saved anchor resolves to 3. Replacing the original third letter with X before the refresh commits “aaXaa” instead of “aaaXa”.

**Proposed**

Use the shared change’s exact character offsets when replaying text in a document with moves. Map each affected textblock to its displayed position by ID.

The reader compares the old and new displayed text and infers where an identical letter appeared. Multiple positions fit that comparison. This affects an unrelated paragraph as long as a placement is present.

**Check**

Verify offsets 0 and 4, insertion and deletion, held and immediate replay, relative anchors and a late reader. The same case before any move already passes.

[src/collab/replay.ts:323-334](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/replay.ts#L323-L334) · [src/collab/sync-bring.ts:76-100](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/sync-bring.ts#L76-L100) · [src/collab/diff.ts:154-166](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/diff.ts#L154-L166) · [DOCE-COLLAB-4.12](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L221) · [DOCE-COLLAB-4.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L228) · [Top](#recommended-order)

### R21

**Keep a writer’s Undo history attached to text a peer moved** · High · Guarded writers

**Before**

Delete “n” from “one” in the first table row and sync. Another writer moves that row to the bottom and syncs. Undo by the first writer returns true but “oe” remains and Redo returns false. Inserting, replacing or formatting text before the move fails similarly.

**Proposed**

Preserve the identity of a remote move when recording history. Restore the edited range in the moved cell, using the original shared items when safe. Preserve the history entry if the inverse cannot be resolved safely.

The move can look like deletion and insertion of a row to the history log. A missing mapped inverse is skipped, and Undo can pop the item without undoing any part of the edit.

**Check**

Verify Undo restores “one” in the bottom row and Redo returns it to “oe”. Check both command signatures and a later edit in the adjacent cell. The same operation in a row that stayed in place already works.

[src/collab/replay.ts:329-334](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/replay.ts#L329-L334) · [src/collab/undo-log.ts:268-280](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/undo-log.ts#L268-L280) · [src/collab/undo-inverse.ts:87-89](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/undo-inverse.ts#L87-L89) · [src/collab/undo-inverse.ts:336-341](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/undo-inverse.ts#L336-L341) · [src/collab/undo.ts:94-103](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/undo.ts#L94-L103) · [DOCE-COLLAB-6.11](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L371) · [Top](#recommended-order)

### R22

**Allow a footnote to be added after a section split** · High · Guarded writers

**Before**

Start a second section and sync. With no other writer editing, insert a footnote in its body. The marker and empty entry appear locally, then disappear with a merge notice. The same command before the split saves both.

**Proposed**

Map the new marker and its entry together to the original shared section. Project them back into the section containing the citation. On refusal, restore the selection safely before applying new typing.

A new footnote spans two regions and has no existing entry to update by ID. A single changed range cannot express this safely. Immediate typing in the rejected entry can leave a stray paragraph outside the local sections.

**Check**

Check a new marker, its body, Undo, a late reader and insertion in either section. Expect one marker and one entry with the same ID, with subsequent typing in the note.

[src/collab/placement-write.ts:25-34](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L25-L34) · [src/collab/placement-write.ts:106-122](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L106-L122) · [src/collab/placement-write.ts:176-190](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/placement-write.ts#L176-L190) · [src/collab/sync-binding.ts:201-211](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/sync-binding.ts#L201-L211) · [DOCE-FOOTNOTES-1.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FOOTNOTES.md?plain=1#L7) · [DOCE-FOOTNOTES-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FOOTNOTES.md?plain=1#L21) · [DOCE-COLLAB-4.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/COLLABORATION.md?plain=1#L194) · [Top](#recommended-order)

### R23

**Keep one session from erasing another session’s draft** · Critical · Session fixture

**Before**

Two sessions share a draft adapter. Saving one clears the other’s newer backup. In room mode, hiding a clean tab replaces one offline update with zero. A failed draft read also lets the next edit overwrite an unseen backup.

**Proposed**

Give each writer a separate recovery slot or check draft identity atomically on write and clear. Retry unread drafts before replacing them. Preserve all unconfirmed updates.

The adapter orders operations on a single slot per mode. It cannot tell whose draft is being replaced. Cross-tab protection needs host support.

**Check**

Open two sessions, reverse the close and save order, hide the clean tab and reopen offline. Fail one draft read. Recover both edits in each case.

[src/session/drafts.ts:64-85](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L64-L85) · [src/session/drafts.ts:92-100](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L92-L100) · [src/session/draft-access.ts:20-46](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/draft-access.ts#L20-L46) · [src/collab/offline.ts:159-165](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/offline.ts#L159-L165) · [src/collab/offline.ts:193-202](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/offline.ts#L193-L202) · [src/host/session-adapters.ts:47-58](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/host/session-adapters.ts#L47-L58) · [DOCE-SESSION-6.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L275) · [DOCE-SESSION-6.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L310) · [DOCE-SESSION-6.7](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L317) · [Top](#recommended-order)

### R24

**Keep store conflicts open across restarts** · Critical · Session fixture

**Before**

Two writers change Alpha. Flush is blocked. Edit Beta, close and restore the draft. The conflict vanishes and flush replaces Peer Alpha with Mine Alpha without a choice.

**Proposed**

Save unresolved alternatives and their merge context with the draft. Restore the save hold before enabling automatic saves. Reconcile any newer revision.

The baseline advances to the peer revision during a conflict. The draft retains only displayed content and that revision. Keep older draft payloads readable.

**Check**

Reopen before and after another peer save. Require both versions of Alpha, the independent Beta edit and a blocked flush until the last choice is settled.

[src/session/store-refresh.ts:123-126](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L123-L126) · [src/session/drafts.ts:64-75](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L64-L75) · [src/session/drafts.ts:216-230](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L216-L230) · [src/session/drafts.ts:244-251](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L244-L251) · [src/host/session-adapters.ts:13-20](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/host/session-adapters.ts#L13-L20) · [DOCE-SESSION-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L243) · [DOCE-SESSION-6.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L296) · [Top](#recommended-order)

### R25

**Protect accepted room edits before the view redraws** · Critical · Session fixture

**Before**

A controlled editor accepts Mine Alpha before repaint. Restart the room, change template or let a peer edit Beta. In every case flush succeeds and a fresh reader sees only Alpha. Immediate repaint preserves both edits.

**Proposed**

Send or queue accepted edits immediately. Include pending work in dirty status, template moves and recovery. Rebase incoming edits against it.

The bound view defers writes until render. A newer shared state can replace the accepted text before that write. Guard against sending it twice.

**Check**

Delay rendering across a reset, pin change, composition and remote edit. Verify both edits exactly once from a fresh session and repeat with immediate rendering.

[src/session/room-update.ts:19-27](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-update.ts#L19-L27) · [src/session/room-binding.ts:224-225](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-binding.ts#L224-L225) · [src/session/room-binding.ts:249-252](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-binding.ts#L249-L252) · [src/session/room-template.ts:47-52](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-template.ts#L47-L52) · [src/session/room-read.ts:45](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L45) · [DOCE-SESSION-2.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L107) · [DOCE-SESSION-3.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L154) · [DOCE-SESSION-6.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L338) · [Top](#recommended-order)

### R26

**Merge a restored draft with a save already in progress** · Critical · Session fixture

**Before**

Restore a draft editing Alpha while saving Current Beta. Revision two contains Current Beta and revision three loses it. Waiting for the same save before restoring preserves both edits.

**Proposed**

Wait for outstanding saves before publishing a restored draft. Merge against the original draft revision. Keep the offer if new edits arrive while waiting.

Restore checks its baseline too soon. The later save installs a newer revision under the restored text, allowing the next save to overwrite it directly.

**Check**

Release the pending save on either side of restore. Keep independent edits in both orders and require a choice for overlapping edits.

[src/session/drafts.ts:216-230](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/drafts.ts#L216-L230) · [src/session/store-saving.ts:157-175](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-saving.ts#L157-L175) · [DOCE-SESSION-2.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L100) · [DOCE-SESSION-6.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L296) · [Top](#recommended-order)

### R27

**Recheck live permissions before publishing recovered work** · High · Session fixture

**Before**

After the host switches to read-only, choosing Mine in a room, restoring a store draft or choosing Both in a store conflict still publishes text. An offline edit also replays after revocation.

**Proposed**

Check live rights before and after recovery. Preserve refused choices and offline work locally until editing is authorized again.

These paths check only room access, a changed pin or the current choice. The probes used writable transports. Server authorization remains necessary.

**Check**

Revoke rights before and during recovery. Require zero new writes, retained choices and one successful recovery after permission returns.

[src/session/room-drafts.ts:204-221](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-drafts.ts#L204-L221) · [src/session/room-read.ts:154-157](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L154-L157) · [src/session/store-session.ts:156-180](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-session.ts#L156-L180) · [src/session/store-refresh.ts:205-215](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L205-L215) · [DOCE-SESSION-1.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L28) · [DOCE-SESSION-3.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L145) · [DOCE-SESSION-6.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L338) · [Top](#recommended-order)

### R28

**Keep a newer writer’s template when an older lookup finishes** · High · Session fixture

**Before**

Delay a local Memo request. Another writer saves Letter and the first session displays it. The delayed Memo lookup succeeds and the next flush overwrites Letter.

**Proposed**

Order local requests and peer pins together. Reject the superseded request as a conflict and keep Letter with its matching document.

Only local requests advance the template request counter. Peer refreshes publish a pin independently.

**Check**

Complete the two lookups in either order. Check the stored pin, body, active template and update subscription after reopening.

[src/session/template-change.ts:47-58](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/template-change.ts#L47-L58) · [src/session/store-refresh.ts:52-61](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L52-L61) · [src/session/store-refresh.ts:153-165](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L153-L165) · [DOCE-SESSION-1.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L39) · [DOCE-SESSION-7.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L360) · [Top](#recommended-order)

### R29

**Keep one fixed cover when both writers choose the same template** · High · Session fixture

**Before**

An offline writer and a replacement room independently choose the same Memo revision. Each has one fixed cover. Reconnect publishes two copies to every reader with no conflict.

**Proposed**

Recognize template-owned sections even when pins match. Keep one canonical cover and both independent body edits.

The merge excludes fixed content only for competing pins. With matching pins, generated block IDs differ and the merger treats both covers as insertions.

**Check**

Rejoin live and after reopening. Verify one required cover, two body edits and no duplicate blocks after a second reconnect.

[src/collab/offline.ts:291-299](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/collab/offline.ts#L291-L299) · [src/session/room-read.ts:71-81](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L71-L81) · [src/session/room-read.ts:145-157](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L145-L157) · [DOCE-SESSION-3.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L154) · [DOCE-SESSION-6.9](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L331) · [Top](#recommended-order)

### R30

**Report and retry a missed store refresh** · High · Session fixture

**Before**

A peer saves New Alpha under Memo. Fail the template lookup once. The first editor still shows its earlier text and saved status. After service returns, save and flush succeed without loading the peer revision.

**Proposed**

Keep the last consistent document visible, report the failed refresh and retry the newest revision even without local edits.

The refresh drops the lookup error and waits for a new notification. Save currently retries only local writes.

**Check**

Fail one template fetch, restore service and retry without a new notification. Verify matching body and pin, including a newer save arriving during retry.

[src/session/store-refresh.ts:162-164](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L162-L164) · [src/session/store-refresh.ts:182-201](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-refresh.ts#L182-L201) · [src/session/store-session.ts:320-321](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-session.ts#L320-L321) · [DOCE-SESSION-7.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L360) · [Top](#recommended-order)

### R31

**Keep pending room choices distinct and actionable** · High · Session fixture

**Before**

Two resets create different choices with the same block ID. Selecting the second applies the first. If a peer deletes the target while a choice is open, every button leaves it unresolved.

**Proposed**

Give decisions stable identities separate from block IDs. Refresh alternatives on later changes. Offer to keep a deletion or restore the block at a verified location.

Recovery appends conflicts. Rows and handlers share the block ID and select the first match. A later deletion has no recorded placement.

**Check**

Reset twice on one block, settle rows out of order and delete a pending target remotely. Preserve every alternative until the reader decides.

[src/session/room-read.ts:41-57](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L41-L57) · [src/session/room-drafts.ts:54-68](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-drafts.ts#L54-L68) · [src/session/room-drafts.ts:117-118](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-drafts.ts#L117-L118) · [src/session/room-drafts.ts:206](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-drafts.ts#L206) · [src/session/merge-conflicts.ts:152-156](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/merge-conflicts.ts#L152-L156) · [src/components/document-session/merge-conflicts.tsx:67](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-session/merge-conflicts.tsx#L67) · [src/components/document-session/merge-conflicts.tsx:126](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-session/merge-conflicts.tsx#L126) · [DOCE-SESSION-4.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L250) · [DOCE-SESSION-6.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L338) · [Top](#recommended-order)

### R32

**Release the opening room when the editor closes** · Medium · Session fixture

**Before**

Hold the first template lookup after connecting, then close. The provider stays connected and ready stays pending until the delayed host responds.

**Proposed**

Track the opening connection immediately. Close it once on cancellation, resolve ready false and ignore late replies.

Cleanup sees only the active connection. The pending connection becomes active after template loading and checks cancellation only after the host replies.

**Check**

Delay a host that ignores cancellation. Verify the socket closes and ready settles before releasing the lookup, with no second cleanup or publication.

[src/session/room-session.ts:99-115](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-session.ts#L99-L115) · [src/session/room-session.ts:183-195](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-session.ts#L183-L195) · [src/session/room-follow.ts:124-133](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-follow.ts#L124-L133) · [src/session/room-follow.ts:178](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-follow.ts#L178) · [src/session/room-read.ts:115-116](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-read.ts#L115-L116) · [DOCE-SESSION-1.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L21) · [Top](#recommended-order)

### R33

**Keep Restore available after an unchanged permission event** · Medium · Session fixture

**Before**

A writer opens history. Repeating the same full permission set removes the edit grant. Restore reports denied before trying to rejoin.

**Proposed**

Derive Restore eligibility from current host rights and the last room grant independently of the editor lock. Check live rights again after rejoining.

History preserves the edit grant once. The next permission notification reapplies the connecting gate and disables Restore.

**Check**

Repeat, revoke and restore the grant during history. Keep input locked, allow unchanged permissions and deny a real downgrade on rejoin.

[src/session/room-pause.ts:51-59](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/room-pause.ts#L51-L59) · [src/session/session-follow.ts:27-33](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/session-follow.ts#L27-L33) · [src/session/session-follow.ts:78](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/session-follow.ts#L78) · [src/session/versions.ts:297-301](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/versions.ts#L297-L301) · [DOCE-SESSION-3.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L195) · [DOCE-VERSIONS-4.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/VERSIONS.md?plain=1#L253) · [Top](#recommended-order)

### R34

**Handle a refused store save before opening history** · Medium · Session fixture

**Before**

Deny the save triggered by opening history. The historical view opens successfully while the live session reports unsaved edits and a denied save.

**Proposed**

Require a successful save or a verified recovery copy before leaving. Otherwise keep the live document visible and offer retry.

Store suspension discards the flush result. History treats completion as success. The probe confirms the failed transition safeguard without proving data loss.

**Check**

Deny saving with and without a durable backup. Verify recovery, retry and return to the edited document after opening history.

[src/session/store-session.ts:322](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/store-session.ts#L322) · [src/session/versions.ts:208](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/session/versions.ts#L208) · [DOCE-SESSION-3.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/SESSION.md?plain=1#L195) · [DOCE-VERSIONS-5.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/VERSIONS.md?plain=1#L291) · [Top](#recommended-order)

## Editing and review

Protect the selected reading, revisions and cursor position. Decide how host integrations should handle pending requests and panel state.

[U13](#u13) · [U14](#u14) · [U15](#u15) · [U16](#u16) · [U17](#u17) · [U18](#u18) · [U19](#u19) · [U20](#u20)

### U13

**Preserve pending revisions when moving text within the editor** · Critical · Chromium

**Before**

In the full editor lab choose No markup, select “ keeps each” after “The log” and drag it into “Details” without a copy modifier. Return to All markup. Both pending revisions vanished. The same drag in All markup keeps both. Moving a whole paragraph in the editor view also loses both revision IDs in Original.

**Proposed**

Move the stored selection with its pending insertions and deletions intact. Keep the visible reading on the external clipboard. If a move would separate an inseparable change, refuse it before removing any source text.

ProseMirror reuses the transformed clipboard slice during a move. The new visible copy path has already decided the changes in that slice. Keep the original slice in memory for a same-editor move only. Hosts need no new API.

**Check**

Move complete and partial selections in every reading, then undo. Verify revision IDs and comment anchors. Check that modifier copies, cross-editor drops and clipboard text still use the selected reading.

[src/engine/clipboard.ts:119-130](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/clipboard.ts#L119-L130) · [src/engine/clipboard.ts:145-152](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/clipboard.ts#L145-L152) · [src/pagination/canonical-clipboard.ts:160-166](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/pagination/canonical-clipboard.ts#L160-L166) · [DOCE-EDITOR-6.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L522) · [DOCE-EDITING-5.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/EDITING.md?plain=1#L262) · [DOCE-EDITING-5.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/EDITING.md?plain=1#L269) · [DOCE-EDITING-5.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/EDITING.md?plain=1#L283) · [Top](#recommended-order)

### U14

**Keep hidden alternatives out of selection actions** · Critical · Chromium

**Before**

In No markup select from “keeps” to the end of the lab paragraph, clear Agent suggests and run Shorten the selection. The writer saw “keeps each report.” The action writes “keeps everyeach report.…” as ordinary text. Original shows “keeps every report.” and produces the same merged text. A test provider received both versions where Copy and Find received one.

**Proposed**

Send the visible reading to selection providers by default. Map each returned range back to the stored passage and reject edits that would silently remove or decide hidden changes. Preserve an explicit opt-in for hosts needing stored text.

The current protocol describes offsets in stored blocks. This proposal changes the provider contract. Define offsets in the requested reading and keep the mapping in the editor. Revalidate both reading and block revision before applying any answer.

**Check**

Capture provider inputs and apply direct edits, suggestions and comments in each reading. Include hidden text in the middle, a caret-only request and a reading switch before the answer. Require no hidden words in visible requests and no accidental revision decisions.

[src/engine/selection-actions.ts:34-55](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/selection-actions.ts#L34-L55) · [src/engine/selection-actions.ts:159-168](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/selection-actions.ts#L159-L168) · [src/engine/selection-actions.ts:183-191](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/selection-actions.ts#L183-L191) · [src/engine/automation-address.ts:44-60](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/automation-address.ts#L44-L60) · [labs/src/agent-panel.tsx:19-27](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/labs/src/agent-panel.tsx#L19-L27) · [labs/src/agent-panel.tsx:81-91](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/labs/src/agent-panel.tsx#L81-L91) · [DOCE-AUTOMATION-5.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L182) · [DOCE-AUTOMATION-5.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L189) · [DOCE-AUTOMATION-5.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L198) · [DOCE-HOST-1.25](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/HOST-ADAPTERS.md?plain=1#L207) · [Top](#recommended-order)

### U15

**Deliver committed comments even after a late cancellation** · High · EditorView · jsdom

**Before**

Have a controlled host queue a selection action that comments on “One”. The action reports pending. Abort its signal, then let the host apply the queued transaction to the live editor. The document has one comment anchor and the host receives zero threads. The same queue without the abort delivers one.

**Proposed**

Honor cancellation before dispatch. Once a host commits an already dispatched action, report the saved threads exactly once even if the requester has since cancelled. Suppress the callback only if the transaction never commits.

The signal currently suppresses onCommit even when it cannot undo the host’s transaction. Hosts may now receive a persistence callback after cancelling a request. They can separately skip any obsolete UI updates.

**Check**

Abort before the answer, after dispatch and after commit. Cover dropped, delayed and reentrant transactions. Require one stored thread for every accepted anchor, zero for refused or dropped actions and no duplicates.

[src/engine/selection-actions.ts:158-165](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/selection-actions.ts#L158-L165) · [src/engine/selection-actions.ts:196-205](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/selection-actions.ts#L196-L205) · [src/engine/automation-dispatch.ts:22-25](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/automation-dispatch.ts#L22-L25) · [DOCE-AUTOMATION-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L42) · [DOCE-AUTOMATION-5.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L189) · [DOCE-AUTOMATION-5.3](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L198) · [DOCE-EDITOR-6.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L488) · [Top](#recommended-order)

### U16

**Follow the paste location through a paragraph split** · Medium · EditorView · jsdom

**Before**

Start an image upload at “First La|st” with “Footer” on the following line. While it uploads, press Enter just after “First”. The tracked selection correctly lands in the second half, but the finished image appears between “First” and “Last”.

**Proposed**

Place the image after “Last” and before “Footer”. Use the mapped selection when continuous edit history clearly ties it to the split paragraph. Leave the writer’s current selection alone.

The first half retains the original element ID, so the fallback by ID overrides a correct bookmark. Reserve that fallback for moved blocks or replaced host state. Keep the existing refusal for genuinely deleted or ambiguous targets. No stored format change.

**Check**

Split before and after the paste point, locally and from another writer. Include a moved paragraph, a deleted target and duplicate IDs. Verify both image order and the live caret.

[src/components/document-editor/paste-place.ts:66-94](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/paste-place.ts#L66-L94) · [src/engine/paste-bookmarks.ts:9-17](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/paste-bookmarks.ts#L9-L17) · [DOCE-EDITOR-4.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L220) · [Top](#recommended-order)

### U17

**Paste every equation image in source order** · Medium · EditorView · jsdom

**Before**

Paste two PNGs whose embedded LaTeX is x then y. Inline equations appear as y then x. Display equations leave just x and report “Paste again.” With no host asset uploader, the handler declines both files even though neither requires uploading.

**Proposed**

Decode the whole equation batch, insert it in one transaction advancing past each new equation and undo it in one step. Recognize self-contained equation files even when no uploader is configured. Keep ordinary image handling intact.

The loop reuses each insertion’s selected equation as the next target and can fail to resolve it after plugins update the document. The entry points also gate file handling on assets. Hosts without uploads would gain equation file support.

**Check**

Paste and drop two inline, two display and mixed inline/display equations. Check order, a moved caret, one undo, no upload, no partial writes and an ordinary image fallback with and without assets.

[src/components/document-editor/figure-paste.ts:146-164](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/figure-paste.ts#L146-L164) · [src/components/document-editor/figure-paste.ts:267-278](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/figure-paste.ts#L267-L278) · [src/components/document-editor/figure-paste.ts:299-302](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/figure-paste.ts#L299-L302) · [src/components/document-editor/paste-place.ts:72-84](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/paste-place.ts#L72-L84) · [src/components/document-editor/paste-place.ts:103-119](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/paste-place.ts#L103-L119) · [src/engine/object-commands.ts:103-116](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/object-commands.ts#L103-L116) · [DOCE-OBJECTS-1.12](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/OBJECTS.md?plain=1#L88) · [DOCE-EDITOR-4.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L220) · [Top](#recommended-order)

### U18

**Keep proofing and completion aligned with Original** · Medium · Chromium

**Before**

In the full editor lab suggest a sentence containing “teh”, turn off suggesting and switch to Original. Four issues are counted with only three visible. The fourth jump selects nothing visible. In a separate “Check my report” example Find gets zero hits for “teh”, yet proofing and completion receive it and a correction changes the hidden insertion.

**Proposed**

In Original, check and complete the original words. Rebuild the issue count and navigation when the reading changes. Reject corrections and offers whose text is now hidden. Keep deleted-text exclusions where the current review policy still calls for them.

The current rules ignore proposed deletions but include proposed insertions regardless of the displayed reading. This is a proposed policy change. Providers would receive different context in Original and their returned positions would need mapping to the document.

**Check**

Switch readings with a pending provider response, then cycle through every issue and apply a fix. Require visible destinations only, no stale completion or hidden edit, and stable behavior in All markup, Simple and No markup.

[src/engine/proofing-text.ts:15](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/proofing-text.ts#L15) · [src/engine/proofing-text.ts:29-31](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/proofing-text.ts#L29-L31) · [src/engine/proofing-text.ts:70-79](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/proofing-text.ts#L70-L79) · [src/engine/proofing-commands.ts:116-127](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/proofing-commands.ts#L116-L127) · [src/engine/proofing-commands.ts:163-173](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/proofing-commands.ts#L163-L173) · [src/engine/completion-text.ts:25-40](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/completion-text.ts#L25-L40) · [src/engine/completion-text.ts:50-60](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/completion-text.ts#L50-L60) · [DOCE-PROOFING-1.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PROOFING.md?plain=1#L7) · [DOCE-PROOFING-2.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/PROOFING.md?plain=1#L72) · [DOCE-AUTOMATION-3.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/AUTOMATION.md?plain=1#L76) · [DOCE-EDITOR-6.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L522) · [Top](#recommended-order)

### U19

**Keep a controlled side panel’s rejected changes out of storage** · Medium · Source review

**Before**

Mount a panel with selectedPane="outline", isExpanded={false} and persistKey, then request revealPane("search") while the host keeps its original props. The request writes Search and expanded to storage anyway. Reopening uncontrolled with the same key can reveal a pane the host never accepted. Repeated requests for the already visible pane also fire both callbacks.

**Proposed**

Give DockPanel the controlled props or defaults directly. Use its new handleRef.openPane for a reveal with room. Save only values held by the panel and report only genuine changes. Keep the editor’s focus, onShown and deferred reveal when a narrow panel regains room.

DocumentSidePanel duplicates DockPanel’s persisted state, including its storage keys. The UI library already handles controlled inputs, unavailable panes and no-op requests. Hosts relying on duplicate callbacks or rejected values surviving a remount will notice the change.

**Check**

Use a recording storage adapter. Reject a controlled selection and expansion, remount uncontrolled and check the original stored choice. Repeat with one controlled prop and a narrow panel. Confirm one focus transfer when room returns and none for focus=false.

[src/components/document-panels/document-side-panel.tsx:119-150](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-panels/document-side-panel.tsx#L119-L150) · [src/components/document-panels/document-side-panel.tsx:165-176](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-panels/document-side-panel.tsx#L165-L176) · [src/components/document-panels/document-side-panel.tsx:294-320](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-panels/document-side-panel.tsx#L294-L320) · [DOCE-EDITOR-8.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L869) · [DOCE-EDITOR-8.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L876) · [Top](#recommended-order)

### U20

**Keep edge fades on controls and remove them from the page viewport** · Medium · Source review

**Before**

The current editor draws fades at clipped edges of the page viewport, banners, toolbar, panel and tab lists. The new UI package disables them by default. The compatibility patch explicitly keeps the existing fades in all of those places.

**Proposed**

Remove the fade from the document viewport so text and marks near the edge remain clear. Keep the cues on overflowing controls. Leave scrolling, keyboard navigation and menus unchanged.

This changes the appearance of the bundled themes and host styles using data-edge-fades. No public option is needed. Holding this proposal keeps the old appearance.

**Check**

At narrow and wide widths, move to each end of a scrolling toolbar and the middle of an overflowing tab list. Confirm only clipped controls get a fade, with no overlay on the document or change to page breaks.

[src/components/document-editor/editor-surface.tsx:241-253](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/editor-surface.tsx#L241-L253) · [src/components/document-editor/document-toolbar.tsx:309-315](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-editor/document-toolbar.tsx#L309-L315) · [src/components/document-panels/document-side-panel.tsx:304-322](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/document-panels/document-side-panel.tsx#L304-L322) · [src/components/template-workspace/template-section-tabs.tsx:114-140](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/components/template-workspace/template-section-tabs.tsx#L114-L140) · [DOCE-EDITOR-4.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L192) · [DOCE-EDITOR-4.15](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L287) · [DOCE-EDITOR-8.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L869) · [Top](#recommended-order)

## Files and templates

Preserve authored content and keep hidden or unpublished text out of exports. Word observations come from file XML and reimport.

[F8](#f8) · [F9](#f9) · [F10](#f10) · [F11](#f11) · [F12](#f12) · [F13](#f13) · [F14](#f14) · [F15](#f15) · [F16](#f16) · [F17](#f17) · [F18](#f18) · [F19](#f19) · [F20](#f20)

### F8

**Preserve authored tables and paragraphs next to a Word table of contents** · Critical · Engine probe

**Before**

Write and read a Word file with a table of contents, a two-row table reading “Replace the contents of bottle A” and “Keep at 5 degrees”, then Intro. Both rows disappear. “Update the billing address field” as a heading or a paragraph can disappear too. The warnings mention skipping contents but never identify the lost text or table.

**Proposed**

Remove generated fields and recognized contents styles. Keep neighboring authored blocks intact. For Word helper instructions, use only narrowly identified helper paragraphs and report exactly which text was skipped.

The importer flattens each neighboring block and removes matches for verbs followed by common words such as “field” or “contents”. Hosts could see extra paragraphs where an old import silently dropped them.

**Check**

Read the actual exported archive. Check headings, tables and consecutive paragraphs on both sides, genuine helper text and comments. Preserve every neighboring value and link.

[src/import/docx/docx-captions.ts:34-35](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/docx-captions.ts#L34-L35) · [src/import/docx/docx-captions.ts:43-70](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/docx-captions.ts#L43-L70) · [DOCE-IMPORT-2.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L126) · [Top](#recommended-order)

### F9

**Clear rendered template data when resetting values** · Critical · Engine probe

**Before**

Start with a template block containing “Client: {{client}}”, rendered as “Client: Jane Doe”, and a normal variable with the same key. Compose with values set to reset. The normal field clears. Jane Doe still appears in the saved block, Word, Markdown, static HTML and stored text.

**Proposed**

When resetting values, clear cached output of template blocks that depend on those values. Keep their source, keys and identity. Render from the new values if a renderer is available. Otherwise leave the block empty until refresh.

Reset currently skips the values record while copying the previously generated paragraphs. Hosts generating documents on a server may need an explicit refresh before displaying a new example. Ordinary authored text remains untouched.

**Check**

Check direct export before opening the editor, a read-only view, and a refresh with a new name. Preserve mode must still retain the previous output. Check both incoming blocks and template sections.

[src/model/templates/template-sections.ts:217-243](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/templates/template-sections.ts#L217-L243) · [src/engine/template-block-render.ts:47-85](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/template-block-render.ts#L47-L85) · [src/model/format/docx/blocks.ts:112-121](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/blocks.ts#L112-L121) · [DOCE-IMPORT-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L156) · [DOCE-TEMPLATES-9.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/TEMPLATES.md?plain=1#L268) · [Top](#recommended-order)

### F10

**Keep unpublished replies out of Word exports** · Critical · Engine probe

**Before**

Pass a host thread with one posted comment, one pending draft and a failed reply containing an error. Markdown includes only the posted comment. Word stores all three, and reading the file with review kept turns the draft and error into ordinary replies.

**Proposed**

Allow the Word comment entry type to express pending and failed status. Exclude both statuses before numbering replies or emitting comment XML. Omit a thread if no published entry remains.

The Word writer checks only deletion timestamps. Hosts passing comment-store records directly will export fewer replies. This prevents draft text and failure details from being released as published speech.

**Check**

Inspect comments.xml, the comment relationships and the reimported threads. Cover pending, failed, deleted and resolved cases.

[src/model/format/docx/comments.ts:12-19](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L12-L19) · [src/model/format/docx/comments.ts:100-110](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L100-L110) · [src/model/format/markdown/appendix.ts:60-65](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/markdown/appendix.ts#L60-L65) · [src/host/comment-adapters.ts:18-24](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/host/comment-adapters.ts#L18-L24) · [DOCE-FORMAT-5.7](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L289) · [Top](#recommended-order)

### F11

**Omit disabled captions and their dependent notes** · High · Engine probe

**Before**

Disable a table caption “Preliminary budget” with a note “Pending approval”. Cite a visible note in the following paragraph. Markdown writes both captions and notes, and static output still contains the disabled text and note. The visible note is 2. Word body and stored text omit the caption.

**Proposed**

Apply caption visibility before writing Markdown, building the static print tree and numbering notes. Suppress the disabled caption and notes cited only there. The visible note becomes 1.

Disabled captions retain editable text for when they are enabled again. Exporting the stored text can reveal material hidden by the editor's stylesheet. Existing exported note numbers can change.

**Check**

Exercise tables, figures and code. Check the actual HTML and Markdown, including note bodies, anchors and numbers. Enable the caption again and recover the stored text.

[src/model/format/markdown/inlines.ts:234-236](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/markdown/inlines.ts#L234-L236) · [src/document/print.ts:91-115](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/document/print.ts#L91-L115) · [src/document/accepted-text.ts:29-51](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/document/accepted-text.ts#L29-L51) · [src/model/format/docx/tables.ts:69-73](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/tables.ts#L69-L73) · [DOCE-FORMAT-4.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L165) · [DOCE-EDITOR-6.27](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L682) · [DOCE-FOOTNOTES-2.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FOOTNOTES.md?plain=1#L86) · [Top](#recommended-order)

### F12

**Anchor Word comments only to exported content** · High · Engine probe

**Before**

A thread marking only a disabled table caption appears in comments.xml with zero references. The reader recovers it. A range from visible body text into that disabled caption writes one range start, no end and no reference.

**Proposed**

Index only content that will be written. Drop a thread with no visible anchor. For a partially visible range, close it at the last exported run and emit its reference.

The range pass walks hidden child blocks that the body writer trims. Comments on omitted text can remain recoverable. A host exporting threaded comments will see fewer orphan records.

**Check**

Match every exported start to an end, reference and comment. Reimport both fully hidden and partially visible ranges with review kept.

[src/model/format/docx/comments.ts:66-74](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L66-L74) · [src/model/format/docx/comments.ts:121-132](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L121-L132) · [src/model/format/docx/comments.ts:149-161](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L149-L161) · [src/model/format/docx/comments.ts:200-204](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/comments.ts#L200-L204) · [src/model/format/docx/tables.ts:69-73](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/tables.ts#L69-L73) · [DOCE-FORMAT-5.7](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L289) · [Top](#recommended-order)

### F13

**Keep imported links on their own targets during composition** · High · Engine probe

**Before**

A locked template cover and the incoming Payment heading both have id a0001111. Composition renames Payment but keeps its incoming link and reference pointed at a0001111. Static print and Word now jump to Cover.

**Proposed**

Track replacement IDs separately for the incoming content and the template. Rewrite links and internal references in each source's own scope when a target changes. Keep a missing target unresolved.

Deterministic generators or reused examples make collisions practical. The ID pass makes the result unique, yet the wrong link still resolves. Hosts can see new internal targets where IDs collide.

**Check**

Inspect stored links, references, print anchors and Word bookmarks. Include links originating on the cover, unresolved links and histories of changed link destinations.

[src/model/templates/template-sections.ts:216-243](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/templates/template-sections.ts#L216-L243) · [src/model/format/document-format-ids.ts:87-103](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/document-format-ids.ts#L87-L103) · [src/model/format/document-format-ids.ts:112-130](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/document-format-ids.ts#L112-L130) · [src/model/format/document-format-ids.ts:160-180](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/document-format-ids.ts#L160-L180) · [DOCE-IMPORT-3.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L156) · [DOCE-EDITING-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/EDITING.md?plain=1#L42) · [DOCE-FORMAT-5.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L310) · [Top](#recommended-order)

### F14

**Keep a title when the replacement cover has no value** · High · Engine probe

**Before**

Compose a document headed “Payment terms” with a cover using document.title and titleVariables listing that key. With no value, the title disappears. The resulting Word file begins with a blank cover line.

**Proposed**

Only remove an incoming title when another section actually supplies it or the host explicitly requests replacement. If a host promises to set a value later, offer the current behavior as an explicit option.

The current rule checks for a token, regardless of whether the cover can show text. Hosts filling a title later may otherwise see two titles.

**Check**

Cover empty and missing values, a populated cover, a supplied literal title, title-only input and a page break after the original title.

[src/model/templates/template-sections.ts:218-242](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/templates/template-sections.ts#L218-L242) · [src/model/templates/template-import-title.ts:8-23](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/templates/template-import-title.ts#L8-L23) · [src/model/templates/template-import-title.ts:32-40](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/templates/template-import-title.ts#L32-L40) · [DOCE-IMPORT-3.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L179) · [Top](#recommended-order)

### F15

**Carry field text into outlines and Word contents** · Medium · Engine probe

**Before**

A heading “Project {{month}}” with month set to May reads “Project May” in the document. Its stored outline says “Project ” and Word's cached contents say “1. Project ”. A host override to June changes only the body.

**Proposed**

Resolve displayed inline values when deriving headings. Use the stored value for the outline and the writer's resolver followed by stored values for Word. Share each resolved result with its body run.

Raw node text and leaf text do not include the variable's value. An outline cached by heading node also needs to notice when values change without a new heading node.

**Check**

Check stored, missing, empty and host-overridden fields. Change only a stored value and read the outline again. Check multiple headings distinguished only by their fields.

[src/engine/outline.ts:231-239](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/outline.ts#L231-L239) · [src/model/contents/contents-kinds.ts:251-267](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/contents/contents-kinds.ts#L251-L267) · [src/model/contents/contents-kinds.ts:283-291](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/contents/contents-kinds.ts#L283-L291) · [src/model/format/docx.ts:117-129](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx.ts#L117-L129) · [DOCE-FORMAT-9.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L537) · [DOCE-FORMAT-5.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L331) · [Top](#recommended-order)

### F16

**Read a Word title that contains fixed fields** · Medium · Engine probe

**Before**

A Word title consisting of a field showing “Report” returns as an ordinary paragraph with title null. “Case Report” with the same field returns title “Case”. The body data still contains “Report”.

**Proposed**

Recognize fixed fields as title content and derive the returned title from the visible text after resolving unambiguous cached values. Keep the live field in the heading.

The title reader counts plain text before the cache is applied. Hosts naming files from the title or using title detection during composition will get fuller titles.

**Check**

Check a field alone, mixed text, repeated keys, conflicting results, discard mode and title formatting on the next export.

[src/import/docx/docx-paragraph.ts:155-166](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/docx-paragraph.ts#L155-L166) · [src/import/docx/docx-resolve.ts:188-204](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/docx-resolve.ts#L188-L204) · [src/import/docx/read-docx.ts:324-340](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/read-docx.ts#L324-L340) · [DOCE-IMPORT-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L39) · [Top](#recommended-order)

### F17

**Distinguish Markdown rules from metadata** · High · Engine probe

**Before**

Import a Markdown rule of three dashes, a Scope heading and “Pay 20 now.”, another rule, then “Details below.”. Only “Details below.” remains. There are no warnings.

**Proposed**

Require recognizable metadata before stripping a leading fenced block by default. Preserve ambiguous rules and body text. Offer explicit preserve or strip options for known inputs.

The current expression treats everything up to the next fence as front matter. Existing hosts relying on removal of arbitrary metadata should select the explicit strip mode.

**Check**

Check paired rules, real YAML properties, a Markdown heading, blank lines, an unclosed fence and the writer's own metadata.

[src/model/format/markdown-read.ts:94-99](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/markdown-read.ts#L94-L99) · [DOCE-IMPORT-4.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L197) · [Top](#recommended-order)

### F18

**Use the same heading boundary for review and extraction** · High · Engine probe

**Before**

Start Terms in section one. Put “Continuation” at the start of section two, before the next peer heading. The outline and authored comparison include Continuation. Selecting Terms for export omits it.

**Proposed**

Expose an explicit choice between section-only and full heading spans. Use the full span when exporting what was reviewed. Retain section-only as the compatibility default for selection.

Automatically widening a selection might disclose text from a section a caller assumed was excluded. Keep existing callers safe and let them request a matching scope.

**Check**

Compare the same IDs across the three APIs, including nested headings, intervening titles, empty sections and both boundary choices.

[src/import/select-content.ts:13-23](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/select-content.ts#L13-L23) · [src/import/select-content.ts:41-44](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/select-content.ts#L41-L44) · [src/document/authored-content.ts:91-108](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/document/authored-content.ts#L91-L108) · [src/document/stored-outline.ts:59-70](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/document/stored-outline.ts#L59-L70) · [DOCE-IMPORT-3.4](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L172) · [DOCE-FORMAT-9.12](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L528) · [DOCE-FORMAT-9.13](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L537) · [Top](#recommended-order)

### F19

**Preserve deliberately unnumbered Word headings** · Medium · Engine probe

**Before**

Export an unnumbered Preface and a numbered Intro. Read the Word file and compose it again. Preface now has number 1 and Intro shifts to 2.

**Proposed**

Encode an explicit Word numbering override for a deliberately unnumbered heading. Restore numbered false on reading that override while leaving ordinary Word headings under template control.

The writer represents an explicit exception by absence of numbering properties. The importer cannot distinguish that from an ordinary heading. Number-based citations and later counters can change.

**Check**

Re-export Preface and Intro with contents and compare heading labels and following object counters. Test generic Word styles and custom styles separately.

[src/model/format/docx/paragraphs.ts:83-101](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/paragraphs.ts#L83-L101) · [src/import/docx/docx-paragraph.ts:106-126](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/import/docx/docx-paragraph.ts#L106-L126) · [DOCE-FORMAT-5.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L275) · [DOCE-IMPORT-2.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/IMPORT.md?plain=1#L39) · [Top](#recommended-order)

### F20

**Include signer names in text and Markdown** · High · Engine probe

**Before**

“Signed by Ann Lee” using the signature node is intact in Word and static print. Markdown and getStoredText return only “Signed by ”.

**Proposed**

Write the visible signer label as escaped text in Markdown and as plain text in the stored reading. Keep image data, internal IDs and approval metadata out.

Hosts using search indexes, accessible text or archival Markdown will see names currently omitted. The text alone does not verify approval.

**Check**

Check missing, empty and formatted names, a signature vector and a suggested deletion. Confirm that names alone are included.

[src/model/format/markdown/inlines.ts:120-149](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/markdown/inlines.ts#L120-L149) · [src/document/accepted-text.ts:16-19](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/document/accepted-text.ts#L16-L19) · [src/engine/search-text.ts:59-69](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/search-text.ts#L59-L69) · [DOCE-FORMAT-4.1](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L165) · [DOCE-FORMAT-9.2](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L458) · [Top](#recommended-order)

## Host integration

Decide how to handle faulty ID generators and how a host can verify the UI package.

[H4](#h4) · [H5](#h5)

### H4

**Bound and validate host ID callbacks** · High · Engine probe

**Before**

Give assignStoredIds or copyDocumentFile two paragraphs and a callback returning a0000001 repeatedly. The probe stopped each after 10,001 calls. Giving each element a distinct “custom-1” style ID succeeds even though checkStoredIds immediately reports both invalid.

**Proposed**

Use one allocator for both operations. Reject malformed IDs with a clear error and bound retries for a callback that never produces a fresh ID. Keep ordinary collision recovery.

This requires an incorrect host callback. Today it can hang synchronous composition or return an invalid document. Hosts with custom ID shapes will need the documented eight lowercase hexadecimal digits.

**Check**

Use deterministic sequences including valid collisions, exhausted generators and malformed results. Preserve all original inputs on failure.

[src/model/format/document-format-ids.ts:87-103](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/document-format-ids.ts#L87-L103) · [src/model/format/document-format-ids.ts:160-167](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/document-format-ids.ts#L160-L167) · [src/model/element-id.ts:5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/element-id.ts#L5) · [DOCE-EDITING-1.6](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/EDITING.md?plain=1#L42) · [Top](#recommended-order)

### H5

**Identify the installed UI commit in an archive install** · Medium · npm install

**Before**

On npm 11.9.0 both the editor and a clean store-only host resolved UI Components to ef9e9fc. The installed package reported version 0.1.0 without gitHead. The editor’s installed source, tools, specifications and executables matched the checkout across 2,028 files. A host inspecting the manifest alone cannot tell these revisions apart.

**Proposed**

Have the UI package verify how npm identifies a prepared GitHub archive. Stamp a commit only with trustworthy evidence from that package. Where no such evidence exists, publish a documented resolution check for the host and describe the limitation in UIC-LABS-1.13.

The UI helper accepts a checkout root or a resolved URL ending in a hash and a full commit. An archive can lack both. The sync patch checks npm’s installed resolution and verifies the optional stamp. Changing the UI package’s metadata contract is a separate decision.

**Check**

Exercise a fresh npm install and a locked reinstall for a Git checkout and a GitHub archive. Check absence, mismatches and an archive inside a different repository. Never use the host repository’s commit.

[UI Components / scripts/lib/git-head.mjs:20-36](https://github.com/FlamboyantEngineer/ui-components/blob/ef9e9fc17e60dd1a8402d883fb67adebcd626d91/scripts/lib/git-head.mjs#L20-L36) · [UI Components / scripts/lib/git-head.mjs:51-55](https://github.com/FlamboyantEngineer/ui-components/blob/ef9e9fc17e60dd1a8402d883fb67adebcd626d91/scripts/lib/git-head.mjs#L51-L55) · [UI Components / scripts/prepare.mjs:1-12](https://github.com/FlamboyantEngineer/ui-components/blob/ef9e9fc17e60dd1a8402d883fb67adebcd626d91/scripts/prepare.mjs#L1-L12) · [scripts/check-consumer.mjs:21-28](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/scripts/check-consumer.mjs#L21-L28) · [DOCE-ENTRY-2.7](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/ENTRY-POINTS.md?plain=1#L93) · [Top](#recommended-order)

## Performance

Reduce repeated work while keeping document output and position mappings unchanged. P16 covers a separate pagination cost.

[T6](#t6) · [T7](#t7)

### T6

**Use constant-time Word bookmark lookup** · Medium · Work count

**Before**

Each new bookmark scans all earlier written IDs. A probe counted 499,500 comparisons for 1,000 distinct targets and 49,995,000 for 10,000.

**Proposed**

Keep a Set of written IDs. Use has to test membership and size for the bookmark number after insertion.

The lookup is local to one export. Bookmark names, numbering and public output should remain unchanged.

**Check**

Compare complete XML for repeated and distinct targets, contents links and hidden targets. Count lookups at both outline sizes.

[src/model/format/docx/bookmarks.ts:76-90](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/model/format/docx/bookmarks.ts#L76-L90) · [DOCE-FORMAT-5.10](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/FORMAT.md?plain=1#L310) · [Top](#recommended-order)

### T7

**Build the reading with hidden revisions in one pass** · Medium · Work count

**Before**

Give each short paragraph a separate suggested deletion of “old ” between “Lead ” and “now”. At 100, 200, 400 and 800 changes the marked final reading made 24,950, 99,900, 399,800 and 1,599,600 extra position mappings after the resolved reading. Doubling the changes quadrupled this work.

**Proposed**

Keep hidden inline content while resolving structural changes or build the missing ranges and offsets in a single ordered pass. Preserve the displayed text, revision bars and exact source positions in every reading.

Each restored range maps through the previous changes. The cache helps repeat reads of the same document. A new document after typing needs another pass. The measurement counts calls and does not predict the same factor in total latency.

**Check**

Compare the existing and new document and mappings at every position in short examples. Exercise mixed structural edits, several changes in one paragraph and adjacent ranges. Count map calls on a fresh document at each size and check edit latency.

[src/engine/suggestion-reading.ts:61-89](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/suggestion-reading.ts#L61-L89) · [src/engine/suggestion-reading.ts:106-114](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/src/engine/suggestion-reading.ts#L106-L114) · [DOCE-EDITOR-6.5](https://github.com/FlamboyantEngineer/document-editor/blob/3a61d439dc8486b1a1e6a677fe99f7d909e5e3e2/specs/DOCUMENT-EDITOR.md?plain=1#L522) · [Top](#recommended-order)
