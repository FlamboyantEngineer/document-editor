---
'@flamboyantengineer/document-editor': patch
---

Wherever the caret is sent, the reader sees it, and nothing else moves. Find next and previous, a search pane result, a host's `scrollToElement` and `select`, the outline and the next proofing issue scroll the document's own area to the match or the caret, also while focus is outside the document, and never the editor's root, the host's page or the view sideways. The caret and every revealed match rest clear of the banners: the banner region's height is published as `--de-banners-height`, which the reference stylesheet sets as the document area's top scroll padding.
