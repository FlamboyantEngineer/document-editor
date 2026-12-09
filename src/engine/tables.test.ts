import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import {
  addRowBefore,
  CellSelection,
  deleteColumn,
  deleteRow,
  findTable,
  TableMap,
} from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it, vi } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance, expectPresent } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode, TABLE_BORDER_1PX_CLASS } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { createDocumentEditing } from './document-editing.js';
import { withElementIds } from './element-ids.js';
import {
  createTableEditing,
  insertTable,
  moveTableLine,
  selectTableLine,
  tableKeys,
  withTableLine,
} from './tables.js';
import { markRemote } from './transaction-kind.js';

const cell = (value: string, attrs: NonNullable<StoredNode['attrs']> = {}): StoredNode => ({
  type: 'tableCell',
  attrs,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});
const row = (...cells: StoredNode[]): StoredNode => ({ type: 'tableRow', content: cells });
const table = (...rows: StoredNode[]): StoredNode => ({ type: 'table', content: rows });
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const grid = () =>
  read(table(row(cell('A1'), cell('B1'), cell('C1')), row(cell('A2'), cell('B2'), cell('C2'))));

function positionOf(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) found = pos;
    return found < 0;
  });
  return found;
}

function stateAt(doc: Node, value: string): EditorState {
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, positionOf(doc, value))));
}

function run(state: EditorState, command: Command | undefined): EditorState {
  let next = state;
  expect(command?.(state, (tr) => (next = next.applyTransaction(tr).state))).toBe(true);
  return next;
}

const tablePos = (state: EditorState, text = 'A1') =>
  findTable(state.doc.resolve(positionOf(state.doc, text)));

// The table's cells, row by row.
function rows(state: EditorState, text?: string): string[][] {
  const found = tablePos(state, text);
  const lines: string[][] = [];
  found?.node.forEach((line) => {
    const texts: string[] = [];
    line.forEach((entry) => texts.push(entry.textContent));
    lines.push(texts);
  });
  return lines;
}

const caretText = (state: EditorState) => state.selection.$from.parent.textContent;

describe('table keys', () => {
  it('DOCE-TABLES-1.1 moves between cells with Tab and Shift-Tab, adding a row after the last', () => {
    let state = stateAt(grid(), 'B1');
    state = run(state, tableKeys().Tab);
    expect(caretText(state)).toBe('C1');
    state = run(state, tableKeys()['Shift-Tab']);
    expect(caretText(state)).toBe('B1');
    state = run(stateAt(grid(), 'C2'), tableKeys().Tab);
    expect(rows(state)).toEqual([
      ['A1', 'B1', 'C1'],
      ['A2', 'B2', 'C2'],
      ['', '', ''],
    ]);
    expect(state.selection.$from.node(-2)).toBe(tablePos(state)?.node.child(2));
  });

  it('DOCE-TABLES-1.1 gives the row Tab adds new element ids, unlike every other cell', () => {
    const state = run(stateAt(grid(), 'C2'), tableKeys().Tab);
    const ids: unknown[] = [];
    state.doc.descendants((node) => {
      if (node.type.name === 'table_cell') ids.push(node.attrs.dataId);
    });
    expect(ids).toHaveLength(9);
    expect(new Set(ids).size).toBe(9);
    expect(ids.every((id) => isString(id) && id.length > 0)).toBe(true);
  });

  it('DOCE-TABLES-1.1 does nothing on Shift-Tab in the first cell, and adds no row read only', () => {
    const first = stateAt(grid(), 'A1');
    let changed = false;
    expect(tableKeys()['Shift-Tab']?.(first, () => (changed = true))).toBe(true);
    const last = stateAt(grid(), 'C2');
    const readOnly = new EditorView(null, { state: last, editable: () => false });
    expect(tableKeys().Tab?.(last, () => (changed = true), readOnly)).toBe(true);
    expect(changed).toBe(false);
    // Read only, Tab still moves between cells.
    const moved = run(stateAt(grid(), 'A2'), (state, dispatch) =>
      Boolean(tableKeys().Tab?.(state, dispatch, readOnly)),
    );
    expect(caretText(moved)).toBe('B2');
  });

  it('DOCE-TABLES-1.1 leaves Tab to the document outside a table', () => {
    const state = stateAt(
      read({ type: 'paragraph', content: [{ type: 'text', text: 'A1' }] }),
      'A1',
    );
    expect(tableKeys().Tab?.(state)).toBe(false);
  });

  it('DOCE-TABLES-1.3 moves the row or column holding the selection with Alt+Shift+arrows', () => {
    let state = stateAt(grid(), 'A1');
    state = run(state, tableKeys()['Alt-Shift-ArrowDown']);
    expect(rows(state)).toEqual([
      ['A2', 'B2', 'C2'],
      ['A1', 'B1', 'C1'],
    ]);
    // The moved row stays selected, across every column; a caret moves one column.
    expect(tableKeys()['Alt-Shift-ArrowRight']?.(state)).toBe(false);
    state = run(stateAt(state.doc, 'A1'), tableKeys()['Alt-Shift-ArrowRight']);
    expect(rows(state)).toEqual([
      ['B2', 'A2', 'C2'],
      ['B1', 'A1', 'C1'],
    ]);
    expect(tableKeys()['Alt-Shift-ArrowDown']?.(stateAt(state.doc, 'A1'))).toBe(false);
  });
});

describe('table lines', () => {
  it('DOCE-TABLES-1.3 moves all explicitly selected columns together in either direction', () => {
    const doc = grid();
    const start = stateAt(doc, 'A1');
    const selection = CellSelection.create(
      doc,
      positionOf(doc, 'A1') - 2,
      positionOf(doc, 'B2') - 2,
    );
    const selected = start.apply(start.tr.setSelection(selection));
    const moved = run(selected, tableKeys()['Alt-Shift-ArrowRight']);
    expect(rows(moved)).toEqual([
      ['C1', 'A1', 'B1'],
      ['C2', 'A2', 'B2'],
    ]);
    const still = expectInstance(moved.selection, CellSelection);
    const cells: string[] = [];
    still.forEachCell((node) => cells.push(node.textContent));
    expect(cells).toEqual(['A1', 'B1', 'A2', 'B2']);
    expect(rows(run(moved, tableKeys()['Alt-Shift-ArrowLeft']))).toEqual(rows(start));
  });

  it('DOCE-TABLES-1.2 moves a three-row span past a neighboring row and selects the full span', () => {
    const doc = read(
      table(
        row(cell('A1', { rowspan: 3 }), cell('B1')),
        row(cell('B2')),
        row(cell('B3')),
        row(cell('A4'), cell('B4')),
        row(cell('A5'), cell('B5')),
      ),
    );
    const start = stateAt(doc, 'B2');
    const moved = run(start, tableKeys()['Alt-Shift-ArrowDown']);
    expect(rows(moved)).toEqual([['A4', 'B4'], ['A1', 'B1'], ['B2'], ['B3'], ['A5', 'B5']]);
    const cells: string[] = [];
    expectInstance(moved.selection, CellSelection).forEachCell((node) =>
      cells.push(node.textContent),
    );
    expect(cells).toEqual(['A1', 'B1', 'B2', 'B3']);
  });
  it('DOCE-TABLES-1.2 moves a row’s identity and writer with its cells', () => {
    const doc = read(
      table(
        { ...row(cell('A1')), attrs: { id: 'aaaa0001', author: 'Ada' } },
        { ...row(cell('A2')), attrs: { id: 'aaaa0002', author: 'Bea' } },
      ),
    );
    const start = stateAt(doc, 'A1');
    const moved = run(start, tableKeys()['Alt-Shift-ArrowDown']);
    const result = tablePos(moved)?.node;
    expect(result?.child(1).attrs).toMatchObject({ dataId: 'aaaa0001', dataAuthor: 'Ada' });
    expect(result?.child(0).attrs).toMatchObject({ dataId: 'aaaa0002', dataAuthor: 'Bea' });
  });

  it('DOCE-TABLES-1.4 selects a row covered entirely by cells from the row above', () => {
    const doc = read(
      table(
        row(cell('A1', { rowspan: 2 }), cell('B1', { rowspan: 2 })),
        row(),
        row(cell('A3'), cell('B3')),
      ),
    );
    const start = stateAt(doc, 'A1');
    const selected = run(
      start,
      selectTableLine({ table: tablePos(start)?.pos ?? -1, axis: 'row', index: 1 }),
    );
    const cells: string[] = [];
    expectInstance(selected.selection, CellSelection).forEachCell((node) =>
      cells.push(node.textContent),
    );
    expect(cells).toEqual(['A1', 'B1']);
  });

  it('DOCE-TABLES-1.2 moves a row or a column of a table to another index', () => {
    const state = stateAt(grid(), 'B2');
    const at = tablePos(state)?.pos ?? -1;
    const moved = run(state, moveTableLine({ table: at, axis: 'column', index: 0 }, 2));
    expect(rows(moved)).toEqual([
      ['B1', 'C1', 'A1'],
      ['B2', 'C2', 'A2'],
    ]);
    expect(moved.selection).toBeInstanceOf(CellSelection);
    const back = run(moved, moveTableLine({ table: at, axis: 'row', index: 1 }, 0));
    expect(rows(back)[0]).toEqual(['B2', 'C2', 'A2']);
  });

  it('DOCE-TABLES-1.2 refuses a move in place, out of the table or into its own merged cell', () => {
    const state = stateAt(grid(), 'A1');
    const at = tablePos(state)?.pos ?? -1;
    expect(moveTableLine({ table: at, axis: 'row', index: 0 }, 0)(state)).toBe(false);
    expect(moveTableLine({ table: at, axis: 'row', index: 0 }, 2)(state)).toBe(false);
    expect(moveTableLine({ table: at + 1, axis: 'row', index: 0 }, 1)(state)).toBe(false);
    const merged = stateAt(
      read(
        table(
          row(cell('A1', { rowspan: 2 }), cell('B1')),
          row(cell('B2')),
          row(cell('A3'), cell('B3')),
        ),
      ),
      'A1',
    );
    const mergedAt = tablePos(merged)?.pos ?? -1;
    expect(moveTableLine({ table: mergedAt, axis: 'row', index: 0 }, 1)(merged)).toBe(false);
    const down = run(merged, moveTableLine({ table: mergedAt, axis: 'row', index: 0 }, 2));
    expect(rows(down)).toEqual([['A3', 'B3'], ['A1', 'B1'], ['B2']]);
  });

  it('DOCE-TABLES-1.4 selects a whole row or column', () => {
    const state = stateAt(grid(), 'A1');
    const at = tablePos(state)?.pos ?? -1;
    const column = run(state, selectTableLine({ table: at, axis: 'column', index: 1 }));
    const selected: string[] = [];
    expectInstance(column.selection, CellSelection).forEachCell((node) =>
      selected.push(node.textContent),
    );
    expect(selected).toEqual(['B1', 'B2']);
    expect(selectTableLine({ table: at, axis: 'row', index: 5 })(state)).toBe(false);
  });

  it('DOCE-TABLES-1.4 runs a table command on a whole row or column as one change', () => {
    const state = stateAt(grid(), 'A1');
    const at = tablePos(state)?.pos ?? -1;
    const inserted = run(state, withTableLine({ table: at, axis: 'row', index: 1 }, addRowBefore));
    expect(rows(inserted)).toEqual([
      ['A1', 'B1', 'C1'],
      ['', '', ''],
      ['A2', 'B2', 'C2'],
    ]);
    expect(withTableLine({ table: at + 1, axis: 'row', index: 0 }, addRowBefore)(state)).toBe(
      false,
    );
  });

  it('DOCE-TABLES-1.4 deletes just the requested row when its first cell spans from above', () => {
    const doc = read(
      table(
        row(cell('A1', { rowspan: 2 }), cell('B1')),
        row(cell('B2')),
        row(cell('A3'), cell('B3')),
      ),
    );
    const state = stateAt(doc, 'B2');
    const at = tablePos(state)?.pos ?? -1;
    const after = run(state, withTableLine({ table: at, axis: 'row', index: 1 }, deleteRow));
    expect(rows(after, 'B3')).toEqual([
      ['A1', 'B1'],
      ['A3', 'B3'],
    ]);
  });

  it('DOCE-TABLES-1.4 deletes just the requested column when its bottom cell spans into it', () => {
    const doc = read(
      table(row(cell('A1'), cell('B1'), cell('C1')), row(cell('A2', { colspan: 2 }), cell('C2'))),
    );
    const state = stateAt(doc, 'B1');
    const at = tablePos(state)?.pos ?? -1;
    const after = run(state, withTableLine({ table: at, axis: 'column', index: 1 }, deleteColumn));
    expect(rows(after, 'C1')).toEqual([
      ['A1', 'C1'],
      ['A2', 'C2'],
    ]);
  });

  it.each([20, 80])(
    'DOCE-TABLES-1.8 keeps column identities without repeated grid searches when moving a row in a %i-row table',
    (height) => {
      const width = 20;
      const leading = row(
        cell('A1', { colspan: 2 }),
        ...Array.from({ length: width - 2 }, () => cell('Header')),
      );
      const others = Array.from({ length: height - 1 }, () =>
        row(...Array.from({ length: width }, () => cell('Body'))),
      );
      const state = stateAt(withElementIds(read(table(leading, ...others))), 'A1');
      const { node, pos } = expectPresent(tablePos(state));
      const find = TableMap.prototype.findCell;
      let searched = 0;
      const search = vi.spyOn(TableMap.prototype, 'findCell').mockImplementation(function (
        this: TableMap,
        offset,
      ) {
        searched += this.map.indexOf(offset) + 1;
        return find.call(this, offset);
      });
      const command = moveTableLine({ table: pos, axis: 'row', index: 0 }, height - 1);
      const after = run(state, command);
      search.mockRestore();

      const moved = expectPresent(tablePos(after)).node;
      expect(moved.attrs.columns).toEqual(node.attrs.columns);
      expect(moved.lastChild?.eq(node.firstChild ?? node)).toBe(true);
      expect(TableMap.get(moved).problems).toBeNull();
      expect(searched).toBeLessThanOrEqual(8 * width * height);
    },
  );

  it('DOCE-TABLES-1.8 keeps the keys of already ordered columns without scanning their prefixes', () => {
    const width = 160;
    const top = row(cell('A1'), ...Array.from({ length: width - 1 }, () => cell('Top')));
    const bottom = row(...Array.from({ length: width }, () => cell('Bottom')));
    const state = stateAt(withElementIds(read(table(top, bottom))), 'A1');
    const { node, pos } = expectPresent(tablePos(state));

    // Counting lookbacks catches a search of all per-column prefixes without a timing threshold.
    const lookbacks = vi.spyOn(Array.prototype, 'at');
    const after = run(state, moveTableLine({ table: pos, axis: 'row', index: 0 }, 1));
    const reads = lookbacks.mock.calls.filter(([index]) => index === -1).length;
    lookbacks.mockRestore();

    const moved = expectPresent(tablePos(after)).node;
    expect(moved.attrs.columns).toEqual(node.attrs.columns);
    expect(moved.firstChild?.eq(node.child(1))).toBe(true);
    expect(reads).toBeLessThanOrEqual(8 * width);
  });
});

// Each top-level table of each page, as its rows' text.
function tables(state: EditorState): string[][] {
  const found: string[][] = [];
  state.doc.descendants((node) => {
    if (node.type.name !== 'table') return true;
    const lines: string[] = [];
    node.forEach((line) => {
      const texts: string[] = [];
      line.forEach((entry) => texts.push(entry.textContent));
      lines.push(texts.join('|'));
    });
    found.push(lines);
    return false;
  });
  return found;
}

describe('inserting tables', () => {
  it('DOCE-TABLES-1.6 checks availability without constructing every cell', () => {
    const state = stateAt(grid(), 'A1');
    const cellType = documentSchema.nodes.table_cell;
    if (!cellType) throw new Error('Missing table cell');
    const create = vi.spyOn(cellType, 'createAndFill');
    const allowed = insertTable({ rows: 20, columns: 20 })(state);
    const calls = create.mock.calls.length;
    create.mockRestore();
    expect(allowed).toBe(true);
    expect(calls).toBe(0);
  });

  it('DOCE-TABLES-1.6 refuses invalid row and column counts before building a table', () => {
    const state = stateAt(grid(), 'A1');
    for (const count of [Number.NaN, 1.5, Infinity, 2 ** 32]) {
      expect(insertTable({ rows: count, columns: 1 })(state)).toBe(false);
      expect(insertTable({ rows: 1, columns: count })(state)).toBe(false);
    }
  });
  it('DOCE-TABLES-1.6 inserts a table with a header row, the caret in its first cell', () => {
    const text = read({ type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] });
    const after = run(stateAt(text, 'Intro'), insertTable({ rows: 3, columns: 2 }));
    const blocks = after.doc.child(0).child(0).child(1);
    expect(blocks.childCount).toBe(2);
    // The table comes with its caption, empty, in the node holding both.
    const held = blocks.child(1);
    expect(held.type.name).toBe('table_figure');
    expect(held.firstChild?.type.name).toBe('table_caption');
    const table = held.child(1);
    expect(table.childCount).toBe(3);
    expect(table.child(0).child(0).type.name).toBe('table_header');
    expect(table.child(1).childCount).toBe(2);
    expect(after.selection.$from.node(-1).type.name).toBe('table_header');
    expect(table.attrs.tableBorderClass).toBe(TABLE_BORDER_1PX_CLASS);
    const empty = read({ type: 'paragraph' });
    const state = EditorState.create({ doc: empty });
    const replaced = run(state, insertTable({ rows: 1, columns: 1 }));
    expect(replaced.doc.child(0).child(0).child(1).firstChild?.type.name).toBe('table_figure');
    expect(insertTable({ rows: 0, columns: 2 })(state)).toBe(false);
  });
});

describe('changing a table', () => {
  it('DOCE-TABLES-1.5 changes a table whole, as one change', () => {
    const state = stateAt(grid(), 'A1');
    const at = tablePos(state)?.pos ?? -1;
    const moved = run(state, moveTableLine({ table: at, axis: 'column', index: 0 }, 1));
    expect(tables(moved)).toHaveLength(1);
    expect(moved.doc.child(0).childCount).toBe(1);
  });
});

describe('remote changes', () => {
  it('DOCE-TABLES-1.7 repairs a table after the writer’s change only, not after a remote one', () => {
    const state = EditorState.create({ doc: grid(), plugins: createTableEditing() });
    // Removes the last cell of the second row, leaving that row narrower than the table.
    const removeLast = () => {
      const $c2 = state.doc.resolve(positionOf(state.doc, 'C2'));
      return state.tr.delete($c2.before($c2.depth - 1), $c2.after($c2.depth - 1));
    };
    expect(rows(state.applyTransaction(markRemote(removeLast())).state)[1]).toEqual(['A2', 'B2']);
    expect(rows(state.applyTransaction(removeLast()).state)[1]).toEqual(['A2', 'B2', '']);
  });
});

describe('a table left with no cell', () => {
  it('DOCE-TABLES-1.7 takes out a table a delete left with no cell, with its caption, once', () => {
    const doc = read(
      { type: 'paragraph', content: [{ type: 'text', text: 'Before' }] },
      table(row(cell('A1'))),
    );
    const plugins = createDocumentEditing(documentSchema);
    const state = EditorState.create({ doc, plugins });
    // The writer's delete takes the row's only cell, leaving an empty row.
    const $a1 = state.doc.resolve(positionOf(state.doc, 'A1'));
    const tr = state.tr.delete($a1.before($a1.depth - 1), $a1.after($a1.depth - 1));
    const { state: after, transactions } = state.applyTransaction(tr);
    expect(transactions.length).toBeLessThan(10);
    const types: string[] = [];
    after.doc.descendants((node) => {
      types.push(node.type.name);
      return true;
    });
    expect(types).not.toContain('table');
    expect(types).not.toContain('table_figure');
    expect(after.doc.textBetween(0, after.doc.content.size)).toBe('Before');
  });
});
