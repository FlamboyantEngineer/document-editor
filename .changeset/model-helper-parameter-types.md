---
'@flamboyantengineer/document-editor': minor
---

`findDocumentLayoutPreset` takes a preset id as a string, `normalizeCaptionContinuedSuffix` takes the suffix text as a string, and `objectLayoutCss` takes the stored layout as a string or null, instead of any value. Callers holding an unchecked value narrow it first.
