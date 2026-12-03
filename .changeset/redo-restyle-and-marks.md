---
'@flamboyantengineer/document-editor': patch
---

A redo after another writer changed the same place now keeps their work: a redone paragraph break no longer writes back words they deleted, a redone suggested deletion or join puts back only its marks, so their deletions and pending deletions stay, and words typed again under another writer's pending deletion come back without its mark.
