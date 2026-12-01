---
'@flamboyantengineer/document-editor': patch
---

A template variable whose word is wider than its line, such as a long title in a narrow table cell or header, is broken at the characters the layout engine broke it at, in the editor, the viewer and print alike, in the body, cells, headers, footers and footnote entries, so the browser no longer breaks it elsewhere. The line table gives `wordOffset` on such lines. What a reader copies and the caret around the variable are unchanged.
