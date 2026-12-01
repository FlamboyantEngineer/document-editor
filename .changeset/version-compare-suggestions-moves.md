---
'@flamboyantengineer/document-editor': minor
---

Version comparisons read pending formatting suggestions like other suggestions: rejected, a run or block reads with the formatting recorded before the suggestion, so it is no change; accepted, a suggested split reads as accepting it leaves it. A block that moved and changed is a `move` marked `modified`, with its words marked as a modification's, and counts as both a move and a modification. Blocks without element ids are matched only inside the same container, so a new table's caption is no longer a move of a deleted table's.
