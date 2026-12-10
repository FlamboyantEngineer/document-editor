---
'@flamboyantengineer/document-editor': patch
---

`writeMarkdown` and `writeDocx` bound a stored cell's column and row span to the table, so a raw stored file with a huge span no longer throws or runs out of memory.
