// @vitest-environment node
// Two writers change the structure of one paragraph offline, then both come back: on the flowing
// layout (DOCE-COLLAB-6.10) every word ends once, in the order it was written, whichever writer's
// client id is lower and whichever change reaches the room first. On the tree a split moves the
// words after it into a new block, and two such blocks at one place stand in client-id order, so
// the parts can end out of order there (DOCE-COLLAB-4.9).

import { joinBackward, setBlockType, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { wrapInList } from 'prosemirror-schema-list';
import { type Command, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { positionOf } from '../../test/flow-edits.js';
import { expectPresent } from '../../test/narrowing.js';
import { assignElementIds } from '../engine/element-ids.js';

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const START = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('a000000z', 'zero nil'),
        paragraph('a000000a', 'one two three four five six'),
        paragraph('a000000b', 'alpha beta'),
        paragraph('a000000c', 'omega psi'),
      ],
    },
  ],
});

const WORDS = 'zero nil one two three four five six alpha beta omega psi'.split(' ');

// Runs a command with the caret before `text`, each new block given its own id.
function run(editor: HeadlessEditor, command: Command, text: string): void {
  const at = positionOf(editor.state.doc, text);
  editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  command(editor.state, (tr) => {
    assignElementIds(tr, {});
    editor.dispatch(tr);
  });
}

const enter = (text: string) => (editor: HeadlessEditor) => run(editor, splitBlock, text);

const EDITS = new Map<string, (editor: HeadlessEditor) => void>([
  ['Enter before two', enter('two')],
  ['Enter before four', enter('four')],
  ['Enter before six', enter('six')],
  [
    'Enter twice before three',
    (editor) => {
      run(editor, splitBlock, 'three');
      run(editor, splitBlock, 'three');
    },
  ],
  ['join into the paragraph above', (editor) => run(editor, joinBackward, 'one')],
  ['join the next paragraph in', (editor) => run(editor, joinBackward, 'alpha')],
  [
    'a heading',
    (editor) => run(editor, setBlockType(expectPresent(schema.nodes['heading'])), 'one'),
  ],
  [
    'a list',
    (editor) => run(editor, wrapInList(expectPresent(schema.nodes['bullet_list'])), 'one'),
  ],
  [
    'Enter before four and typing',
    (editor) => {
      run(editor, splitBlock, 'four');
      editor.dispatch(editor.state.tr.insertText('NEW '));
    },
  ],
]);

const NAMES = [...EDITS.keys()];
const PAIRS = NAMES.flatMap((one) =>
  NAMES.flatMap((other) =>
    one !== other || one.startsWith('Enter before') ? [[one, other] as const] : [],
  ),
);

// The text of every block, in order.
const textOf = (doc: Node): string => {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock && node.textContent) blocks.push(node.textContent);
    return !node.isTextblock;
  });
  return blocks.join(' / ');
};

// Both writers' edits, made offline and sent in one order, with client ids in one order.
function together(edits: [string, string], order: { ids: [number, number]; adaFirst: boolean }) {
  const seed = headlessEditor(START);
  const relay = createRelayRoom(seed.doc);
  seed.destroy();
  const start = expectPresent(sharedDocument(relay.room));
  const join = (id: number) => headlessEditor(start, { doc: relay.join(id), manual: true });
  const ada = join(order.ids[0]);
  const grace = join(order.ids[1]);
  EDITS.get(edits[0])?.(ada);
  EDITS.get(edits[1])?.(grace);
  ada.runScheduled();
  grace.runScheduled();
  for (const doc of order.adaFirst ? [ada.doc, grace.doc] : [grace.doc, ada.doc]) relay.send(doc);
  for (let pass = 0; pass < 3; pass += 1) {
    relay.deliver(() => Infinity);
    ada.runScheduled();
    grace.runScheduled();
  }
  const room = expectPresent(sharedDocument(relay.room));
  const docs = [ada.state.doc, grace.state.doc];
  ada.destroy();
  grace.destroy();
  return { room, docs };
}

describe('structure changed at once on the flowing layout', () => {
  it.each(PAIRS)('DOCE-COLLAB-6.10 keeps the words in order: %s, and %s', (one, other) => {
    for (const ids of [
      [1, 2],
      [2, 1],
    ] as [number, number][]) {
      for (const adaFirst of [true, false]) {
        const tag = `ids ${ids.join(',')}, ${adaFirst ? 'first' : 'second'} edit first`;
        const { room, docs } = together([one, other], { ids, adaFirst });
        for (const doc of docs) expect(textOf(doc), tag).toBe(textOf(room));
        const text = textOf(room);
        // A join glues two words, so words are found by search, not by splitting.
        const places = WORDS.map((word) => text.indexOf(word));
        for (const word of WORDS) expect(text.split(word).length - 1, `${tag}: ${word}`).toBe(1);
        expect(
          places.every((at, index) => index === 0 || at > expectPresent(places[index - 1])),
          `${tag}: ${text}`,
        ).toBe(true);
      }
    }
  });
});
