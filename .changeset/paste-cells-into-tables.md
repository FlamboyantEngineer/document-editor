---
'@flamboyantengineer/document-editor': patch
---

Cells pasted into a table fill the grid. A spreadsheet range, or any one table on the clipboard, pasted with the caret in a cell fills the cells from there and grows the table, instead of nesting a captioned table in the cell. Pasted cells take the header state of the row and column they land in. Copied cells give plain text with tabs between cells and a line for each row.
