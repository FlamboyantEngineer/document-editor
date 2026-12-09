---
'@flamboyantengineer/document-editor': minor
---

Element ids are given when a document opens, not repaired by its first edit (review ID-1). A store session gives every element without an id of its own one as it reads the document, before the editor state exists, attributed to nobody: no change, no undo entry, and the document stays clean until the writer's first save writes the ids.

Removed: the `repairIds` prop and `DocumentEditorIdRepair`, `repairElementIds`, `ELEMENT_IDS_REPAIR` and `hasUnidentifiedElements`. A host that builds an editor state itself passes its document through `withElementIds` first. The `{{key}}` text repair the prop also ran is now its own prop, `repairVariableTokens`, and gives the variables it makes their ids.
