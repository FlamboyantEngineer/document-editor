---
'@flamboyantengineer/document-editor': patch
---

A wrapped line that ends at inline math, an image, a footnote marker, a mention or a variable ends with an empty `de-forced-lines__end` element after the node, so typeset math no longer grows its line; a split part's last line draws no line feed, so a part that ends at such a node adds no empty line. The reference stylesheet's `de-forced-lines__hyphen` now draws the hyphen alone, and the line feed only together with `de-forced-lines__end`: a host stylesheet that kept the old rule (`content: '\2010\A'` on the hyphen alone) draws an empty line at a part's end and should split it the same way.
