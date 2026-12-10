---
'@flamboyantengineer/document-editor': minor
---

`readDocumentFile` checks each stored attribute's value against its kind (list starts, heading levels, image sizes, row heights, names) and reports one that is out of range as a problem: the strict default throws a `DocumentFormatError`, the lenient policies drop it.
