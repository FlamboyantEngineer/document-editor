---
'@flamboyantengineer/document-editor': patch
---

The edit lock checks a range by the sections it reaches instead of position by position, and checks an undo once, so bold over a whole long document and its undo no longer block for many seconds. `anyLock` now comes from the edit lock's module; its export from the package is unchanged.
