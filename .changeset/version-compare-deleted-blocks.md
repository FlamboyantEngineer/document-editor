---
'@flamboyantengineer/document-editor': minor
---

Deleted blocks in a version comparison show between the newer version's blocks, each of its own kind: a deleted list item in its list, a deleted table row in its table, a deleted heading at its level, struck, out of the numbering and not editable. Each deletion's `shown` gives where they show and what. `versionChangeDecorations` takes `{ display, blocks }`, and `createVersionChanges` takes `deletedBlocks` (`blocks`, the default, or `lines`, the deleted text inside the neighbouring block). The document editor shows them as blocks in the web layout; pages still lay their text out in the neighbouring block.
