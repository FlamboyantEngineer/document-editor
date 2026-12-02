---
'@flamboyantengineer/document-editor': minor
---

While comparing versions, a press on a deleted block puts the caret beside it and selects nothing across it, and End and Home keep to the line beside deleted words in the web layout. An edited caption pairs with the caption of the same table, figure or code block however much its text changed, and a change shown over several blocks counts once: a table row that moved whole is one move, and a code block deleted or inserted with its caption is one change (`VersionChange.countsWith`).
