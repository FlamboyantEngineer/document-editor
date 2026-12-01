---
'@flamboyantengineer/document-editor': patch
---

`writeDocx` writes the document's language and direction (a right-to-left document runs right to left in Word), a template section's own styles as scoped styles its paragraphs take, each footnote's number suffix, the footnote entry spacing and separator settings, and the room a page header or footer takes as the editor reserves it. `readDocx` leaves a note's number suffix out of its text.
