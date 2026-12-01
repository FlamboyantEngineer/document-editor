---
'@flamboyantengineer/document-editor': minor
---

A writer's formatting suggestion no longer replaces another writer's. Each writer's change of a run is a format change of its own, naming the mark types it changes (`changed`) and the format changes it was recorded over (`over`), both stored; one stands beside another (italic over a suggested bold) or over it (unbolding a suggested bold), and each is decided by itself. A formatting change over another writer's suggested block formatting is refused with the new reason `othersFormatting`. The room guard checks each formatting type's change against these records, refuses rewriting another writer's format change or block record except as a decision leaves it, and admits a suggested change of a block's type. A suggestion policy's `decide` is now asked for a reader it does not name too, with `me` null.
