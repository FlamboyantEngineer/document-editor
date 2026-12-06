---
'@flamboyantengineer/document-editor': patch
---

`useDocumentSession` gives null while the session for a new host, document or mode opens, instead of the closed session of the previous document for one render.
