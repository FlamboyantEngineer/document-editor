---
'@flamboyantengineer/document-editor': minor
---

A draft the host cannot keep is told. `SessionStatus.draft` reads `kept`, `failed` or null in store and room mode, and the first draft the host refuses or rejects is told once per session through the host's `feedback`, with the new session option `labels.draftNotKept` (default in `DEFAULT_SESSION_LABELS`). `keepRoomDrafts` takes `onKept` to report each write. The session lab shows the draft status and can fail the next draft.
