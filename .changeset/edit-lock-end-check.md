---
'@flamboyantengineer/document-editor': patch
---

The edit lock looks for the text block at the end of a range only when that end is locked, so checking a change over many blocks no longer walks the blocks once per block.
