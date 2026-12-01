---
'@flamboyantengineer/document-editor': patch
---

A paragraph split across pages whose first part's last line ends with a space inside inline code, such as justified bold code in a list item before a footnote, no longer has its last word wrapped onto a line of its own: that space is marked `de-forced-lines__part-end`, which the reference stylesheet keeps fitting, as it does the empty end after an inline node. Inline code directly in a paragraph now keeps its padding on each of its lines, as the layout engine counts it, as inline code inside another mark already did.
