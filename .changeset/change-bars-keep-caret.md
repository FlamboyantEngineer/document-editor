---
'@flamboyantengineer/document-editor': patch
---

A key that moves the caret right after typing in a document that shows change bars, such as End or Home while the pages are laid out again, is no longer lost now and then: the editor reads the caret the browser moved before it draws the measured change bars, which put the caret back where it was. A caret that End put at the end of a line on the pages stays there when the editor reads it early.
