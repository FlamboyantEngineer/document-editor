---
'@flamboyantengineer/document-editor': minor
---

Callbacks and host pages now say what they return. A revision list's and dialog's `onRename` and `onRestore` return `void | Promise<void>`, a headless page's `setContent` resolves with nothing and its `evaluate` runs the print's readiness check, resolving with a `PrintReadiness`, and a ready snapshot's `whenSettled` resolves with a `LayoutState`. A host callback that resolved with a value now drops it, for example `async (key) => { await restore(key); }`.
