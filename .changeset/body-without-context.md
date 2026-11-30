---
'@flamboyantengineer/document-editor': patch
---

The editor hands its document to the surface as a child instead of through a React context, so typing changes no context value and React no longer searches the comment cards for readers on every key.
