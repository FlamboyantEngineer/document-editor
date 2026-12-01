---
'@flamboyantengineer/document-editor': patch
---

The print drawn from the pages' layout (`renderLayoutPrintPage`) and `DocumentViewer` draw each list of contents as the editor shows it, with its rows, page numbers and links. `PagesLayout` carries the lists as `contents`; a layout from an older version draws them empty.
