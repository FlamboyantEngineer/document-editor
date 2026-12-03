---
'@flamboyantengineer/document-editor': minor
---

A shared document reads every table by its columns (DOCE-TABLES-1.8). Tables name their columns (`columns` on the table, `column` on each cell), which the element ids give them and the document file does not store. Two writers who change a table's rows and columns at the same moment end with the same even table, and nothing is written to make it so. A row reads an empty cell where it holds none of a column, a word typed in a column deleted at the same moment goes with the column, and two writers who type in the same unwritten cell keep both texts. The repair that made uneven rows even again is removed. An undo of a column added after another writer typed in it keeps the table whole, and an undo of a row or column change takes back only its own rows, columns and cells, leaving a column or row another writer added since.
