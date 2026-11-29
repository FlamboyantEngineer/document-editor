---
'@flamboyantengineer/document-editor': patch
---

Faster typing with no change to pages, sizes or layout keys: a layout after a typed letter builds the key of the typed block only and measures only the pages it lays out, and the pages' copy of a typed paragraph and the source's share one layout of its lines (DOCE-PAGINATION-11.16). The engine's line readers return the lines they record in place of writing them into a shared recorder.
