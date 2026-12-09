---
'@flamboyantengineer/document-editor': minor
---

A change the edit lock refuses, such as typing, Delete, Enter, cut, paste or formatting over a selection that reaches a locked block, now tells the writer: the editor's banner says "Part of the selection is locked, so nothing changed". The refusal's reason is `locked` (`getSuggestionRefusal`), and the banner's title is the new `editLocked` label. What the lock refuses is unchanged.
