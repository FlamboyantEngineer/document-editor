---
'@flamboyantengineer/document-editor': minor
---

`ServedFonts.measureContext` now gives a `TextMeasureContext`, the exported interface of what the text engine measures through, instead of a Canvas 2D context type. Canvas 2D contexts still fit it, and so does the font-file measurer's context, without a type assertion. Pretext is pinned to the fork's 1.0.0-fe.10, whose `MeasureContext` names only what Pretext reads.
