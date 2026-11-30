---
'@flamboyantengineer/document-editor': patch
---

The side panels read one block for a letter typed. The contributors (`documentAuthors`, `hasUnattributedText`) and the outline (`outlineHeadings`) now find a new document's writers and headings from its version before, reading only the children it changed. The outline builds its rows again only when the headings it shows change, and the properties pane no longer finds the caret's page.
