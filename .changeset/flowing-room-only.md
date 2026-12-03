---
'@flamboyantengineer/document-editor': patch
---

Rooms hold their content on the flowing layout only: the tree layout and the repairs it needed after splits and joins made at once are gone, so `createCollabSync` no longer takes `layout` or `unconfirmedUpdates`.
