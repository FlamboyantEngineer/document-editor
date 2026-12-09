---
'@flamboyantengineer/document-editor': patch
---

Blocks pasted where the edit lock covers them, and embeds inserted or pasted whole, get element ids: the change that gives ids is no longer refused by the edit lock or the embed and script filters. An inserted embed stays selected, and an embed update that brings the same content again is still recognized once its table has column names.
