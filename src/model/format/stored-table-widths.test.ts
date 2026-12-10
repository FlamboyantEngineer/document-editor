import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import type { Fields } from '../../utils/value-guards.js';
import { type DocumentFile, readDocumentFile, type StoredNode } from '../index.js';

const cell = (attrs: Fields = {}): StoredNode => ({
  type: 'tableCell',
  attrs,
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }],
});
const fileOf = (rows: StoredNode[][]): DocumentFile => ({
  formatVersion: 1,
  template: null,
  sections: [
    {
      name: 'body',
      content: [
        {
          type: 'table',
          content: [
            { type: 'caption' },
            ...rows.map((content): StoredNode => ({ type: 'tableRow', content })),
          ],
        },
      ],
    },
  ],
});

// The widths each cell of the table read holds, row by row.
function widthsOf(doc: Node): unknown[][] {
  const rows: unknown[][] = [];
  doc.descendants((node) => {
    if (node.type.name === 'table_row') {
      const cells: unknown[] = [];
      node.forEach((each) => cells.push(each.attrs.colwidth));
      rows.push(cells);
    }
    return true;
  });
  return rows;
}

const read = (rows: StoredNode[][]) =>
  readDocumentFile(fileOf(rows), documentSchema, { unknown: 'drop' });

describe('a stored table’s column widths', () => {
  it('DOCE-FORMAT-1.10 gives every cell its column’s width when some cells give it', () => {
    const { doc, problems } = read([
      [cell({ colwidth: [120] }), cell()],
      [cell({ colwidth: [100] }), cell({ colwidth: [140] })],
      [cell({ colwidth: [120] }), cell({ colwidth: [140] })],
    ]);
    expect(widthsOf(doc)).toEqual([
      [[120], [140]],
      [[120], [140]],
      [[120], [140]],
    ]);
    expect(problems).toEqual([]);
  });

  it('DOCE-FORMAT-1.10 keeps a column no cell gives a width without one, 0 in a cell spanning it', () => {
    const mixed = read([
      [cell({ colwidth: [120] }), cell()],
      [cell(), cell()],
    ]);
    expect(widthsOf(mixed.doc)).toEqual([
      [[120], null],
      [[120], null],
    ]);
    const spanning = read([[cell({ colspan: 2 })], [cell({ colwidth: [80] }), cell()]]);
    expect(widthsOf(spanning.doc)).toEqual([[[80, 0]], [[80], null]]);
  });

  it('DOCE-FORMAT-1.10 reads complete widths, a spanning cell’s among them, and no widths as they are', () => {
    const complete = read([
      [cell({ colspan: 2, colwidth: [80, 90] })],
      [cell({ colwidth: [80] }), cell({ colwidth: [90] })],
    ]);
    expect(widthsOf(complete.doc)).toEqual([[[80, 90]], [[80], [90]]]);
    expect(complete.problems).toEqual([]);
    const none = read([[cell(), cell()]]);
    expect(widthsOf(none.doc)).toEqual([[null, null]]);
    expect(none.problems).toEqual([]);
  });
});
