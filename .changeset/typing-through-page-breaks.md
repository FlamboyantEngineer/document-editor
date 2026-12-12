---
'@flamboyantengineer/document-editor': patch
---

Keep the caret, selection and formatting in the document body when editing across page breaks. Restore Shift+Enter, preserve checklist identity, and keep line breaks and list numbers through the clipboard. Empty pastes leave the selection intact. Editing inside a table cell keeps the original ids in untouched cells and avoids rescanning the table on Enter.

Keep fractional line heights through page splits, fit nested content to its available space and wrap generated numbers on the measured lines. Recompute cached page layouts with layout key version 31. The stored document format is unchanged.
