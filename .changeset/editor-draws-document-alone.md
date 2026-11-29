---
'@flamboyantengineer/document-editor': patch
---

A state draws the editor and the document alone: the surface around the document, with its frame, banners, menus and dialogs, keeps its props from one state to the next while the host's props stay the same. A host that keeps the props it gives the same (memoized objects and callbacks) draws none of it on a keystroke.
