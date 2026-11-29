---
'@flamboyantengineer/document-editor': patch
---

`DocumentCommentsPanel` reads the editor it is inside, or the `context` it is given, as parts of it and draws again only when its cards, counts or the card at the caret change, so typing elsewhere draws none of it.
