---
'@flamboyantengineer/document-editor': minor
---

`withElementIds(doc, { author, newId })`, exported beside `assignElementIds`, returns a document with the ids `assignElementIds` would give it, made with the same `newId` calls in the same order, without a step per element. Converting a document for a shared room, checking whether a saved document needs its ids repaired and the template preview use it, so a document without ids no longer costs one step per element there. A template table whose cells disagree about column widths is now fixed in the preview on its first edit rather than when the preview opens.
