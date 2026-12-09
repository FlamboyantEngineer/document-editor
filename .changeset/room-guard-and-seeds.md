---
'@flamboyantengineer/document-editor': minor
---

A stored suggestion must name its writer and have an id (its own or its thread's), one rule shared by the stored-format reader and a room's write guard: `readDocumentFile` refuses one under the default policy, leaves it out under `drop` and keeps it, listed, under `keep`. `documentToYjs`, `writeRoomDocument` and `updateRoomDocument` refuse a document that keeps one, by name, and `documentToYjs` refuses a seed its guard would refuse. The guard now admits a template pin without a revision, which every room seeded from such a document used to refuse whole.

`createRoomChangeWatch` and its types (`RoomChange`, `RoomChangeActor`, `RoomChangeOptions`, `RoomChangePermission`, `RoomChangeWatch`) are removed from `./collab`: nothing used them, and a room server judges an update with `createRoomChangeGuard(...).check`.
