---
'@flamboyantengineer/document-editor': patch
---

A split paragraph's or heading's part is drawn on exactly the whole block's lines: a part that the next page continues is laid out with that page's part after it, so a split inside inline code no longer draws one line more than its page planned, and the part's last line has the whole block's width (a soft hyphen it ends at counted). Spaces and tabs that end a block count in its last line's width as before a hard break, as Chromium draws them. A code line longer than a page is split only where a part can start, never among words a comparison inserted.
