---
'@flamboyantengineer/document-editor': patch
---

Blocks drawn on the layout engine's lines take their lines' planned height at every zoom and device pixel ratio (`--de-lines-height` on `de-forced-lines`, also in the pages layout's `style`). A line that an image, math or another font makes taller no longer moves the blocks after it by a device pixel at zooms other than 100 percent.
