// Text kept in place by a replacement that deletes far more than Myers' search follows
// (DOCE-COLLAB-4.8): the units are matched through the table of longest common subsequences.

import { Fragment, type Node, Slice } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import type { DocumentFile } from '../model/index.js';
import { tableMatches } from './common-units.js';
import { keptTextStep } from './kept-text.js';

// Three thousand letters of text another writer deletes, with one word in the middle kept.
const LONG = `${'abcdefghij'.repeat(150)} kept ${'klmnopqrst'.repeat(150)}`;

const START = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text: LONG }] },
        { type: 'paragraph', attrs: { id: 'a0000002' }, content: [{ type: 'text', text: 'end' }] },
      ],
    },
  ],
} as DocumentFile);

describe('units shared by a long run and a short one (DOCE-COLLAB-4.8)', () => {
  it('DOCE-COLLAB-4.8 matches as many units as the runs share, in order', () => {
    expect(tableMatches(['a', 'b', 'c', 'b'], ['b', 'b', 'x'])).toEqual([
      [1, 0],
      [3, 1],
    ]);
  });

  it('DOCE-COLLAB-4.8 keeps a word in place when another writer deletes thousands of letters around it', () => {
    let from = -1;
    START.descendants((node, pos) => {
      if (from < 0 && node.type.name === 'paragraph') from = pos;
      return from < 0;
    });
    const $first = START.resolve(from);
    const container = $first.parent;
    const index = $first.index();
    const to = from + container.child(index).nodeSize + container.child(index + 1).nodeSize;
    const paragraph = schema.nodes['paragraph'];
    if (!paragraph) throw new Error('No paragraph type.');
    const slice = new Slice(Fragment.from(paragraph.create(null, schema.text(' kept end'))), 0, 0);
    const step = keptTextStep(
      container,
      { from, to, removed: START.slice(from, to).content },
      slice,
      true,
    );
    expect(step).not.toBeNull();
    const doc = step?.apply(START).doc as Node;
    const inWord = from + 1 + LONG.indexOf('kept') + 2;
    const mapped = step?.getMap().mapResult(inWord, 1);
    expect(mapped?.deleted).toBe(false);
    expect(doc.textBetween(mapped?.pos ?? 0, (mapped?.pos ?? 0) + 2)).toBe('pt');
  });
});
