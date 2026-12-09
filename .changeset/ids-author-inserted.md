---
'@flamboyantengineer/document-editor': patch
---

The element ids attribute an element to the writer only when the writer's change inserted it, or wrapped content in it (review ID-1). An element given an id only because it had none keeps its author: clearing formatting, typing `- ` or inserting a table no longer signs every unidentified element of the document with the writer.
