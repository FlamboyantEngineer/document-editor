---
'@flamboyantengineer/document-editor': patch
---

The reference stylesheet no longer has the page before and the page after one holding the selection skip their layout. An arrow key pressed in the moment after a scroll showed the caret's page, before the browser had laid out the pages around it, jumped over the next page and put the caret or the selection's end on a page farther away.
