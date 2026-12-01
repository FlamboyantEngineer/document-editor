---
'@flamboyantengineer/document-editor': minor
---

A page header or footer whose content is taller than a third of the page between its margins is laid out and drawn at that third, the rest cut off, so the page keeps room for its text; the template's own fixed height still holds. Layouts report the regions they cut off (`clippedRegions(tr)`), and the document editor, the template workspace's preview included, shows a `regions-clipped` warning banner. The stylesheet reads the limit from `--doc-page-region-max-height`.
