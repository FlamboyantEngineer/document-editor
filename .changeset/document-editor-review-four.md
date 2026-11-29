---
'@flamboyantengineer/document-editor': minor
---

Add `createDocumentHistory` for hosts that queue editing transactions and assemble their own ProseMirror plugins. Find replacements now undo separately from subsequent typing. Preserve pending offline edits when opening history, retain nested Word styles and picture descriptions, and correct inline object spacing in the editor and in print. Speed up sparse searches, large outlines and recovery of documents with repeated paragraphs.
