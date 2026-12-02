// Edits of a short flow by the editor's own commands, for the tests of the flowing layout
// (DOCE-COLLAB-6.10): a split, a join, a change of type or nesting, as the editor makes them.

import type { Node } from 'prosemirror-model';
import { type Command, EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { assignElementIds } from '../src/engine/element-ids.js';
import type { DocumentFile } from '../src/model/index.js';
import { readFixture } from './collab-fixtures.js';

const paragraph = (id: string, words: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text: words }],
});

/** Two paragraphs and a list of two items. */
export const FLOW_START = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('a0000001', 'one two three'),
        paragraph('a0000002', 'four five six'),
        {
          type: 'bulletList',
          attrs: { id: 'b0000001' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'c0000001' },
              content: [paragraph('a0000003', 'seven')],
            },
            {
              type: 'listItem',
              attrs: { id: 'c0000002' },
              content: [paragraph('a0000004', 'eight')],
            },
          ],
        },
      ],
    },
  ],
} as DocumentFile);

/** The position of the first `text` in `doc`. */
export function positionOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText) {
      const index = node.text?.indexOf(text) ?? -1;
      if (index >= 0) found = pos + index;
    }
    return found < 0;
  });
  if (found < 0) throw new Error(`No text "${text}".`);
  return found;
}

/**
 * The document a command makes on `FLOW_START` with the caret before `text`, each new block given
 * its own id, as the editor gives it.
 */
export function afterCommand(command: Command, text: string): Node {
  let state = EditorState.create({ doc: FLOW_START });
  state = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, positionOf(FLOW_START, text))),
  );
  let made: Transaction | null = null;
  command(state, (tr) => (made = tr));
  if (!made) throw new Error('The command did nothing.');
  const tr = state.apply(made).tr;
  assignElementIds(tr, {});
  return tr.doc;
}
