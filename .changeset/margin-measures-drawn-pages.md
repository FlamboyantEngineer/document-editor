---
'@flamboyantengineer/document-editor': patch
---

The comments margin reads the boxes only of anchors on pages the browser draws. Anchors on pages it skips far from the viewport are placed from where they were on their page and measured a few at a time while the browser is idle, so an Enter that moves the pages beside 500 threads no longer freezes the editor for most of a second.
