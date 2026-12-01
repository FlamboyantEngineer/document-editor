---
'@flamboyantengineer/document-editor': patch
---

Text typed over a selection inside another writer's suggested deletion is no longer born deleted: it takes the formatting there without the deletion. Text typed over a comment's whole anchor keeps the anchor for everything typed on at the caret, not only the first letter, and a suggested replacement of commented text keeps the thread on the typed text once accepted.
