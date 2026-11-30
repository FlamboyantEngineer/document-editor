---
'@flamboyantengineer/document-editor': patch
---

The comments margin reads the document from the editor's store, and the editor draws the document into a new element of the margin's layer, `de-document-comments__document`, so a key that changes no card draws neither the margin, its layer nor its cards. The element sits between the layer and the document as the layer's first child: a host's sheet that lays the layer out as a grid places it in the document's column, as the reference sheet does (`grid-column: 1`).
