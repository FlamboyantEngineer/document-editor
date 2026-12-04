---
'@flamboyantengineer/document-editor': patch
---

Formatting a whole long document, and undoing it, is faster in the pages view: a mark mirrored onto the pages no longer grows the position map, plugins that follow a change find the nodes it reached in one walk of the document, a layout's block patches are not mapped through each other, and the comment anchors rebuild as soon as a change is too large to follow.
