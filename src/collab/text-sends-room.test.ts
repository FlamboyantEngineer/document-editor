// Text one writer replaces whole while another types inside it, in either order: the replacement
// deletes every old letter, and the other writer's typing stays once (DOCE-COLLAB-4.12).
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { editingRoom } from '../../test/editing-room-fixtures.js';
import { textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';

const start = documentSchema.node('doc', null, [
  documentSchema.node('paragraph', null, [documentSchema.text('one two three')]),
]);

const textOf = (doc: Node) => doc.textBetween(0, doc.content.size);

describe('text replaced whole while another writer types inside it', () => {
  for (const first of ['replacement', 'typing'] as const) {
    it(`DOCE-COLLAB-4.12 deletes every old letter when the ${first} reaches the room first`, () => {
      const room = editingRoom(
        start,
        first === 'replacement' ? ['ada', 'grace'] : ['grace', 'ada'],
      );
      const [ada, grace] = first === 'replacement' ? room.readers : [...room.readers].reverse();
      if (!ada || !grace) throw new Error('The room has no readers.');
      const from = textAt(ada.state.doc, 'one two three');
      ada.dispatch(
        ada.state.tr
          .setSelection(TextSelection.create(ada.state.doc, from, from + 'one two three'.length))
          .insertText('New'),
      );
      const at = textAt(grace.state.doc, 'two');
      for (const [offset, key] of Array.from('big ').entries()) {
        grace.dispatch(grace.state.tr.insertText(key, at + offset));
        grace.runScheduled();
      }
      room.settle();
      const text = textOf(expectPresent(room.shared()));
      expect(['big New', 'Newbig ']).toContain(text);
      for (const reader of room.readers) expect(textOf(reader.state.doc)).toBe(text);
    });
  }
});
