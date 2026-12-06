---
'@flamboyantengineer/document-editor': minor
---

Sessions give one result shape. `setTemplate` resolves a `HostResult` (a `conflict` when a later change replaced it, `denied` when the reader may not change the pin) and no longer writes the template error to the session's status; `save()` resolves whether nothing is left to save. The `onRoomReload` option and the `reloads` store become one store, `lastReload`, that a host subscribes to. The `signal` option is gone: `close()` stops a session. Document versions name their actions `refreshVersions`, `renameVersion` and `restoreVersion`, as `saveVersion` and `viewVersion` already were. The template update banner says when a move to the newer version failed (`templateUpdateFailed`).
