# Tables

A document's tables are edited through the plugins `createTableEditing()` returns, which `createDocumentEditing` installs (DOCE-EDITING): cell selections, Tab between cells, column widths dragged by the cell borders, and keys that move rows and columns. In the document editor, handles beside the table under the pointer drag its rows and columns to another place and open their menus. A table the pages split stays whole in the editing state, so a change to its structure reaches every part the pages show.

## DOCE-TABLES-1 - Editing tables

### DOCE-TABLES-1.1 - Moving between cells

Tab shall move to the next cell and Shift-Tab to the previous one, selecting the cell's content so typing replaces it; Tab in a table's last cell shall add a body row after it, whose cells take new element ids, and move into its first cell. Shift-Tab in the first cell, and Tab in the last cell of a view the writer cannot edit, such as a version shown or reading mode, shall do nothing: inside a table neither key reaches the document's own Tab, which indents a list or changes a paragraph's level, and a view the writer cannot edit only moves between cells. Outside a table both keys are left to the document's keys.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`

### DOCE-TABLES-1.2 - Moving a row or column

`moveTableLine(line, to)` shall move a row or column of a table to the index `to`, taking along the rows or columns a merged cell spans, and select it where it lands, as one change. It shall refuse a move that stays in place, leaves the table or lands inside the rows or columns it moves. A moved row keeps its identity and writer, and cells moved across a header boundary take the header or body role at their destination.

Moving a row in a room changes its place by row ID. A writer typing into that row concurrently or after the move shall keep their text, including through Undo and Redo of the move. The same row and cell IDs must occur once, with the original marks.

Implementation: `src/engine/tables.ts`, `src/engine/table-line-moves.ts`, `src/collab/placement-read.ts`
Verification: `src/engine/tables.test.ts`, `src/collab/placement.test.ts`

### DOCE-TABLES-1.3 - Moving from the keyboard

Alt+Shift+ArrowUp and Alt+Shift+ArrowDown shall move the rows the selection covers one row up or down, and Alt+Shift+ArrowLeft and Alt+Shift+ArrowRight the columns it covers one column left or right, refusing a move past the table's edge. The full selected range moves as a contiguous group and stays selected. If a merged cell crosses its boundary, the group includes every line it spans.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`

### DOCE-TABLES-1.4 - Rows and columns as a whole

`selectTableLine(line)` shall select a whole row or column as cells, and `withTableLine(line, command)` shall run a command that acts on the selected cell, such as inserting or deleting a row or column, on that row or column, as one change. A row or column outside the table is refused. A grid position covered by a merged cell selects the cell that covers it, including a row whose cells all begin above it.

If any cell in the line spans just that line along the requested axis, `withTableLine` shall use one so a line command affects the requested line alone, including when the table's edge cell spans it and a neighboring line.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`

### DOCE-TABLES-1.5 - Tables the pages split

The editing state holds every table whole, however the pages split it (DOCE-PAGINATION-7.17), so a change to a table's structure, such as moving, inserting or deleting a column, shall run on the whole table as one change, and every part the pages show shall take it.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`

### DOCE-TABLES-1.6 - Inserting a table

`insertTable({ rows, columns })` shall insert a table of that many rows, the first of header cells, and columns, with a one pixel border (`TABLE_BORDER_1PX_CLASS`) and an empty caption before it in the node holding both (`table_figure`, DOCE-OBJECTS-2.1), in place of the empty paragraph holding the caret or after the top-level block holding it, with the caret in its first cell. A table without rows or columns is refused. The counts must be positive whole numbers whose grid fits a table map. Checking whether insertion is available constructs no cells.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-1.7 - Remote changes

The repair that keeps every row of a table as wide as the table, which comes with cell selections, shall write only after a change that is not remote (`isRemote`, `isRemoteTransaction` by default): a remote change carries its sender's repair already. A table a writer's change left with no cell, such as one a delete across it left with an empty row, which the repair can only delete while the node holding it with its caption needs a table, shall be taken out whole with its caption instead of repaired again after each write.

Implementation: `src/engine/tables.ts`
Verification: `src/engine/tables.test.ts`

### DOCE-TABLES-1.8 - A table read by its columns when two writers change it at once

When two writers change one table's rows and columns at the same moment, such as one adding or deleting a column while the other adds a row, every writer shall end with the same table, every row as wide as the others, and no column a writer deleted shall come back. Nothing is written to make the rows even: the shared document reads every table by its columns.

- A table names its columns: its `columns` attribute maps each column's id to an order key, and each cell's `column` attribute names the column it starts in. Neither is stored in the document file (DOCE-FORMAT): a table is given them when it gets its element ids (`assignElementIds`, `withElementIds`, the element-id plugin after a change that adds, deletes or moves rows or cells). A table that names none takes ids made from its element id and its first row's cells, the same for every writer; a column a change adds takes a new id and a key between its neighbours'; a column that no cell starts in any more is dropped.
- When updating a named table, column naming reads cell starts in one pass over its grid. Each merged cell is read at its top-left position. When the columns' existing keys are already in increasing order, column naming finds those keys in one pass over the columns.
- The editor draws a table whose columns' ids change in place, so a caret in its rows stays where it is after a column is added, split or taken out.
- A shared document keeps the columns one shared attribute per column (`columns.<id>`), so writers who add columns at once keep both, and an undo puts back only its own.
- A row is read by column, in the columns' order: a column the row holds no cell of reads as an empty cell with an id made from the row's and the column's, which is written only when a writer types in it; a cell of a column no longer in the table is not read, so a word typed in a cell of a column another writer deletes at the same moment goes with the column, with no notice, as one typed in a row deleted at the same moment goes with the row; a span over a column the row no longer reaches is cut to the columns there.
- Two cells of one column in one row, as when two writers type in the same unwritten cell at once, read as one cell holding both texts, in the shared document's order, which is the same for every reader. A writer's change of that cell is shared out to the cells it was read from, so each keeps its own text, and suggestions in either stay pending.
- A writer's own change that leaves a table otherwise than the shared document reads it, such as a row with two cells of one column, is written as it reads, and the writer's editor then reads the table again.
- Whether a cell is a header cell reaches every writer and every later reader: a shared document holds a header cell as a plain cell marked `#header` (DOCE-COLLAB-6.10), so a header row or column set or taken away by one writer is set or taken away for all, merges with another writer's typing in its cells at the same moment, and two writers setting it at once agree. A column a row holds no cell of reads as a header cell when the row's other cells are all header cells, or the column's other cells are, as the editor makes a cell it adds to a header row or a header column.
- A writer never writes a cell that names a column its table does not hold, which no reader shows and a room's guard refuses: a step mapped through another writer's change can leave one, as a row added to a table inside a cell that lands between the rows of the table around it, and the writer sends that row without those cells and reads the table again as the room does. A table inside a cell is read again the same way when a writer's change leaves it otherwise than the room reads it, though the table around it kept its shape.
- A table's `columns` record lists its columns in their order, by key and then by id, however a writer came by it: from the room, from their own change or from an undo, so two writers who hold the same columns hold the same record, key for key.
- A writer's undo of a column added after another writer typed in it keeps the table whole, as a table they typed in (DOCE-COLLAB-6.11); an undo of a column deleted brings it back with the other writer's text.
- An undo of a row or column change takes back the writer's own change alone, leaves the table as the shared document reads it by its columns, and takes back only the columns its own change added or removed. A row added and then undone after another writer added a column goes, and their column stays. A column added and then undone after another writer added a row goes, with that row's empty cell in it. A row or column deleted comes back with an empty cell in each column or row another writer added since.
- A room's guard reads a table the same way (DOCE-COLLAB-7.2): a writer who may only suggest may type into an unwritten cell, and their text is their suggestion, but may not add, remove or reorder a column. The guard refuses a cell that names no column, a column the table never held, or one the same change takes out, which no reader would show; it admits a cell of a column another writer took out meanwhile, as a row added at that moment holds. Spans two writers' changes left crossing are read cut, so both writers' changes are admitted.

A room reads row order by the stable row IDs named in a move (DOCE-COLLAB-4.9). Concurrent additions keep their own slots. A missing or ambiguous target shall cause a recoverable conflict. Cell contents remain attached to their shared types as the row moves.

Implementation: `src/model/table-columns.ts`, `src/engine/element-ids.ts`, `src/engine/object-views.ts`, `src/collab/table-read.ts`, `src/collab/table-diff.ts`, `src/collab/table-replay.ts`, `src/collab/delta.ts`, `src/collab/room-layout.ts`, `src/collab/replay.ts`, `src/collab/diff.ts`, `src/collab/guard-shape.ts`, `src/collab/sync-binding.ts`, `src/collab/undo-log.ts`, `src/collab/undo-inverse.ts`, `src/collab/undo-tables.ts`, `src/collab/guard-positions.ts`, `src/collab/placement-read.ts`, `src/collab/placement-write.ts`
Verification: `src/collab/table-columns-room.test.ts`, `src/collab/table-headers-room.test.ts`, `e2e/session-room-tables.spec.ts`, `src/engine/object-views.test.ts`, `e2e/table-selection.spec.ts`, `src/collab/table-columns-guard.test.ts`, `src/collab/table-columns-room-guard.test.ts`, `src/collab/table-columns-undo.test.ts`, `src/collab/sync-convergence.test.ts`, `src/pagination/projection-stranded.test.ts`, `src/engine/tables.test.ts`, `src/collab/placement.test.ts`

### DOCE-TABLES-1.9 - Pasting cells

With the caret in a cell, or cells selected, a paste of cells copied in the editor, or of the cells of one table from elsewhere, such as a spreadsheet's range on the clipboard as HTML, captioned or not, shall paste the cells into the grid from the caret's cell, or into the selected cells, as the table editing pastes cells (growing the table where the cells reach past its last row or column), never nesting a captioned table in the cell (`createCellPaste`, before the table editing). A table pasted outside a table stays a table. Each pasted cell shall take the header state of the place it lands in, whatever it was where it was copied: a header cell where its top left falls in the table's header rows or header columns (`tableHeaders`), a plain cell elsewhere. A smaller pasted grid repeats to fill the selection. Each repetition takes its own destination’s header state, including when the selection crosses from headers into body cells. A cell spanning rows across the top or bottom edge of the pasted cells shall be split at that edge, its lower part staying in its own row of the table, before the cells are pasted, in the same change (`pasteOverSpannedRows`).

Each pasted row span shall stop at the bottom of the selection if it would extend farther. After the paste, the selection shall cover exactly the pasted cells, including when a cell in an earlier row spans the bottom-right corner. A cell beside the pasted area remains outside the selection.

Implementation: `src/engine/cell-paste.ts`, `src/engine/cell-paste-spans.ts`, `src/engine/tables.ts`
Verification: `src/engine/cell-paste.test.ts`, `e2e/table-paste.spec.ts`

## DOCE-TABLES-2 - Table handles in the editor

### DOCE-TABLES-2.1 - Handles

With `showTableHandles` set (it is off by default, as the context menu offers the same actions) and while the editor is editable and not suggesting, the table cell under the pointer shall show a grip beside its row (`de-table-handles__grip`, `data-axis="row"`) and one above its column (`data-axis="column"`), named by the row's or column's number. They stay while the pointer moves onto them, during a drag and while a grip's menu is open, and go when the pointer leaves the editor. On a table the pages split, each grip sits beside the row or column of the part under the pointer, and the rows other parts draw get none. The handles' layer (`de-table-handles`) covers the editor's body, and each grip publishes the box of its row or column, relative to the layer, as `--de-table-handles-top`, `--de-table-handles-left`, `--de-table-handles-width` and `--de-table-handles-height`. The handles measure the table again only when the cell under the pointer, the table or its place changes, or the document resizes: typing elsewhere with the pointer over a table measures nothing.

Implementation: `src/components/document-editor/table-handles.tsx`, `src/components/document-editor/use-table-target.ts`, `src/components/document-editor/table-geometry.ts`, `labs/reference/editor-chrome.css`
Verification: `e2e/tables.spec.ts`, `src/components/document-editor/use-table-target.test.ts`

### DOCE-TABLES-2.2 - Dragging rows and columns

Dragging a grip more than a few pixels shall drag its row or column: the layer publishes `data-dragging` with the axis, and a drop indicator (`de-table-handles__drop-indicator`) marks the gap nearest the pointer the row or column can move to, as a line across the table placed by the same properties. Releasing there shall move it (DOCE-TABLES-1.2), in every part of a table the pages split; a gap it cannot move to shows no indicator, and releasing there or pressing Escape changes nothing.

Implementation: `src/components/document-editor/use-table-drag.ts`, `src/components/document-editor/table-handles.tsx`, `labs/reference/editor-chrome.css`
Verification: `e2e/tables.spec.ts`

### DOCE-TABLES-2.3 - A grip's menu

Pressing a grip, without dragging it, shall select its row or column and open its menu: insert a row above or below (a column to the left or right, DOCE-TABLES-3.3), move it one place back or forward, make it a header row (column, DOCE-TABLES-3.8), and delete it. Each entry is disabled while it cannot run and returns focus to the document.

Implementation: `src/components/document-editor/table-actions.ts`, `src/components/document-editor/table-handles.tsx`
Verification: `e2e/tables.spec.ts`

### DOCE-TABLES-2.4 - Column widths

While the pointer is on a cell's side border, the editor carries `resize-cursor` and each cell of the column draws a `column-resize-handle`; a scroll of anything the editor sits in forgets the border while no drag runs, and a cell a host's lock covers (DOCE-EDITING) offers no border. Dragging the border between two cells shall resize the column before it and the column after it together, the one giving the other what it takes (`resizeColumns`), so the table keeps its width, neither narrower than `DEFAULT_TABLE_CELL_MIN_WIDTH`. On release the widths are kept in every cell of the whole table (`setColumnWidths`), each cell taking the widths of the columns the table's grid places it in, so a cell beside one spanning rows from above takes its own column's width; a release where it was pressed changes nothing. The drag follows its table through the changes made meanwhile, such as a collaborator's: the widths are kept on the table the border's cell is in at the release, and when that cell is gone, or the table then has another number of columns, nothing is kept and the table shows the widths it had. `setColumnWidths` refuses widths for another number of columns than the table has, so no cell is left with an empty width. Every table writes a column group (DOCE-SCHEMA-3.5), which the resize sizes as it drags, on every part of a table the pages split, found by the table's id. On release the preview widths shall be cleared and the table shall draw from its committed widths, fitted to the available space under Pretext (DOCE-PAGINATION-10.5).

When an edit redraws a column group during a drag, moving the pointer and clearing the preview on release shall preserve the newly drawn sizing.

Implementation: `src/engine/table-resize.ts`, `src/engine/table-border-hover.ts`, `src/engine/object-views.ts`, `src/engine/tables.ts`, `src/model/schema/table-nodes.ts`
Verification: `src/engine/table-resize.test.ts`, `e2e/tables.spec.ts`, `e2e/table-widths.spec.ts`, `e2e/regression.spec.ts`, `src/engine/object-resize.test.ts`

## DOCE-TABLES-3 - Formatting tables

### DOCE-TABLES-3.1 - Aligning cells

`setCellAlignment({ textAlign, verticalAlign })` shall align the content of the selected cells, or of the cell holding the caret, across (left, centre or right), down (top, middle or bottom), or both, keeping what it is not given. The context menu in a cell offers the nine alignments (`Align cells`).

Implementation: `src/engine/table-format.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-format.test.ts`, `e2e/captions.spec.ts`

### DOCE-TABLES-3.2 - Equal columns

`distributeColumns` shall give the columns of the table at the selection equal widths that keep the table's width, on the whole table when the pages split it; it is refused while a column has no width or the widths are already equal. The context menu in a cell offers it. For whole-pixel widths, any remainder is distributed one pixel per column from the first column, including columns covered by merged cells. Repeating the command on those widths changes nothing.

Implementation: `src/engine/table-format.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-format.test.ts`

### DOCE-TABLES-3.3 - Inserting as many as selected

`insertTableLines(axis, side)` shall insert rows above or below the selection, or columns before or after it, as many as the selected cells span, one at the caret, keeping the leading headers leading (DOCE-TABLES-3.8): a row or column inserted before a leading header row or column is a header one, any other is not, and its cells across a column or row of header cells only are header cells. The context menu's and the grips' insert entries use it.

Implementation: `src/engine/table-format.ts`, `src/engine/table-headers.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-format.test.ts`, `src/engine/table-headers.test.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-3.4 - Inserting a table from the keyboard

Mod-Alt-T shall insert a table of three rows and three columns where a new block goes (DOCE-TABLES-1.6).

Implementation: `src/engine/document-editing.ts`
Verification: `src/engine/table-format.test.ts`

### DOCE-TABLES-3.5 - Selecting cells with Ctrl clicks

A Ctrl or Cmd click in a cell of an editable document shall select the cell (`selectCellTo`), or, while cells of the same table are selected, grow the selection from its first cell to the one clicked; a Ctrl click on a reference follows the reference instead (DOCE-REFERENCES-1.3).

Implementation: `src/engine/table-pointer.ts`, `src/engine/tables.ts`
Verification: `src/engine/table-format.test.ts`, `e2e/tables.spec.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-3.6 - Row heights

While the pointer is near a row's bottom border in an editable document, from the cell above it or from the cell below it in the same drawn table, the editor shall carry `data-row-resize` and each cell of the row draw a `de-row-resize-handle` along the border; a scroll of anything the editor sits in forgets the border while no drag runs, and a cell a host's lock covers offers none. Dragging the border shall show the row at the height it would take, from the height the engine laid it out at on the pages (DOCE-PAGINATION-10.12) plus the pointer's movement divided by the view's zoom, and releasing set the row's height (`setRowHeight`) on each of its cells, the height of their content: the row's less its cells' padding and borders, never below `MIN_ROW_HEIGHT` (16 pixels); a release where it was pressed sets nothing. The row is the one the pressed cell is in at the release, whatever changed meanwhile, such as rows a collaborator added above it; a cell no longer in the document sets nothing.

Implementation: `src/engine/table-row-resize.ts`, `src/engine/table-pointer.ts`, `src/engine/table-border-hover.ts`
Verification: `src/engine/table-format.test.ts`, `src/engine/table-row-resize.test.ts`, `e2e/tables.spec.ts`, `src/engine/object-resize.test.ts`

### DOCE-TABLES-3.7 - Within the page

After a change that makes a table wider than its section's pages' content, `createTableWidth({ maxWidth })`, which the editing plugins install when given the template, shall narrow the columns that grew, the widest first, by what is too much, never below the narrowest a column may be (`fitColumns`), out of the undo history, writing each cell's widths as a resize does (DOCE-TABLES-2.4). Dragging the last column's right border shall widen or narrow the table, never wider than the content box the table sits in. A resize starts from the widths the columns are laid out at, the engine's on the pages (DOCE-PAGINATION-10.12), and the pointer's movement counts in the document's pixels, divided by the view's zoom. Under the layout engine (`textLayout: 'pretext'`) the pages draw tables at the engine's column widths with a fixed table layout (DOCE-PAGINATION-10.5), and resizing and the page-content limit work there as on the DOM's automatic layout, each drawn column as wide as its kept width. A table fitted to the page width (`fit-page-width`) keeps the fit when a border between two of its columns moves, which changes only their proportions, and leaves it, aligned left at the widths it was laid out at, when its last column's border changes its outer width (`setColumnWidths(table, widths, { keepFit })`).

Implementation: `src/model/layout/column-widths.ts`, `src/engine/table-width.ts`, `src/engine/table-resize.ts`, `src/engine/document-editing.ts`
Verification: `src/model/layout/column-widths.test.ts`, `src/engine/table-format.test.ts`, `src/engine/table-resize.test.ts`, `e2e/tables.spec.ts`

### DOCE-TABLES-3.8 - Header rows and columns

Any row or column of a table may be one of header cells. `toggleHeaderLines(axis)` shall make every cell in the rows (columns) the selection covers a header cell, or, when every one of them is a header cell already, make them plain cells, keeping a header cell where it crosses a column (row) of header cells only, unless every column (row) is one, as in a table of header cells only; one change on the whole table. The table's header rows are its leading rows of header cells only, which a table split across pages repeats (DOCE-PAGINATION-4), and its header columns its leading columns whose cells below the header rows are header cells. The context menu's `Header` entries and the grips' header entries use it. Toggling a header line reads cell coordinates in one walk of the grid.

Implementation: `src/engine/table-headers.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-headers.test.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-3.9 - Splitting a cell

`splitTableCell(axis)` shall split the cell holding the caret, or the one cell selected: a merged cell back into the cells it covers, and any other in two, side by side (`column`, the column's width halved and the column's other cells spanning both) or one above the other (`row`, a row below whose other cells span both), with the caret in the new cell, on the whole table. Several selected cells are refused. The context menu's `Split cell` entry offers both. The updated column sizing shall keep the caret in the added cell so the writer can type into it immediately after choosing the action.

Implementation: `src/engine/table-split.ts`, `src/engine/object-views.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-split.test.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-3.10 - Equal rows

`distributeRows` shall give the rows the selected cells cover, when they cover more than one, or every row of the table, one height: the average of their heights, each row's height being, on the pages, the height the engine laid it out at less its cells' padding and borders (DOCE-PAGINATION-10.12), and where the browser lays the table out its cells' set height or its height as drawn, never below `MIN_ROW_HEIGHT`. It is refused while a row has no height or the heights are equal already. The context menu in a cell offers it.

Implementation: `src/engine/table-format.ts`, `src/components/document-editor/table-actions.ts`
Verification: `src/engine/table-format.test.ts`, `src/engine/object-resize.test.ts`

### DOCE-TABLES-3.11 - Clicks in cells

A click in a cell's padding, outside its content box, shall select the cell, also where a paragraph drawn on the layout engine's lines reaches into it (DOCE-PAGINATION-11); a double click on the cell's content shall select all its content as text (`selectCellContent`), however many paragraphs it holds, and a double click in its padding every cell of its table (`selectWholeTable`), replacing a cell selection either way. A click or double click on a paragraph, its blank end included, places the caret as ever. An empty cell, one empty paragraph, keeps the caret for both, so it can be typed into. A Ctrl or Cmd click is DOCE-TABLES-3.5's and shall focus the editor so the next key acts on its cell selection. A cell a host's lock covers is never selected as a cell: a cell selection there becomes a caret at its head.

Implementation: `src/engine/table-pointer.ts`, `src/engine/table-border-hover.ts`
Verification: `src/engine/table-pointer.test.ts`, `e2e/table-selection.spec.ts`

### DOCE-TABLES-3.12 - Aligning a fitted table

`setObjectLayout` aligning a table fitted to the page width left, centred or right shall keep the column widths it was laid out at while fitted, written on its cells, when it runs with the view.

Implementation: `src/engine/object-commands.ts`, `src/engine/table-resize.ts`
Verification: `src/engine/table-resize.test.ts`, `src/engine/object-resize.test.ts`

### DOCE-TABLES-3.13 - The cells a menu acts on

A command the context menu or a grip offers on selected cells, such as aligning them, making them headers or inserting rows or columns beside them, shall keep those cells selected, and only those, after it runs, unless it deletes them.

Implementation: `src/engine/table-format.ts`, `src/engine/table-headers.ts`
Verification: `src/engine/table-format.test.ts`, `e2e/table-selection.spec.ts`

## DOCE-TABLES-4 - Tables from other data

### DOCE-TABLES-4.1 - Rows of text cells

`createStoredTable(rows)`, in the `./document` entry, shall turn rows of cells `{ text, colspan, rowspan, bold, italic, strike, color, background }`, each row listing the cells that start in it, into stored table content (`table`, its empty `caption` first, `tableRow`, `tableCell`, `paragraph`, `text`), the shape another editor hands over, such as a spreadsheet's range with its calculated text, merged cells and how its cells look. A span of 1, the default, is left out; each line of a cell's text is a paragraph and an empty cell holds one empty paragraph. A cell's `bold`, `italic` and `strike` mark its text, and its `color` and `background` are its stored text and background colors when each is a plain CSS color (`isCssColor`), left out otherwise. A row that holds no cell of its own, because the cells above span it, is dropped and those cells span one row less. The table carries no element ids, which the editor or `applyStoredEdits` gives as it inserts it. No rows, no cell at all, or a span that is not a whole number from 1 through the schema's `MAX_SPAN` shall throw a `RangeError`. Before dropping covered rows, the constructor shall reject nonrectangular grids, overlapping spans, rowspans past the final input row, and empty rows not fully covered by preceding rowspans. Every emitted table shall have a complete rectangular cell grid; valid fully covered rows shall still be dropped and their covering spans shortened. The spreadsheet ranges in `test/fixtures/tables/spreadsheet-ranges.json` (spans, empty cells, text values and merges clipped to the range) are the shared cases both editors test against.

Implementation: `src/document/stored-table.ts`
Verification: `src/document/stored-table.test.ts`

## Hooks

| Hook                               | Kind      | Values          | Description                                                |
| ---------------------------------- | --------- | --------------- | ---------------------------------------------------------- |
| `de-table-handles`                 | root      |                 | The layer over the editor's body that holds the handles.   |
| `de-table-handles__grip`           | slot      |                 | The grip of a row or a column, holding its button.         |
| `de-table-handles__drop-indicator` | slot      |                 | The line marking the gap a dragged row or column drops in. |
| `data-axis`                        | attribute | `row`, `column` | On a grip and the drop indicator: what it moves.           |
| `data-dragging`                    | state     | `row`, `column` | On the layer while a row or a column is dragged.           |
| `--de-table-handles-top`           | property  |                 | The top of a grip's row or column, or of the drop line.    |
| `--de-table-handles-left`          | property  |                 | The left edge of a grip's row or column, or of the line.   |
| `--de-table-handles-width`         | property  |                 | The width of a grip's column, or of a row's drop line.     |
| `--de-table-handles-height`        | property  |                 | The height of a grip's row, or of a column's drop line.    |
| `data-row-resize`                  | state     | `true`          | On the editor while the pointer is on a row's border.      |
| `de-row-resize-handle`             | root      |                 | Drawn in each cell along the row border under the pointer. |
