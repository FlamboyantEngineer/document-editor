import type { Attrs, Node } from 'prosemirror-model';
import { type Command, EditorState, NodeSelection, TextSelection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { storedCaption } from '../model/schema/caption-content.js';
import { findCaptionedAt, findCaptionNode, setCaption, toggleCaption } from './captions.js';
import { createDocumentEditing, createDocumentKeys } from './document-editing.js';
import {
  distributeColumns,
  distributeRows,
  insertTableLines,
  setCellAlignment,
} from './table-format.js';
import { toggleHeaderLines } from './table-headers.js';
import { MIN_ROW_HEIGHT, selectCellTo, setRowHeight } from './table-pointer.js';
import { createTableWidth, fitColumns } from './table-width.js';

const cell = (value: string, attrs: NonNullable<StoredNode['attrs']> = {}): StoredNode => ({
  type: 'tableCell',
  attrs,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
});
const row = (...cells: StoredNode[]): StoredNode => ({ type: 'tableRow', content: cells });
const table = (...rows: StoredNode[]): StoredNode => ({
  type: 'table',
  content: [storedCaption('Limits'), ...rows],
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

const grid = () =>
  read(
    table(
      row(cell('A1', { colwidth: [100] }), cell('B1', { colwidth: [300] })),
      row(cell('A2', { colwidth: [100] }), cell('B2', { colwidth: [300] })),
    ),
  );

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

function run(state: EditorState, command: Command): EditorState {
  let next = state;
  expect(command(state, (tr) => (next = next.applyTransaction(tr).state))).toBe(true);
  return next;
}

const cells = (state: EditorState) => {
  const found: Attrs[] = [];
  state.doc.descendants((node) => {
    if (node.type.name === 'table_cell') found.push(node.attrs);
  });
  return found;
};

const rows = (state: EditorState) => {
  let count = 0;
  state.doc.descendants((node) => {
    if (node.type.name === 'table_row') count += 1;
  });
  return count;
};

// Selects the cells from one text's cell to another's.
function selectCells(state: EditorState, from: string, to: string): EditorState {
  const $anchor = state.doc.resolve(positionOf(state.doc, from) - 2);
  const $head = state.doc.resolve(positionOf(state.doc, to) - 2);
  return state.apply(state.tr.setSelection(new CellSelection($anchor, $head)));
}

describe('table formatting', () => {
  it('DOCE-TABLES-3.1 aligns the selected cells across and down', () => {
    let state = selectCells(stateAt(grid(), 'A1'), 'A1', 'B1');
    state = run(state, setCellAlignment({ textAlign: 'center', verticalAlign: 'bottom' }));
    expect(
      cells(state).map((attrs) => `${String(attrs.textAlign)}/${String(attrs.verticalAlign)}`),
    ).toEqual(['center/bottom', 'center/bottom', 'left/middle', 'left/middle']);
    state = run(stateAt(state.doc, 'B2'), setCellAlignment({ textAlign: 'right' }));
    expect(cells(state)[3]).toMatchObject({ textAlign: 'right', verticalAlign: 'middle' });
  });

  it('DOCE-TABLES-3.2 gives the columns equal widths, keeping the table width', () => {
    const state = run(stateAt(grid(), 'A2'), distributeColumns);
    expect(cells(state)).toMatchObject([
      { colwidth: [200] },
      { colwidth: [200] },
      { colwidth: [200] },
      { colwidth: [200] },
    ]);
    expect(distributeColumns(state)).toBe(false);
  });

  it('DOCE-TABLES-3.2 keeps the remainder across merged cells when a total is not divisible', () => {
    const doc = read(
      table(
        row(
          cell('A', { rowspan: 2, colwidth: [100] }),
          cell('BC', { colspan: 2, colwidth: [120, 181] }),
        ),
        row(cell('B', { colwidth: [120] }), cell('C', { colwidth: [181] })),
      ),
    );
    const state = run(stateAt(doc, 'A'), distributeColumns);
    expect(cells(state)).toMatchObject([
      { colwidth: [134] },
      { colwidth: [134, 133] },
      { colwidth: [134] },
      { colwidth: [133] },
    ]);
    expect(distributeColumns(state)).toBe(false);
  });

  it('DOCE-TABLES-3.10 gives the rows their average height, the selected ones or all', () => {
    const tall = read(
      table(
        row(cell('A1', { rowHeight: 20 }), cell('B1', { rowHeight: 20 })),
        row(cell('A2', { rowHeight: 40 }), cell('B2', { rowHeight: 40 })),
        row(cell('A3', { rowHeight: 90 }), cell('B3', { rowHeight: 90 })),
      ),
    );
    let state = run(selectCells(stateAt(tall, 'A1'), 'A1', 'B2'), distributeRows);
    expect(cells(state)).toMatchObject([
      { rowHeight: 30 },
      { rowHeight: 30 },
      { rowHeight: 30 },
      { rowHeight: 30 },
      { rowHeight: 90 },
      { rowHeight: 90 },
    ]);
    expect(distributeRows(selectCells(state, 'A1', 'B2'))).toBe(false);
    state = run(stateAt(state.doc, 'B3'), distributeRows);
    expect(cells(state)).toMatchObject([
      { rowHeight: 50 },
      { rowHeight: 50 },
      { rowHeight: 50 },
      { rowHeight: 50 },
      { rowHeight: 50 },
      { rowHeight: 50 },
    ]);
    expect(distributeRows(state)).toBe(false);
    // Without a height set or laid out, there is nothing to share.
    expect(distributeRows(stateAt(grid(), 'A1'))).toBe(false);
  });

  it('DOCE-TABLES-3.3 inserts as many rows or columns as the selection spans', () => {
    let state = selectCells(stateAt(grid(), 'A1'), 'A1', 'A2');
    state = run(state, insertTableLines('row', 'after'));
    expect(rows(state)).toBe(4);
    state = run(selectCells(state, 'A1', 'B1'), insertTableLines('column', 'before'));
    expect(cells(state)).toHaveLength(16);
  });

  it('DOCE-TABLES-3.4 inserts a three by three table with Mod-Alt-T', () => {
    const doc = read({ type: 'paragraph', content: [{ type: 'text', text: 'Intro' }] });
    const state = run(
      stateAt(doc, 'Intro'),
      createDocumentKeys(documentSchema)['Mod-Alt-t'] ?? (() => false),
    );
    expect(rows(state)).toBe(3);
    // Three cells in each row below the header row.
    expect(cells(state)).toHaveLength(6);
  });
});

const captionOf = (at: EditorState) => {
  const found = findCaptionedAt(at);
  return found ? findCaptionNode(at.doc, found)?.node.textContent : undefined;
};

describe('captions', () => {
  it('DOCE-OBJECTS-2.1 sets the caption of the object at the selection, and hides and shows it', () => {
    let state = stateAt(grid(), 'B2');
    expect(captionOf(state)).toBe('Limits');
    state = run(state, setCaption('  Power   limits '));
    expect(captionOf(state)).toBe('Power limits');
    expect(findCaptionedAt(state)?.node.attrs.captionEnabled).toBe(true);
    state = run(state, toggleCaption());
    expect(findCaptionedAt(state)?.node.attrs.captionEnabled).toBe(false);
    state = run(state, setCaption('Power limits'));
    expect(findCaptionedAt(state)?.node.attrs.captionEnabled).toBe(true);
    const figure = read({
      type: 'figure',
      attrs: { src: 'a.png', width: 40, height: 30 },
      content: [storedCaption('Board')],
    });
    let selected = EditorState.create({ doc: figure });
    let at = -1;
    figure.descendants((node, pos) => {
      if (node.type.name === 'figure') at = pos;
    });
    selected = selected.apply(selected.tr.setSelection(NodeSelection.create(figure, at)));
    expect(findCaptionedAt(selected)?.node.type.name).toBe('figure');
    expect(toggleCaption(true)(selected)).toBe(false);
  });
});

describe('tables under the pointer', () => {
  it('DOCE-TABLES-3.5 selects a cell, then grows the selection to another', () => {
    let state = stateAt(grid(), 'A1');
    // The position before the cell holding a text.
    const cellOf = (value: string) => {
      const $text = state.doc.resolve(positionOf(state.doc, value));
      return $text.before($text.depth - 1);
    };
    state = run(state, selectCellTo(cellOf('A1')));
    expect(state.selection).toBeInstanceOf(CellSelection);
    state = run(state, selectCellTo(cellOf('B2')));
    let count = 0;
    expectInstance(state.selection, CellSelection).forEachCell(() => (count += 1));
    expect(count).toBe(4);
  });

  it('DOCE-TABLES-3.6 sets a row height, no lower than the least', () => {
    let state = stateAt(grid(), 'A1');
    let table = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'table' && table < 0) table = pos;
    });
    state = run(state, setRowHeight(table, 1, 48));
    expect(cells(state)).toMatchObject([
      { rowHeight: null },
      { rowHeight: null },
      { rowHeight: 48 },
      { rowHeight: 48 },
    ]);
    state = run(state, setRowHeight(table, 0, 4));
    expect(cells(state)).toMatchObject([
      { rowHeight: MIN_ROW_HEIGHT },
      { rowHeight: MIN_ROW_HEIGHT },
      { rowHeight: 48 },
      { rowHeight: 48 },
    ]);
    expect(setRowHeight(table, 9, 20)(state)).toBe(false);
  });

  it('DOCE-TABLES-3.7 keeps a widened table within the page width', () => {
    expect(fitColumns([100, 500], [100, 300], 450)).toEqual([100, 350]);
    expect(fitColumns([100, 200], [100, 100], 450)).toEqual([100, 200]);
    let state = EditorState.create({
      doc: grid(),
      plugins: [createTableWidth({ maxWidth: () => 450 })],
    });
    let cellPos = -1;
    state.doc.descendants((node, pos) => {
      if (cellPos < 0 && node.type.name === 'table_cell' && node.textContent === 'B1')
        cellPos = pos;
    });
    const cell = state.doc.nodeAt(cellPos);
    state = state.apply(
      state.tr.setNodeMarkup(cellPos, undefined, { ...cell?.attrs, colwidth: [500] }),
    );
    expect(cells(state)).toMatchObject([
      { colwidth: [100] },
      { colwidth: [350] },
      { colwidth: [100] },
      { colwidth: [350] },
    ]);
  });

  it('DOCE-TABLES-3.7 narrows the column a cell beside one spanning rows sits in', () => {
    let state = EditorState.create({
      doc: read(
        table(
          row(cell('A1', { rowspan: 2, colwidth: [100] }), cell('B1', { colwidth: [300] })),
          row(cell('B2', { colwidth: [300] })),
        ),
      ),
      plugins: [createTableWidth({ maxWidth: () => 450 })],
    });
    const cellPos = positionOf(state.doc, 'B1') - 2;
    const b1 = state.doc.nodeAt(cellPos);
    state = state.apply(
      state.tr.setNodeMarkup(cellPos, undefined, { ...b1?.attrs, colwidth: [500] }),
    );
    // B2 starts in the second column: it takes that column's width, not the first's.
    expect(cells(state)).toMatchObject([
      { colwidth: [100] },
      { colwidth: [350] },
      { colwidth: [350] },
    ]);
  });
});

// The text of each selected cell, when the selection is still a cell selection.
function selectedTexts(state: EditorState): string[] | null {
  const { selection } = state;
  if (!(selection instanceof CellSelection)) return null;
  const texts: string[] = [];
  selection.forEachCell((node) => texts.push(node.textContent));
  return texts;
}

describe('the cells a menu acts on', () => {
  it('DOCE-TABLES-3.13 keeps two cells selected after an action that deletes none of them', () => {
    const start = stateAt(grid(), 'A1');
    const $a1 = start.doc.resolve(positionOf(start.doc, 'A1') - 2);
    const $a2 = start.doc.resolve(positionOf(start.doc, 'A2') - 2);
    const selected = start.apply(start.tr.setSelection(new CellSelection($a1, $a2)));
    const actions: [string, Command][] = [
      ['align', setCellAlignment({ textAlign: 'center' })],
      ['header', toggleHeaderLines('column')],
      ['add column', insertTableLines('column', 'after')],
      ['add row', insertTableLines('row', 'before')],
    ];
    for (const [name, action] of actions) {
      const after = run(selected, action);
      expect([name, selectedTexts(after)]).toEqual([name, ['A1', 'A2']]);
    }
  });
});
