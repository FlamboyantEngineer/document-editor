---
'@flamboyantengineer/document-editor': minor
---

Adapters share one shape (DOCE-HOST-1.32, DOCE-SESSION-3.7). `RoomConnection` is collaboration-tools' room provider shape, so a collaboration adapter returns the provider as it is: `getState()`, `getUnconfirmedUpdates()` and `destroy()` replace `state()`, `unconfirmedUpdates()` and `close()`, `whenSynced` is gone (the session waits on the state), and `roomConnection` and `RoomProviderLike` are removed from `./collab`. Every adapter member is a function property; lists answered or given to a listener are `readonly`; `subscribe` callbacks are named `listener`; `HostError.current` moves to the save's own `DocumentSaveError` (`HostResult` takes the error type as a second parameter); `versions.create` takes a named `VersionCreate`; `font-files` types now live in `font-adapters`.
