---
'@flamboyantengineer/document-editor': patch
---

Two blocks that two writers' changes leave with the same id and the same content, as two empty paragraphs near a table, no longer keep a repeated id: the later one takes a fresh id like any other repeated block.
