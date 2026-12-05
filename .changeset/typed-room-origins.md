---
'@flamboyantengineer/document-editor': minor
---

Room callbacks name what they pass instead of `unknown`. A change's origin is a `RoomOrigin` (`WeakKey | string | number | null`, exported from `./host`): `RoomConnection.isRemoteOrigin`, the sync options' `isRemoteOrigin` and `restoreRoomDraft`'s `origin` take it, and an origin Yjs records of any other kind reads as `null`. The sync options' `onUnreadable` receives an `Error` (a thrown non-error is wrapped, with the thrown value as its `cause`). `PresenceAwareness.getStates()` returns `Map<number, Fields>` and `setLocalStateField` takes the published presence values. `CommentMeta` is `Fields`, the same plain record of values.
