---
'@flamboyantengineer/document-editor': minor
---

Version comparisons compare a footnote's text as a block of its own, its entry keyed by the footnote's id (`VersionChange.note`): its words are marked in the footnote area with a bar in the content's column, and the block holding its marker is a modification that counts the footnote's change. A deleted footnote's struck marker carries its text as its title (`data-diff-footnote`). `collectVersionBlocks` and `VersionBlock` now come from their own module; the engine's exports are unchanged. A new "Version cases" lab shows the corners of a comparison.
