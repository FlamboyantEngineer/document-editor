---
'@flamboyantengineer/document-editor': patch
---

The search pane keeps the query the reader typed: one typed as the editor opens, before the pane
has the editor's view, is searched once the view is there instead of being dropped, and the box
shows the typed query until the editor's state shows it rather than falling back to the query
before for a moment after each pause.
