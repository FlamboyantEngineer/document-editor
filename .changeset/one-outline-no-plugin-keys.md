---
'@flamboyantengineer/document-editor': minor
---

One outline entry, one function per input (review API-4): `OutlineEntry` (element id, level, text, number) is extended by `EditorOutlineEntry` (was `OutlineEntry`), `StoredOutlineEntry` and `PageOutlineEntry` (was `SnapshotOutlineEntry`). `documentOutline` → `listOutline`, `storedOutline` → `listStoredOutline`, `snapshotOutline` → `listPageOutline`, and the handle's `snapshotOutline()` → `listPageOutline()`. `outlineHeadings` and `OutlineHeading` are internal.

No entry exports a plugin key (review API-5, DOCE-ENTRY-3.3): `documentSectionsKey`, `editLockKey`, `embedsKey` and `typingRulesKey` are internal; read plugin state through its reader and change it through the plugin's commands. `npm run check:entries` refuses an exported plugin key.
