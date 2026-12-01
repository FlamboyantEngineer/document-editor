---
'@flamboyantengineer/document-editor': patch
---

Word import handles tracked changes beyond text: accepted, a deleted paragraph mark joins its paragraph to the next and a deleted table row goes; kept, row changes become suggestions on the row's text, and paragraph-mark and formatting changes are applied with a new `review-change-applied` warning.
