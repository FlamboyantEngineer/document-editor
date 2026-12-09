---
'@flamboyantengineer/document-editor': patch
---

The header and footer HTML dialog leaves out the content only a document's body holds (a manual page break, a list of contents, figures or tables, a footnote marker) and says what applying leaves out; `validateTemplateFile` reports such content in a stored template's header or footer.
