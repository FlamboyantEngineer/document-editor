---
'@flamboyantengineer/document-editor': patch
---

The guard on forced lines (`findWrappedLines`) counts an empty code line whose row overlaps the next one, instead of reporting a code block that starts with or holds an empty line as wrapped.
