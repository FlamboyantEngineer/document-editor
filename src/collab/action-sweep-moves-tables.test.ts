import { describe, expect, it } from 'vitest';
import { type PreparedMove, sweepAfterMoves } from '../../test/command-sweep.js';
import { installEditorDom } from '../../test/editor-dom.js';

// As action-sweep-moves.test.ts, for footnotes, list switches and suggestions after a section
// break (comments-and-suggestions) and for a table whose rows another writer, or the writer, moved
// (table-rich-cells), whose row and cell actions are those row records reach (DOCE-COLLAB-4.9).

installEditorDom();

const SWEPT: readonly (readonly [string, PreparedMove['move']])[] = [
  ['comments-and-suggestions', 'split'],
  ['table-rich-cells', 'rows'],
];

describe('actions offered after a move in the room', () => {
  it.each(SWEPT)(
    'DOCE-COLLAB-4.9 makes every action in %s after a %s move by either writer as without one',
    async (name, move) => {
      const { changed, after } = await sweepAfterMoves(name, move);
      expect(changed).toBeGreaterThan(100);
      for (const [by, { declined, cutOff }] of Object.entries(after)) {
        expect(declined, by).toEqual([]);
        expect(cutOff, by).toEqual([]);
      }
    },
    900_000,
  );
});
