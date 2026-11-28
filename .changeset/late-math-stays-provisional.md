---
'@flamboyantengineer/document-editor': patch
---

Pages laid out with math still pending past the math deadline stay provisional in `pagesLayout()` until a new layout replaces them, also after `whenSettled()` resolves.
