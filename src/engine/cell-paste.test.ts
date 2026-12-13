import { history, undo } from 'prosemirror-history';
import { Fragment, type Node as ProseMirrorNode, Slice } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { CellSelection, selectedRect } from 'prosemirror-tables';
import { EditorView } from 'prosemirror-view';
import { afterEach, describe, expect, it } from 'vitest';
import { clipboardEvent } from '../../test/clipboard-events.js';
import { documentSchema } from '../../test/document-markup.js';
import { installEditorDom } from '../../test/editor-dom.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createClipboard } from './clipboard.js';
import { createTableEditing } from './tables.js';

installEditorDom();
const views: EditorView[] = [];
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
});

const paragraph = (value: string): StoredNode => ({
  type: 'paragraph',
  content: value ? [{ type: 'text', text: value }] : [],
});
const cell = (value: string, header = false): StoredNode => ({
  type: header ? 'tableHeader' : 'tableCell',
  content: [paragraph(value)],
});
// A table whose first row is a header row, of the values given row by row.
const table = (rows: readonly (readonly string[])[]): StoredNode => ({
  type: 'table',
  content: rows.map((values, index) => ({
    type: 'tableRow',
    content: values.map((value) => cell(value, index === 0)),
  })),
});
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

function at(doc: ProseMirrorNode, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text === value) found = pos;
    return found < 0;
  });
  return found;
}

function viewOf(doc: ProseMirrorNode, caret: string) {
  const state = EditorState.create({
    doc,
    plugins: [history(), createClipboard(documentSchema), ...createTableEditing()],
  });
  const view = new EditorView(document.createElement('div'), {
    state: state.apply(state.tr.setSelection(TextSelection.create(doc, at(doc, caret) + 1))),
  });
  views.push(view);
  return view;
}

const pasteEvent = () => clipboardEvent('paste');

function selectCells(view: EditorView, first: string, last: string) {
  const { doc, tr } = view.state;
  view.dispatch(tr.setSelection(CellSelection.create(doc, at(doc, first) - 2, at(doc, last) - 2)));
}

// Each table's rows as cells `h:` (header) or `c:` (plain) with their text; the blocks around it
// as `p:` with their text.
function outline(doc: ProseMirrorNode): string[] {
  const lines: string[] = [];
  doc.descendants((node) => {
    if (node.type.spec.tableRole === 'row') {
      const cells: string[] = [];
      node.forEach((one) => {
        const kind = one.type.spec.tableRole === 'header_cell' ? 'h' : 'c';
        cells.push(`${kind}:${one.textContent}`);
      });
      lines.push(cells.join(' '));
      return false;
    }
    if (node.type.name === 'paragraph') {
      lines.push(`p:${node.textContent}`);
      return false;
    }
    return true;
  });
  return lines;
}

const TWO_ROWS = [
  ['A', 'B'],
  ['C', 'D'],
];
const THREE_ROWS = [...TWO_ROWS, ['E', 'F']];
const SPREADSHEET = '<table><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></table>';

describe('pasting cells', () => {
  it('DOCE-TABLES-1.9 pastes the cells of one table into the grid from the caret, not a nested table', () => {
    const view = viewOf(read(table(TWO_ROWS)), 'C');
    view.pasteHTML(SPREADSHEET, pasteEvent());
    // The table grows by a row for the cells past its end.
    expect(outline(view.state.doc)).toEqual(['h:A h:B', 'c:1 c:2', 'c:3 c:4']);
    let figures = 0;
    view.state.doc.descendants((node) => {
      if (node.type.name === 'table_figure') figures += 1;
    });
    expect(figures).toBe(1);
  });

  it('DOCE-TABLES-1.9 grows the table by columns too, and pastes a captioned table as its cells', () => {
    // A captioned table as this editor copies it.
    const rows =
      table([
        ['1', '2'],
        ['3', '4'],
      ]).content ?? [];
    const caption: StoredNode = { type: 'caption', content: [{ type: 'text', text: 'Caption' }] };
    const source = read({ type: 'table', content: [caption, ...rows] });
    const figure = source.child(0).child(0).child(1).child(0);
    const view = viewOf(read(table(TWO_ROWS)), 'D');
    const copied = view.serializeForClipboard(new Slice(Fragment.from(figure), 0, 0));
    view.pasteHTML(copied.dom.innerHTML, pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:A h:B h:', 'c:C c:1 c:2', 'c: c:3 c:4']);
    const { doc } = view.state;
    expect(doc.textBetween(0, doc.content.size)).not.toContain('Caption');
  });

  it('DOCE-TABLES-1.9 gives pasted cells the header state of the place they land in', () => {
    const view = viewOf(read(table(THREE_ROWS)), 'A');
    // Header cells pasted into a body row become plain cells; plain cells pasted into the header
    // row become header cells.
    view.pasteHTML(
      '<table><tr><th>x</th><th>y</th></tr><tr><td>z</td><td>w</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['h:x h:y', 'c:z c:w', 'c:E c:F']);
    const state = view.state;
    view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at(state.doc, 'E') + 1)));
    view.pasteHTML('<table><tr><th>m</th><th>n</th></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:x h:y', 'c:z c:w', 'c:m c:n']);
  });

  it('DOCE-TABLES-1.9 keeps headers when text fills a selected rectangle', () => {
    const view = viewOf(read(table(TWO_ROWS)), 'A');
    selectCells(view, 'A', 'D');
    view.pasteText('New', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:New h:New', 'c:New c:New']);
  });

  it('DOCE-TABLES-1.9 repeats one row into a selection spanning headers and body', () => {
    const view = viewOf(read(table(TWO_ROWS)), 'A');
    selectCells(view, 'D', 'A');
    view.pasteHTML('<table><tr><td>One</td><td>Two</td></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:One h:Two', 'c:One c:Two']);
  });

  it('DOCE-TABLES-1.9 pastes and selects a merged cell on the bottom right edge', () => {
    const doc = read(paragraph('Before'), table(THREE_ROWS));
    const view = viewOf(doc, 'C');
    view.pasteHTML(
      '<table><tr><td>One</td><td rowspan="2">Both</td></tr><tr><td>Two</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['p:Before', 'h:A h:B', 'c:One c:Both', 'c:Two']);
    expect(view.state.selection).toBeInstanceOf(CellSelection);
    expect(selectedRect(view.state)).toMatchObject({ top: 1, left: 0, bottom: 3, right: 2 });
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.eq(doc)).toBe(true);
  });

  it('DOCE-TABLES-1.9 keeps a row span through the last row of the selection when clipping a longer paste', () => {
    const view = viewOf(read(table(THREE_ROWS)), 'C');
    selectCells(view, 'C', 'F');
    view.pasteHTML(
      '<table><tr><td rowspan="3">Both</td><td>One</td></tr><tr><td>Two</td></tr><tr><td>Three</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['h:A h:B', 'c:Both c:One', 'c:Two']);
  });

  it.each(['<table><tr></tr></table>', '<table></table>'])(
    'DOCE-TABLES-1.9 leaves the grid untouched for a pasted table without cells (%s)',
    (html) => {
      const doc = read(table(TWO_ROWS));
      const view = viewOf(doc, 'C');
      view.pasteHTML(html, pasteEvent());
      expect(view.state.doc.eq(doc)).toBe(true);
    },
  );

  it('DOCE-TABLES-1.9 keeps merged cells intact when filling them with text', () => {
    const doc = read({
      type: 'table',
      content: [
        {
          type: 'tableRow',
          content: [cell('A', true), { ...cell('B', true), attrs: { colspan: 2 } }],
        },
        { type: 'tableRow', content: [cell('C'), cell('D'), cell('E')] },
      ],
    });
    const view = viewOf(doc, 'A');
    selectCells(view, 'A', 'E');
    view.pasteText('Written', pasteEvent());
    expect(outline(view.state.doc)).toEqual([
      'h:Written h:Written',
      'c:Written c:Written c:Written',
    ]);
    expect(selectedRect(view.state).table.firstChild?.lastChild?.attrs.colspan).toBe(2);
  });

  it('DOCE-TABLES-1.9 repeats a single column into the header column and adjoining body cells', () => {
    const doc = read({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A', true), cell('B'), cell('C')] },
        { type: 'tableRow', content: [cell('D', true), cell('E'), cell('F')] },
      ],
    });
    const view = viewOf(doc, 'A');
    selectCells(view, 'A', 'E');
    view.pasteHTML('<table><tr><td>X</td></tr><tr><td>Y</td></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:X c:X c:C', 'h:Y c:Y c:F']);
  });

  it('DOCE-TABLES-1.9 splits a merged target cell at both column boundaries of a paste', () => {
    const doc = read(paragraph('Before'), {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A', true), cell('B', true), cell('C', true)] },
        { type: 'tableRow', content: [{ ...cell('Merged'), attrs: { colspan: 3 } }] },
      ],
    });
    const view = viewOf(doc, 'B');
    view.pasteHTML('<table><tr><td>X</td></tr><tr><td>Y</td></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['p:Before', 'h:A h:X h:C', 'c:Merged c:Y c:']);
    expect(selectedRect(view.state)).toMatchObject({ top: 0, left: 1, bottom: 2, right: 2 });
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.eq(doc)).toBe(true);
  });

  it('DOCE-TABLES-1.9 pastes into a column when the last row of the copied grid is entirely spanned', () => {
    const doc = read(
      table([
        ['A', 'B', 'C'],
        ['D', 'E', 'F'],
        ['G', 'H', 'I'],
      ]),
    );
    const view = viewOf(doc, 'E');
    view.pasteHTML('<table><tr><td rowspan="2">X</td></tr><tr></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:A h:B h:C', 'c:D c:X c:F', 'c:G c:I']);
    expect(selectedRect(view.state)).toMatchObject({ top: 1, left: 1, bottom: 3, right: 2 });
  });

  it('DOCE-TABLES-1.9 keeps a blank middle row in pasted HTML aligned with the other rows', () => {
    const view = viewOf(read(table(THREE_ROWS)), 'A');
    view.pasteHTML(
      '<table><tr><td>One</td><td>Two</td></tr><tr></tr><tr><td>Three</td><td>Four</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['h:One h:Two', 'c: c:', 'c:Three c:Four']);
  });

  it('DOCE-TABLES-1.9 fills selected cells from the pasted ones', () => {
    const view = viewOf(read(table(THREE_ROWS)), 'A');
    selectCells(view, 'C', 'F');
    view.pasteHTML(SPREADSHEET, pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:A h:B', 'c:1 c:2', 'c:3 c:4']);
  });

  it("DOCE-TABLES-1.9 splits a cell spanning rows across the pasted cells' edge, in the table", () => {
    const merged: StoredNode = {
      type: 'tableCell',
      attrs: { rowspan: 2 },
      content: [paragraph('M')],
    };
    const doc = read(paragraph('Before'), {
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A', true), cell('B', true)] },
        { type: 'tableRow', content: [merged, cell('D')] },
        { type: 'tableRow', content: [cell('F')] },
      ],
    });
    const view = viewOf(doc, 'A');
    view.pasteHTML(SPREADSHEET, pasteEvent());
    // The lower part of the merged cell stays in its row, an empty cell beside F.
    expect(outline(view.state.doc)).toEqual(['p:Before', 'h:1 h:2', 'c:3 c:4', 'c: c:F']);
  });

  it('DOCE-TABLES-1.9 repeats a pasted cell across header rows and columns without changing their roles', () => {
    const doc = read({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A', true), cell('B', true)] },
        { type: 'tableRow', content: [cell('C', true), cell('D')] },
        { type: 'tableRow', content: [cell('E', true), cell('F')] },
      ],
    });
    const view = viewOf(doc, 'A');
    view.dispatch(
      view.state.tr.setSelection(CellSelection.create(doc, at(doc, 'D') - 2, at(doc, 'A') - 2)),
    );
    view.pasteHTML('<table><tr><td>new</td></tr></table>', pasteEvent());
    expect(outline(view.state.doc)).toEqual(['h:new h:new', 'h:new c:new', 'h:E c:F']);
  });

  it('DOCE-TABLES-1.9 counts a pasted row span when assigning header columns', () => {
    const doc = read({
      type: 'table',
      content: [
        { type: 'tableRow', content: [cell('A', true), cell('B')] },
        { type: 'tableRow', content: [cell('C', true), cell('D')] },
      ],
    });
    const view = viewOf(doc, 'A');
    view.pasteHTML(
      '<table><tr><td rowspan="2">Label</td><td>1</td></tr><tr><td>2</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['h:Label c:1', 'c:2']);
  });

  it.each([2, 3])(
    'DOCE-TABLES-1.9 selects just the pasted grid when its last cell spans rows in a %i-column table',
    (width) => {
      const doc = read(table([['A', 'B', 'C'].slice(0, width), ['D', 'E', 'F'].slice(0, width)]));
      const view = viewOf(doc, 'A');
      view.pasteHTML(
        '<table><tr><td>1</td><td rowspan="2">Total</td></tr><tr><td>2</td></tr></table>',
        pasteEvent(),
      );
      expect(view.state.selection).toBeInstanceOf(CellSelection);
      expect(selectedRect(view.state)).toMatchObject({ top: 0, left: 0, bottom: 2, right: 2 });
      expect(outline(view.state.doc)).toEqual(
        width === 2 ? ['h:1 h:Total', 'c:2'] : ['h:1 h:Total h:C', 'c:2 c:F'],
      );
    },
  );

  it('DOCE-TABLES-1.9 clips a pasted row span to the remaining rows of the selection', () => {
    const doc = read(
      table([
        ['A', 'B'],
        ['C', 'D'],
        ['E', 'F'],
        ['G', 'H'],
      ]),
    );
    const view = viewOf(doc, 'C');
    view.dispatch(
      view.state.tr.setSelection(CellSelection.create(doc, at(doc, 'C') - 2, at(doc, 'F') - 2)),
    );
    view.pasteHTML(
      '<table><tr><td rowspan="3">Total</td><td>1</td></tr><tr><td>2</td></tr><tr><td>3</td></tr></table>',
      pasteEvent(),
    );
    expect(outline(view.state.doc)).toEqual(['h:A h:B', 'c:Total c:1', 'c:2', 'c:G c:H']);
    expect(view.state.doc.nodeAt(at(view.state.doc, 'Total') - 2)?.attrs.rowspan).toBe(2);
    expect(selectedRect(view.state)).toMatchObject({ top: 1, left: 0, bottom: 3, right: 2 });
  });

  it.each([
    { source: SPREADSHEET, pasted: ['h:1 h:2', 'c:3 c:4'] },
    {
      source: '<table><tr><td rowspan="2" colspan="2">Total</td></tr><tr></tr></table>',
      pasted: ['h:Total', ''],
    },
  ])(
    "DOCE-TABLES-1.9 splits a cell spanning rows across the pasted cells' edge ($pasted)",
    ({ source, pasted }) => {
      const merged: StoredNode = {
        type: 'tableCell',
        attrs: { rowspan: 2 },
        content: [paragraph('M')],
      };
      const doc = read(paragraph('Before'), {
        type: 'table',
        content: [
          { type: 'tableRow', content: [cell('A', true), cell('B', true)] },
          { type: 'tableRow', content: [merged, cell('D')] },
          { type: 'tableRow', content: [cell('F')] },
        ],
      });
      const view = viewOf(doc, 'A');
      view.pasteHTML(source, pasteEvent());
      // The lower part of the merged cell stays in its row, an empty cell beside F.
      expect(outline(view.state.doc)).toEqual(['p:Before', ...pasted, 'c: c:F']);
      expect(selectedRect(view.state)).toMatchObject({ top: 0, left: 0, bottom: 2, right: 2 });
    },
  );

  it('DOCE-TABLES-1.9 keeps a table pasted outside a table a table', () => {
    const view = viewOf(read(paragraph('Before')), 'Before');
    view.pasteHTML(SPREADSHEET, pasteEvent());
    expect(outline(view.state.doc)).toEqual(['p:B', 'c:1 c:2', 'c:3 c:4', 'p:efore']);
  });
});
