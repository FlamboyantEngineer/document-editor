---
'@flamboyantengineer/document-editor': patch
---

The status bar's parts, the people's avatars and the banners select what they show from the editor's store and draw only when it changed: a letter typed inside a word draws none of them. The words are counted once per document, the page count follows each layout on its own, and the proofing status counts its issues without listing them (`countDocumentIssues`).
