---
'@flamboyantengineer/document-editor': patch
---

A forced line that ends with a space in inline code right before a template variable whose value starts the next line marks that space `de-forced-lines__part-end`, so the code's end padding no longer wraps the line and draws an empty line before the value.
