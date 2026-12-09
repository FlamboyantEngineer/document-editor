---
'@flamboyantengineer/document-editor': patch
---

Comparing a version with itself answers at once, and comparing versions of one state takes the older version's reading of every block they share instead of reading it again, with each container read once for the blocks in it: about 40% faster on a long document.
