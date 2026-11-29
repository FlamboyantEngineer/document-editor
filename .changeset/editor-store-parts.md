---
'@flamboyantengineer/document-editor': minor
---

The editor's context reaches the parts inside the editor through its store rather than through React context values made for each state, so a typed letter no longer makes React search every component under the editor for readers. `useDocumentEditor` and `useDocumentEditorState` now draw their caller in a render after the one that draws the document wherever it sits, side panels included, as the toolbar and status bar already did. The context's `run` keeps its identity from one state to the next, and the side panels stay the same while a host writes the same `comments` inline.
