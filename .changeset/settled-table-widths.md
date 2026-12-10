---
'@flamboyantengineer/document-editor': patch
---

The stored-file reader keeps a table's column widths only when every column has one, and otherwise drops them with a problem, so the editor no longer evens them out in the name of the first writer who changes the table.
