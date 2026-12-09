---
'@flamboyantengineer/document-editor': minor
---

Version compare pairs blocks whose ids are new only by their kind and text in the same container, in order; the likeness pairing and its pair limit are gone, so a long document with repeated text no longer shows moves or replacements that never happened. Captions keep their ids and count with their object. `assignElementIds` is no longer exported from `./document`: give a built document ids with `withElementIds`.
