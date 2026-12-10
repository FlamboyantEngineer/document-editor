---
'@flamboyantengineer/document-editor': minor
---

`encodeRoomDocument` and `writeRoomDocument` take `pageTemplate` as `updateRoomDocument` does, seeding each page header and footer from the pinned template. `createDocumentSections` takes `enabled`: the editor of a writer who may only comment or suggest sets no page header or footer and keeps them as they were through that writer's own changes.
