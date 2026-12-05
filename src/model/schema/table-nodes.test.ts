import { DOMSerializer } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema, findNode, parseMarkup, roundTrip } from '../../../test/document-markup.js';
import { expectInstance } from '../../../test/narrowing.js';
import type { Fields } from '../../utils/value-guards.js';

const cell = (tag: 'td' | 'th', text: string, extra = '') =>
  `<${tag} colspan="1" rowspan="1" data-text-align="left" data-vertical-align="middle" style="text-align: left; vertical-align: middle;"${extra}><p>${text}</p></${tag}>`;

describe('table nodes', () => {
  it('DOCE-SCHEMA-3.5 reads header, body and footer rows as the table body', () => {
    const html =
      '<table><caption>Totals</caption><thead><tr><th>Item</th></tr></thead><tbody><tr><td>Pen</td></tr></tbody><tfoot><tr><td>Sum</td></tr></tfoot></table>';
    const doc = parseMarkup(html);
    const table = findNode(doc, 'table');
    expect(table?.childCount).toBe(3);
    // A pasted table's caption element is its caption, before it in the node holding both.
    expect(findNode(doc, 'table_figure')?.firstChild?.textContent).toBe('Totals');
    expect(table?.textContent).toBe('ItemPenSum');
  });

  it('DOCE-SCHEMA-3.5 keeps a table border, its caption and each cell attribute', () => {
    const colour = ' data-text-color="#333" data-background-color="#eee"';
    const styled =
      '<td colspan="1" rowspan="1" data-text-align="center" data-vertical-align="top" style="text-align: center; vertical-align: top; height: 40px; min-height: 40px; color: rgb(51, 51, 51); background-color: rgb(238, 238, 238);" data-colwidth="120" data-row-height="40"' +
      `${colour}><p>B</p></td>`;
    const html = `<table data-caption-text="Prices" class="table-border-1px"><tbody><tr>${cell('th', 'A')}${styled}</tr></tbody></table>`;
    const doc = parseMarkup(html);
    expect(findNode(doc, 'table')?.attrs).toMatchObject({ tableBorderClass: 'table-border-1px' });
    expect(findNode(doc, 'table_caption')?.textContent).toBe('Prices');
    expect(findNode(doc, 'table_cell')?.attrs).toMatchObject({
      textAlign: 'center',
      verticalAlign: 'top',
      rowHeight: 40,
      colwidth: [120],
      textColor: '#333',
      backgroundColor: '#eee',
    });
    const columns =
      '<colgroup><col><col style="width: var(--doc-table-column-width, 120px); --doc-table-column-cap: min(120px, calc(var(--doc-table-column-room) * 0.5));"></colgroup>';
    const caption =
      '<div class="doc-caption-line doc-table-caption-line" data-caption-kind="table">' +
      '<span class="doc-caption-text" data-doc-caption-text="true">Prices</span>' +
      '<span class="doc-caption-continued" data-doc-caption-continued="true"></span></div>';
    const table = html
      .replace(' data-caption-text="Prices"', ' data-table-columns="mixed"')
      .replace('<tbody>', `${columns}<tbody>`);
    const written = `<div class="doc-table-figure">${caption}${table}</div>`;
    expect(roundTrip(html)).toBe(written);
    // What the editor writes reads back as it was.
    expect(roundTrip(written)).toBe(written);
  });

  it('DOCE-SCHEMA-3.5 reads and writes only the alignments a cell takes', () => {
    const pasted =
      '<table><tr><td data-text-align="left; position: fixed; inset: 0" data-vertical-align="top; position: fixed">A</td>' +
      '<td style="text-align: justify; vertical-align: bottom">B</td></tr></table>';
    const cells: Fields[] = [];
    parseMarkup(pasted).descendants((node) => {
      if (node.type.name === 'table_cell') cells.push(node.attrs);
    });
    expect(cells[0]).toMatchObject({ textAlign: 'left', verticalAlign: 'middle' });
    expect(cells[1]).toMatchObject({ textAlign: 'justify', verticalAlign: 'bottom' });
    // A stored or synced cell holds what it was given, and is written with the defaults.
    const { table_cell: cell, paragraph } = documentSchema.nodes;
    if (!cell || !paragraph) throw new Error('The schema has tables');
    const stored = cell.create(
      { textAlign: 'right; position: fixed; inset: 0', verticalAlign: 'top; z-index: 9999' },
      paragraph.create(),
    );
    const dom = expectInstance(
      DOMSerializer.fromSchema(documentSchema).serializeNode(stored),
      HTMLElement,
    );
    // Only an element in the document has a computed style, as in a browser.
    document.body.append(dom);
    expect(dom).toHaveStyle({ textAlign: 'left', verticalAlign: 'middle' });
    expect(dom).not.toHaveStyle({ position: 'fixed' });
    expect(dom).not.toHaveStyle({ zIndex: '9999' });
    expect(dom).toHaveAttribute('data-text-align', 'left');
    expect(dom).toHaveAttribute('data-vertical-align', 'middle');
    dom.remove();
  });

  it('DOCE-SCHEMA-3.5 keeps a span between 1 and 1000 rows or columns', () => {
    const pasted =
      '<table><tr><td colspan="99999999" rowspan="-4">A</td><td colspan="2.7" rowspan="many">B</td></tr></table>';
    const spans: unknown[] = [];
    parseMarkup(pasted).descendants((node) => {
      if (node.type.name === 'table_cell') spans.push([node.attrs.colspan, node.attrs.rowspan]);
    });
    expect(spans).toEqual([
      [1000, 1],
      [2, 1],
    ]);
    // A stored or synced span outside them is refused when the document is checked.
    const { table_cell: cell, paragraph } = documentSchema.nodes;
    if (!cell || !paragraph) throw new Error('The schema has tables');
    for (const span of [0, -3, 2.5, 100_000, '2', null]) {
      expect(() => cell.create({ colspan: span }, paragraph.create()).check()).toThrow(RangeError);
      expect(() => cell.create({ rowspan: span }, paragraph.create()).check()).toThrow(RangeError);
    }
    expect(() =>
      cell.create({ colspan: 1000, rowspan: 2 }, paragraph.create()).check(),
    ).not.toThrow();
  });

  it('DOCE-SCHEMA-3.5 sizes an unaligned table once every column has a width', () => {
    const { table, table_row: row, table_cell: cell, paragraph } = documentSchema.nodes;
    if (!table || !row || !cell || !paragraph) throw new Error('The schema has tables');
    const sized = (width: number | null) =>
      cell.create({ colwidth: width ? [width] : null }, paragraph.create());
    const render = (...cells: ReturnType<typeof sized>[]): readonly unknown[] => {
      const output = table.spec.toDOM?.(table.create(null, [row.create(null, cells)]));
      return Array.isArray(output) ? output : [];
    };
    const [, attrs, columns] = render(sized(100), sized(300));
    expect(attrs).toMatchObject({
      'data-table-columns': 'fixed',
      style: 'width:calc(400px + var(--doc-table-border-width, 1px));max-width:100%',
    });
    expect(columns).toEqual([
      'colgroup',
      [
        'col',
        {
          style: 'width:var(--doc-table-column-width, 100px);--doc-table-column-proportion:25%',
        },
      ],
      [
        'col',
        {
          style: 'width:var(--doc-table-column-width, 300px);--doc-table-column-proportion:75%',
        },
      ],
    ]);
    const [, partly, partColumns] = render(sized(100), sized(null));
    expect(partly).not.toHaveProperty('style');
    expect(partly).toMatchObject({ 'data-table-columns': 'mixed' });
    expect(partColumns).toEqual([
      'colgroup',
      [
        'col',
        {
          style:
            'width:var(--doc-table-column-width, 100px);--doc-table-column-cap:min(100px, calc(var(--doc-table-column-room) * 0.5))',
        },
      ],
      ['col'],
    ]);
  });

  it('DOCE-SCHEMA-3.5 sizes an aligned table from its first row', () => {
    const row = `<tr>${cell('td', 'A', ' data-colwidth="100"')}${cell('td', 'B', ' data-colwidth="300"')}</tr>`;
    const html = `<table data-object-layout="fit-page-width"><tbody>${row}</tbody></table>`;
    const written = roundTrip(html);
    expect(written).toContain(
      '<colgroup><col style="width: 25%;"><col style="width: 75%;"></colgroup>',
    );
    expect(written).toContain(
      'style="margin-left: 0px; margin-right: 0px; width: 100%; max-width: 100%;"',
    );
  });

  it('DOCE-SCHEMA-3.5 gives a new cell an empty paragraph first', () => {
    const table = findNode(parseMarkup('<table><tr><td>A</td></tr></table>'), 'table');
    const created = table?.type.schema.nodes.table_cell?.createAndFill();
    expect(created?.firstChild?.type.name).toBe('paragraph');
  });
});
