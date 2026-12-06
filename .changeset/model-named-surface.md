---
'@flamboyantengineer/document-editor': minor
---

`./model` lists its names and exports 341 (was 451); `./collab` exports 55 (was 60). The names no spec makes public are internal now: the schema's attribute and node-name constants (`DATA_ID_ATTR`, `PARAGRAPH_LEVEL_ATTR`, `LAYOUT_SECTION_NODE`, …), the object-layout, caption, numbering-resolution and signature-vector helpers, `splitTextNode`, `containerOverhead`, `makeWhole` and the like, and from `./collab` `COMMENTS_TYPE`, `META_TYPE`, `readAwarenessPeers`, `readRoomGeneration` and `AwarenessChanges`. `BulletKeyword` and `AbbreviationReferenceAttrs`, which nothing used, are removed. `BASE_TEMPLATE_ID`, `FULL_CAPABILITIES` and `READ_ONLY_CAPABILITIES` stay, now named in their specs.
