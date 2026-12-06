---
'@flamboyantengineer/document-editor': minor
---

`createAwarenessPresence` takes `isReader`, which tells the reader's own input from what code does (by default the browser's trusted events), and `placed`, which shares the reader's caret from the start. A room-mode `createDocumentSession` passes them on through its `presence` option.
