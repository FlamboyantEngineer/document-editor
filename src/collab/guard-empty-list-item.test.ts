// A writer who may only suggest puts a table in a list item's empty paragraph and takes it back,
// in a guarded room: the item and its empty paragraph stay as they were (DOCE-SUGGESTIONS-1.13).
import { describe, expect, it } from 'vitest';
import { guardedWriters, type WriterRights } from '../../test/guarded-writers.js';
import { listSuggestions, rejectSuggestion } from '../engine/suggestion-decisions.js';
import { insertTable } from '../engine/tables.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

describe('a table suggested in an empty list item, in a guarded room', () => {
  it('DOCE-SUGGESTIONS-1.4 DOCE-SUGGESTIONS-1.13 DOCE-COLLAB-7.2 admits the writer taking it back, the item kept', () => {
    const opened = guardedWriters(
      [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One' }] }],
            },
            { type: 'listItem', content: [{ type: 'paragraph' }] },
          ],
        },
      ],
      { grace: SUGGESTER },
    );
    const { grace } = opened.writers;
    opened.sync();
    const before = grace.state.doc;
    let empty = -1;
    before.descendants((node, pos) => {
      if (empty < 0 && node.type.name === 'paragraph' && node.content.size === 0) empty = pos + 1;
      return empty < 0;
    });
    grace.select(empty);
    grace.run(insertTable({ rows: 1, columns: 1 }));
    opened.sync();
    const [table] = listSuggestions(grace.state.doc);
    grace.run(rejectSuggestion(table?.id ?? ''));
    opened.sync();
    expect(opened.refused).toEqual([]);
    expect(grace.state.doc.eq(before)).toBe(true);
    expect(opened.room()?.eq(before)).toBe(true);
  });
});
