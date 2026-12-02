---
'@flamboyantengineer/document-editor': minor
---

A writer who may only suggest no longer loses what they type in their own pending insertion while another reader rejects it. The room refuses that text as a conflict; once the session reloads, it writes the text again as a new pending insertion of the writer's, where the room's text now has its place. `RoomReload` gains an optional `refused`, the refused insertions as the collaboration-tools provider names them, and the collaboration-tools pin moves to the version that names them.
