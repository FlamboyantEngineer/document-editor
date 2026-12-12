// A fixed seed for two writers moving and editing the same row (DOCE-LABS-9.2). The second cell
// has both an inline style and an anchor, so comparing text alone cannot pass the check.
import type { DocumentFile, StoredNode } from '../../src/model/index.js';

export function placementDocument(): DocumentFile {
  const rows = ['one two', 'red blue', 'low high'].map((line, row) => ({
    type: 'tableRow',
    attrs: { id: 'a000000' + String(row) },
    content: line.split(' ').map((word, column) => {
      const id = String(row) + String(column);
      const text: StoredNode = { type: 'text', text: word };
      if (word === 'two') {
        text.marks = [{ type: 'bold' }, { type: 'comment', attrs: { thread: 'note' } }];
      }
      return {
        type: 'tableCell',
        attrs: { id: 'b00000' + id },
        content: [{ type: 'paragraph', attrs: { id: 'c00000' + id }, content: [text] }],
      };
    }),
  }));
  const table = {
    type: 'table',
    attrs: { id: 'd0000001' },
    content: [{ type: 'caption', attrs: { id: 'd0000002' } }, ...rows],
  };
  return { formatVersion: 1, sections: [{ name: null, content: [table] }] };
}
