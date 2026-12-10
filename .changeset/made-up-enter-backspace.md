---
'@flamboyantengineer/document-editor': patch
---

The key handlers take the Enter and Backspace that ProseMirror reads from a change of the page's text, as a phone's keyboard makes, as plain keys: they no longer throw, so Enter splits the block and Backspace joins it.
