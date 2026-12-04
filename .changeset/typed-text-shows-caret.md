---
'@flamboyantengineer/document-editor': patch
---

Typed text keeps the caret in view in both layouts: past the bottom edge as a line wraps, and after the writer scrolled the caret away. On the pages the caret is brought into view on the frame after the key, at most once a frame, with no layout read on the key itself.
