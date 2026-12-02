---
'@flamboyantengineer/document-editor': patch
---

PageDown, PageUp, Mod-Home and Mod-End move the caret by the document's own area: a page down or up, the document moving with the caret and keeping it at its place on screen, or to the document's first or last text, with Shift extending the selection. The document no longer moves sideways and the host's page no longer scrolls on these keys. In a document that cannot be edited the keys only scroll.
