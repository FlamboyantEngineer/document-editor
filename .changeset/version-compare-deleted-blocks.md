---
'@flamboyantengineer/document-editor': minor
---

Deleted blocks in a version comparison show between the newer version's blocks, each of its own kind: a deleted list item in its list, a deleted table row in its table, a deleted heading at its level, struck, out of the numbering and not editable. Each deletion's `shown` gives where they show and what. The document editor shows them so in the web layout and on the pages, where each is laid out as a block of its own that the pages count and break around, with its bar in the column of the others; joining the pages drops them (`isDeletedCopy`).
