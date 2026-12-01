---
'@flamboyantengineer/document-editor': patch
---

Reading a Word document counts what it makes against the limit on the document read as it goes, so a small file whose markup multiplies, such as a cell spanning a thousand columns in each of many rows or a note cited many times, is refused before it is built. A table with no cell is left out with a warning, and the reader fits what it gives to the schema's content rules as its last step, so the editor reads every document it gives.
