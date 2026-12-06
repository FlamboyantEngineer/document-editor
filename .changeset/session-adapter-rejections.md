---
'@flamboyantengineer/document-editor': patch
---

A session reads an adapter that rejects or throws as an unavailable host: a document whose load, template or capabilities request rejects fails with `load: 'failed'` and `ready` resolves false instead of rejecting and staying `loading`. A conflicting save whose reload rejects keeps the change to save; `save()` and `flush()` never reject. A room draft that cannot be read fails the room open, as a rejected one did.
