---
'@flamboyantengineer/document-editor': patch
---

Lay text out faster: reserved boxes skip segmenting text whose characters are each a served cluster of their own, block typography is kept per kind of block, and the layout unit's roundings live in one module. No line, page or size moves.
