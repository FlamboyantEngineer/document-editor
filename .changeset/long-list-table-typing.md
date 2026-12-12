---
'@flamboyantengineer/document-editor': patch
---

Typing in one long list or table no longer costs more the longer it is. The pages keep each table cell, table row and list item laid out by node and lay out again only the part typed in; a table of single cells is measured row by row without its grid; typing at a line's end inside a part of a split block no longer rebuilds the whole projection map; a continued table part no longer asks for a layout of the pages on every key; and the walks that asked whether a block holds a suggestion, a sized node, a deleted copy, a script or a code block are kept by node.
