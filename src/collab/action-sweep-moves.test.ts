import { describe, expect, it } from 'vitest';
import { sweepAfterMoves } from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';

// Every action a writer is offered at every kind of place, run in a room that holds a placement
// record (DOCE-COLLAB-4.9) made by the swept writer or by the other, against the same sweep in a
// room without one: an action that changes the document there changes it here too.
//
// Sweeping every document after every kind of move would take far longer than one test job. These
// documents hold the places such records reach: lists nested in sections and their keys
// (nested-lists) and layouts, contents and captions (contents-lists) here; footnotes, list
// switches and suggestions (comments-and-suggestions) and a table whose rows moved
// (table-rich-cells) in action-sweep-moves-tables.test.ts, so the two run side by side.

installEditorDom();

describe('actions offered after a section break in the room', () => {
  it.each(['nested-lists', 'contents-lists'])(
    'DOCE-COLLAB-4.9 makes every action in %s after a section break by either writer as without one',
    async (name) => {
      const { changed, after } = await sweepAfterMoves(name, 'split');
      expect(changed).toBeGreaterThan(100);
      for (const [by, { declined, cutOff }] of Object.entries(after)) {
        expect(declined, by).toEqual([]);
        expect(cutOff, by).toEqual([]);
      }
    },
    900_000,
  );
});
