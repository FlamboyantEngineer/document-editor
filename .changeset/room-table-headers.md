---
'@flamboyantengineer/document-editor': minor
---

Header rows and columns reach every writer in a room. A room holds a header cell as a plain table cell marked `#header`, so making cells header cells, or plain again, is an attribute change that merges with other writers' typing and reaches later readers; a room's guard knows `#header` on a cell and refuses a shared type named for the header cell. An empty cell a row holds none of reads as a header cell in a header row or header column. A writer never sends a cell that names a column its table does not hold, a table inside a cell is read again when a writer's change leaves it otherwise than the room reads it, and a table's `columns` record lists its columns in their order for every writer.
