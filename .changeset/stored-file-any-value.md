---
'@flamboyantengineer/document-editor': minor
---

`readDocumentFile` takes any parsed value and throws nothing but a `DocumentFormatError`. A lenient read leaves out and lists a section that is no record, a section or document setting of the wrong kind (such as a page header whose content is no list, which the Word writer could not write) and a node whose own shape is no stored node's, so a file with one damaged node opens and is written back as a stored document `isDocumentFile` accepts.
