---
'@flamboyantengineer/document-editor': minor
---

Update references leaves a reference whose text holds a pending suggestion (an insertion, deletion or change of formatting over part of it, or a suggested split) as it reads, and the editor says how many it left in a `references-left` banner (`referencesLeft(count)` label, `getReferencesLeft`).
