---
'@flamboyantengineer/document-editor': minor
---

`DocumentCommentsPanel` reads the editor it is inside as parts of it and draws again only when its cards, counts or the card at the caret change, so typing elsewhere draws none of it. Its `context` prop is removed: the panel always lists the threads of the editor holding it.
