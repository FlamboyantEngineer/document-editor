---
'@flamboyantengineer/document-editor': patch
---

A line that ends at an inline node wider than its column, such as a whole abbreviation or a long mention in a narrow table cell, no longer draws an empty line after it. A line that ends at an inline node and the spaces after it now ends with the empty `de-forced-lines__end` element after those spaces, and the reference stylesheet draws that empty end taking back more room than any line takes (`.de-forced-lines__end:empty::before`), so the browser never breaks before it. A host stylesheet that draws forced lines on its own needs the same rule.
