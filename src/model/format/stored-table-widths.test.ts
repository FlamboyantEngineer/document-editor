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
  it('DOCE-FORMAT-1.10 gives every cell its columns’ widths when each column has one', () => {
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
    expect(problems).toContainEqual(
      expect.objectContaining({ message: expect.stringContaining('column widths') }),
    );
  });

  it('DOCE-FORMAT-1.10 keeps no widths when a column has none, a width of 0 counting as none', () => {
    const { doc, problems } = read([
      [cell({ colwidth: [120] }), cell({ colwidth: [0] })],
      [cell({ colwidth: [120] }), cell()],
    ]);
    expect(widthsOf(doc)).toEqual([
      [null, null],
      [null, null],
    ]);
    expect(problems).toHaveLength(1);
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
