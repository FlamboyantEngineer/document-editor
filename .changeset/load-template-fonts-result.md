---
'@flamboyantengineer/document-editor': patch
---

`loadTemplateFonts` now types its promise as the font adapter's result (the families loaded), where it said `unknown`.
