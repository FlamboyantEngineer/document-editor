import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { beforeEach, describe, expect, it } from 'vitest';
import { installFakeCanvas } from '../../../test/canvas-fixtures.js';
import {
  blockBuilders,
  standInBlockLayout,
  standInTextLayout,
} from '../../../test/layout-engine-fixtures.js';
import { expectContainer } from '../../../test/measurements.js';
import type { LayoutBlock } from '../../model/index.js';
import { createDocumentSchema } from '../../model/schema/document-schema.js';
import { BASE_TEMPLATE } from '../../model/templates/base-template.js';
import { createPagesTextEngine } from '../../pagination/text-engine.js';
import { tableBorders, tableColumns } from './table-columns.js';
import type { BlockGeometry } from './types.js';

const schema = createDocumentSchema();
const { node, cell, row, table, caption, paragraph, heading, item, list } = blockBuilders(schema);
const { layout } = standInBlockLayout();
const place = { width: 600 };

function blockOf(geometry: BlockGeometry): LayoutBlock {
  if (!geometry.ok) throw new Error(geometry.reason);
  return geometry.block;
}

const rowsOf = (block: LayoutBlock) =>
  expectContainer(block.measurement).children.map(({ top, bottom }) => [top, bottom]);

const figure = (inner: ReturnType<typeof table>, length = 0) =>
  node('table_figure', null, [caption('table_caption', length), inner]);

const widths = (...values: number[]) => values.map((colwidth) => cell(1, { colwidth: [colwidth] }));

describe('table columns', () => {
  const borders = { vertical: 1, horizontal: 1 };

  it('DOCE-PAGINATION-10.5 shares what columns without a width leave equally', () => {
    const unset = table(null, row(cell(1), cell(1)));
    expect(tableColumns(unset, { available: 601, borders, count: 2 })).toEqual({
      widths: [300, 300],
      width: 601,
    });
    const mixed = table(null, row(cell(1, { colwidth: [100] }), cell(1), cell(1)));
    expect(tableColumns(mixed, { available: 601, borders, count: 3 }).widths).toEqual([
      100, 250, 250,
    ]);
  });

  it('DOCE-PAGINATION-10.5 keeps stored widths and scales a table too wide to fit', () => {
    const sized = table(null, row(...widths(100, 200)));
    expect(tableColumns(sized, { available: 601, borders, count: 2 })).toEqual({
      widths: [100, 200],
      width: 301,
    });
    expect(tableColumns(sized, { available: 151, borders, count: 2 })).toEqual({
      widths: [50, 100],
      width: 151,
    });
  });

  it('DOCE-PAGINATION-10.5 leaves a column without a width a share when stored widths fill the table', () => {
    // A 400px column in a 200px table would take it all; the column without a width keeps an
    // equal share of the room and the stored one is scaled into the rest.
    const crowded = table(null, row(cell(1, { colwidth: [400] }), cell(1)));
    expect(tableColumns(crowded, { available: 201, borders, count: 2 })).toEqual({
      widths: [100, 100],
      width: 201,
    });
    const two = table(
      null,
      row(cell(1, { colwidth: [300] }), cell(1, { colwidth: [100] }), cell(1)),
    );
    expect(tableColumns(two, { available: 301, borders, count: 3 }).widths).toEqual([150, 50, 100]);
  });

  it('DOCE-PAGINATION-10.5 gives an aligned table’s columns a default and fits one to the page', () => {
    const centred = table({ objectLayout: 'center' }, row(cell(1, { colwidth: [150] }), cell(1)));
    expect(tableColumns(centred, { available: 601, borders, count: 2 })).toEqual({
      widths: [150, 100],
      width: 251,
    });
    const fitted = table({ objectLayout: 'fit-page-width' }, row(...widths(100, 300)));
    expect(tableColumns(fitted, { available: 401, borders, count: 2 }).widths).toEqual([100, 300]);
    expect(tableColumns(fitted, { available: 801, borders, count: 2 }).widths).toEqual([200, 600]);
  });

  it('DOCE-PAGINATION-10.5 draws the lines each border class draws', () => {
    const plain = table(null, row(cell(1)));
    expect(tableBorders(plain, 2)).toEqual({ vertical: 2, horizontal: 2 });
    expect(tableBorders(table({ tableBorderClass: 'table-border-none' }, row(cell(1))), 2)).toEqual(
      {
        vertical: 0,
        horizontal: 0,
      },
    );
    expect(
      tableBorders(table({ tableBorderClass: 'table-border-horizontal' }, row(cell(1))), 2),
    ).toEqual({ vertical: 0, horizontal: 2 });
    expect(tableBorders(table({ tableBorderClass: 'table-border-1px' }, row(cell(1))), 2)).toEqual({
      vertical: 1,
      horizontal: 1,
    });
  });
});

describe('table rows', () => {
  it('DOCE-PAGINATION-10.5 makes each row as tall as its tallest cell, with padding and borders', () => {
    // Two 299.5px columns leave 282.5px inside 8px padding and the borders: 47 characters a line.
    const block = blockOf(
      layout.layoutBlock(
        figure(table(null, row(cell(10), cell(100)), row(cell(10), cell(10)))),
        place,
      ),
    );
    // Rows of 54 + 17 and 18 + 17, with half a border above the first and below the last.
    expect(rowsOf(block)).toEqual([
      [0, 71],
      [71, 106],
    ]);
    // The empty caption still shows its label line above: 16 + 2 + 2.
    expect(block).toMatchObject({ height: 20 + 107, marginTop: 0, marginBottom: 8 });
  });

  it('DOCE-PAGINATION-10.5 DOCE-PAGINATION-10.10 quantizes each vertical table padding edge', () => {
    const { layout: fractional } = standInBlockLayout({
      template: {
        ...BASE_TEMPLATE,
        styles: { table: { border: { width: '0.6pt' }, cellPadding: '3.3pt' } },
      },
    });
    const inner = table(null, row(cell(10)), row(cell(10, { rowHeight: 45 })));
    const block = blockOf(fractional.layoutBlock(figure(inner, 10), place));
    // A combined 4.8px cell edge takes 4.796875px and a 0.4px outer edge takes 0.390625px
    // at the layout scale of 1. Neither the 18px text line nor the 20px caption is rounded.
    expect(rowsOf(block)).toEqual([
      [0, 27.59375],
      [27.59375, 82.1875],
    ]);
    expect(block.height).toBe(102.96875);
  });

  it('DOCE-PAGINATION-10.5 measures a large table with a spanning cell in one walk of its grid', () => {
    const wide = row(...Array.from({ length: 16 }, () => cell(1)));
    const spanning = row(...Array.from({ length: 14 }, () => cell(1)), cell(1, { colspan: 2 }));
    const rows = [...Array.from({ length: 31 }, () => wide), spanning];
    const inner = table({ captionEnabled: false }, ...rows);
    const grid = TableMap.get(inner);
    const slots = grid.map;
    let reads = 0;
    const counted: number[] = [];
    for (const [index, slot] of slots.entries()) {
      Object.defineProperty(counted, index, {
        enumerable: true,
        get: () => {
          reads += 1;
          return slot;
        },
      });
    }
    grid.map = counted;
    try {
      const block = blockOf(layout.layoutBlock(figure(inner), place));
      expect(rowsOf(block)).toHaveLength(32);
      expect(block.height).toBe(32 * 35 + 1);
      expect(reads).toBe(slots.length);
    } finally {
      grid.map = slots;
    }
  });

  it('DOCE-PAGINATION-11.17 measures a table of single cells row by row, without its grid', () => {
    const wide = row(...Array.from({ length: 16 }, () => cell(1)));
    const inner = table({ captionEnabled: false }, ...Array.from({ length: 32 }, () => wide));
    const grid = TableMap.get(inner);
    const slots = grid.map;
    let reads = 0;
    const counted: number[] = [];
    for (const [index, slot] of slots.entries()) {
      Object.defineProperty(counted, index, {
        enumerable: true,
        get: () => {
          reads += 1;
          return slot;
        },
      });
    }
    grid.map = counted;
    try {
      const block = blockOf(layout.layoutBlock(figure(inner), place));
      expect(rowsOf(block)).toHaveLength(32);
      expect(block.height).toBe(32 * 35 + 1);
      expect(reads).toBe(0);
    } finally {
      grid.map = slots;
    }
  });

  it('DOCE-PAGINATION-10.5 grows the rows a tall cell spans as Chromium does, and honours a row height', () => {
    const spanning = cell(300, { rowspan: 2 });
    const block = blockOf(
      layout.layoutBlock(figure(table(null, row(spanning, cell(10)), row(cell(10)))), place),
    );
    // The spanning cell needs 7 lines (126 + 17): the two rows of 35 share the 73 it lacks in
    // proportion to their heights, as Chromium spreads it.
    expect(rowsOf(block)).toEqual([
      [0, 71.5],
      [71.5, 143],
    ]);
    // Rows of 35 and 53 (two lines in the second): 143 - 88 = 55 shared 35 to 53.
    const uneven = blockOf(
      layout.layoutBlock(figure(table(null, row(spanning, cell(10)), row(cell(60)))), place),
    );
    const [first, second] = rowsOf(uneven);
    expect(first?.[1]).toBeCloseTo(35 + (55 * 35) / 88, 9);
    expect(second?.[1]).toBeCloseTo(143, 9);
    const tall = blockOf(
      layout.layoutBlock(figure(table(null, row(cell(10, { rowHeight: 60 })))), place),
    );
    expect(rowsOf(tall)).toEqual([[0, 77]]);
  });

  it('DOCE-PAGINATION-10.5 DOCE-PAGINATION-4.5 sets a caption above the table within its width', () => {
    const sized = table(null, row(cell(1, { colwidth: [119] })));
    // The table is 120px wide: a 40-character caption takes two lines of 20 characters.
    const block = blockOf(layout.layoutBlock(figure(sized, 40), place));
    expect(block.height).toBe(2 + 32 + 2 + (18 + 17 + 1));
    // The caption's box goes with the rows, for a later part that shows none (DOCE-PAGINATION-4.5).
    expect(block.measurement).toMatchObject({ caption: 36 });
    const hidden = table({ captionEnabled: false }, row(cell(1, { colwidth: [119] })));
    const without = blockOf(layout.layoutBlock(figure(hidden, 40), place));
    expect(without.height).toBe(36);
    expect(without.measurement).not.toHaveProperty('caption');
  });

  it('DOCE-PAGINATION-10.5 takes no cell padding in a header', () => {
    const block = blockOf(
      layout.layoutBlock(figure(table({ captionEnabled: false }, row(cell(10)))), {
        width: 600,
        region: 'header',
      }),
    );
    expect(block).toMatchObject({ height: 18 + 1 + 1, marginBottom: 0 });
  });
});

// The alignment each text block is laid out with, by its type, in a table of one cell.
function alignsIn(own: ProseMirrorNode): (readonly [string, unknown])[] {
  const standIn = standInTextLayout();
  const aligns: (readonly [string, unknown])[] = [];
  const { layout: recording } = standInBlockLayout({
    text: {
      ...standIn,
      layoutText: (block, at) => {
        aligns.push([block.type.name, at.align]);
        return standIn.layoutText(block, at);
      },
    },
  });
  blockOf(recording.layoutBlock(figure(table(null, row(own))), place));
  return aligns.filter(([name]) => name !== 'table_caption');
}

describe('cell alignment', () => {
  it('DOCE-PAGINATION-10.5 lays a cell’s paragraphs and headings out at its alignment, in lists too', () => {
    for (const textAlign of ['center', 'right', 'justify']) {
      const own = node('table_cell', { textAlign }, [
        paragraph(4),
        heading(4, 2),
        list(item(paragraph(4))),
      ]);
      expect(alignsIn(own)).toEqual([
        ['paragraph', textAlign],
        ['heading', textAlign],
        ['paragraph', textAlign],
      ]);
    }
    // A header cell as a body cell.
    const header = node('table_header', { textAlign: 'right' }, [paragraph(4)]);
    expect(alignsIn(header)).toEqual([['paragraph', 'right']]);
  });

  it('DOCE-PAGINATION-10.5 leaves a block its own alignment in a cell at the default', () => {
    expect(alignsIn(cell(4))).toEqual([['paragraph', undefined]]);
    // A cell at the default inside a centred one clears the outer cell's alignment.
    const inner = figure(table(null, row(cell(4))));
    const outer = node('table_cell', { textAlign: 'center' }, [paragraph(4), inner]);
    expect(alignsIn(outer)).toEqual([
      ['paragraph', 'center'],
      ['paragraph', undefined],
    ]);
  });
});

// The first line of the one paragraph in a cell aligned so, as the pages draw it.
function cellLine(textAlign: string) {
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const own = node('table_cell', { textAlign }, [node('paragraph', null, [schema.text('Start')])]);
  const wide = node('table_cell', null, [node('paragraph', null, [schema.text('Run')])]);
  const shown = figure(table(null, row(own, wide)));
  const [lines] = [...engine.nestedLines(shown, null).entries()].flatMap(([block, drawn]) =>
    block === own.firstChild ? [drawn] : [],
  );
  engine.destroy();
  if (!lines) throw new Error('no lines for the cell');
  return { line: lines.lines[0], width: lines.width, justify: lines.justify };
}

describe('cell alignment in the pages’ engine', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-10.5 DOCE-PAGINATION-11.2 starts a centred or right-aligned cell’s line in from its left', () => {
    const left = cellLine('left');
    expect(left.line?.left).toBe(0);
    const centred = cellLine('center');
    const free = centred.width - (centred.line?.width ?? 0);
    expect(free).toBeGreaterThan(0);
    expect(centred.line?.left).toBeCloseTo(free / 2, 5);
    const right = cellLine('right');
    expect(right.line?.left).toBeCloseTo(free, 5);
    expect(cellLine('justify').justify).toBe(true);
    expect(centred.justify).toBe(false);
  });
});
