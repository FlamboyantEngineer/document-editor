import { describe, expect, it } from 'vitest';
import type { StoredNode } from '../format/document-format.js';
import { fitStoredTables } from './stored-table-widths.js';

function cell(colwidth: number[] | null, colspan = 1, rowspan = 1): StoredNode {
  const attrs: NonNullable<StoredNode['attrs']> = {};
  if (colspan > 1) attrs.colspan = colspan;
  if (rowspan > 1) attrs.rowspan = rowspan;
  if (colwidth) attrs.colwidth = colwidth;
  return { type: 'tableCell', attrs, content: [{ type: 'paragraph' }] };
}

const table = (...rows: StoredNode[][]): StoredNode => ({
  type: 'table',
  content: rows.map((content) => ({ type: 'tableRow', content })),
});

const widths = (node: StoredNode | undefined) =>
  node?.content?.map((row) => row.content?.map((each) => each.attrs?.colwidth));

describe('fitting stored tables', () => {
  it('DOCE-IMPORT-3.3 shrinks a wide table, spanned cells included, to the width', () => {
    const wide = table([cell([300]), cell([300]), cell([600])], [cell([300, 300], 2), cell([600])]);
    const [fitted] = fitStoredTables([wide], 600);
    expect(widths(fitted)).toEqual([
      [[150], [150], [300]],
      [[150, 150], [300]],
    ]);
  });

  it('DOCE-IMPORT-3.3 gives a cell beside one spanning rows the width of its own column', () => {
    const wide = table(
      [cell([300], 1, 2), cell([300]), cell([600])],
      [cell([300, 600], 2)],
      [cell([300]), cell([300]), cell([600])],
    );
    const [fitted] = fitStoredTables([wide], 600);
    expect(widths(fitted)).toEqual([[[150], [150], [300]], [[150, 300]], [[150], [150], [300]]]);
  });

  it('DOCE-IMPORT-3.3 fits tables nested in other blocks and leaves narrow ones as they are', () => {
    const narrow = table([cell([100]), cell([100])]);
    const quote: StoredNode = { type: 'blockquote', content: [table([cell([900]), cell([300])])] };
    const [kept, inQuote] = fitStoredTables([narrow, quote], 400);
    expect(kept).toBe(narrow);
    expect(widths(inQuote?.content?.[0])).toEqual([[[300], [100]]]);
  });

  it('DOCE-IMPORT-3.3 leaves a table whose widths are unset', () => {
    const unset = table([cell(null), cell([900])]);
    expect(fitStoredTables([unset], 400)).toEqual([unset]);
  });

  it('DOCE-IMPORT-3.3 fits a captioned table and respects the column beside a rowspan', () => {
    const spanning = { ...cell([400]), attrs: { colwidth: [400], rowspan: 2 } };
    const grid = table([spanning, cell([800])], [cell([800])]);
    const caption: StoredNode = { type: 'caption', content: [{ type: 'text', text: 'Totals' }] };
    const [fitted] = fitStoredTables(
      [{ ...grid, content: [caption, ...(grid.content ?? [])] }],
      600,
    );
    expect(fitted?.content?.[0]).toBe(caption);
    expect(widths(fitted)?.slice(1)).toEqual([[[200], [400]], [[400]]]);
    expect(fitted?.content?.[1]?.content?.[0]?.attrs?.rowspan).toBe(2);
  });
});
