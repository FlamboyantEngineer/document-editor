---
'@flamboyantengineer/document-editor': minor
---

Open shared documents with `createRoomSession` or `useRoomSession` from the new `/room` entry. Upgrade room clients, servers and guards together before moving content. Moves now preserve concurrent typing, and room drafts keep template choices and unresolved conflicts. Store sessions keep their existing entry and can omit the room dependencies.

Page layout, copy, search and print follow the selected reading. Custom pagination rules must make progress when splitting. Word import preserves heading prefixes and cached values by default. See `docs/MIGRATION.md` for these and other changes to the editor API.
