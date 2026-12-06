---
'@flamboyantengineer/document-editor': minor
---

The editor handle has one shape: every member is a method, and what only labs and tests read sits under `debug`.

- `handle.view` is now `handle.view()`.
- `scrollToElement(id)` is removed: `select({ elementId: id, from: 0, to: 0 })` puts the caret at the element's start and scrolls it into view.
- One snapshot call: `exportSnapshot(options)` now resolves once the pages are ready to print (it was `exportSnapshotAsync`); the synchronous `exportSnapshot` is gone.
- `layoutStats`, `textLines` and `drawAllLines` moved to `handle.debug` (`DocumentEditorDebugHandle`).
- `documentSnapshotWhenReady` is now `createDocumentSnapshot`; the synchronous snapshot builder is internal.
- `CONNECTION_STATUS_LABELS` is now `DEFAULT_CONNECTION_STATUS_LABELS`, like the other default label sets.
