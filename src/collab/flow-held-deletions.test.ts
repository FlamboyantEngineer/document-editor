// @vitest-environment node
// A writer's deletion across blocks and another writer's typing inside them, one of the two held in
// its editor while the other reaches it: on the flowing layout (DOCE-COLLAB-6.10) the typing stays,
// as it would had both reached the room at once, unless its block was in a table or other
// embedded block the deletion took whole (DOCE-COLLAB-4.13).

import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import {
  createRelayRoom,
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { positionOf } from '../../test/flow-edits.js';
import { assignElementIds } from '../engine/element-ids.js';
import { insertTable } from '../engine/tables.js';
import type { DocumentFile } from '../model/index.js';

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
        paragraph('a0000001', 'zero one'),
        paragraph('a0000002', 'two words'),
        {
          type: 'bulletList',
          attrs: { id: 'a0000003' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'a0000004' },
              content: [paragraph('a0000005', 'item')],
            },
          ],
        },
        paragraph('a0000006', 'three four'),
        {
          type: 'table',
          attrs: { id: 'a0000007' },
          content: [
            {
              type: 'tableRow',
              attrs: { id: 'a0000008' },
              content: [
                {
                  type: 'tableCell',
                  attrs: { id: 'a0000009' },
                  content: [paragraph('a000000a', 'cell')],
                },
              ],
            },
          ],
        },
        paragraph('a000000b', 'five six'),
      ],
    },
  ],
} as DocumentFile);

type Range = (doc: Node) => { from: number; to: number };

// From inside one text to inside another, or over whole blocks.
const across =
  (from: string, to: string): Range =>
  (doc) => ({
    from: positionOf(doc, from),
    to: positionOf(doc, to),
  });
const blocksOf =
  (first: string, last: string): Range =>
  (doc) => {
    const $from = doc.resolve(positionOf(doc, first));
    const $to = doc.resolve(positionOf(doc, last));
    return { from: $from.before($from.depth), to: $to.after($to.depth) };
  };

const CASES: { name: string; range: Range; typed: string; kept: boolean }[] = [
  {
    name: 'from inside a paragraph to inside another',
    range: across('one', 'four'),
    typed: 'words',
    kept: true,
  },
  { name: 'whole paragraphs', range: blocksOf('two', 'two'), typed: 'words', kept: true },
  { name: 'a whole list', range: blocksOf('item', 'item'), typed: 'item', kept: true },
  {
    name: 'a whole table',
    range: (doc) => {
      const $cell = doc.resolve(positionOf(doc, 'cell'));
      const depth = $cell.depth - 3;
      return { from: $cell.before(depth), to: $cell.after(depth) };
    },
    typed: 'cell',
    kept: false,
  },
];

function room(start: Node = START) {
  const seed = headlessEditor(start, { layout: 'flow' });
  const relay = createRelayRoom(seed.doc);
  seed.destroy();
  const shared = sharedDocument(relay.room, 'flow') as Node;
  const [ada, lin] = [1, 2].map((id) =>
    headlessEditor(shared, { doc: relay.join(id), manual: true, layout: 'flow' }),
  ) as [HeadlessEditor, HeadlessEditor];
  return { relay, ada, lin };
}

// Runs `first`, sent, then `held` on an editor that holds it while `first` reaches it.
function heldAfter(
  { relay, ada, lin }: ReturnType<typeof room>,
  edits: { first: (editor: HeadlessEditor) => void; held: (editor: HeadlessEditor) => void },
  holder: 'ada' | 'lin',
): Node {
  const [sender, holding] = holder === 'lin' ? [ada, lin] : [lin, ada];
  edits.first(sender);
  sender.runScheduled();
  relay.send(sender.doc);
  holding.lagging = true;
  edits.held(holding);
  relay.receive(holding.doc);
  holding.runScheduled();
  holding.lagging = false;
  holding.catchUp();
  holding.runScheduled();
  relay.send(holding.doc);
  for (let pass = 0; pass < 3; pass += 1) {
    relay.deliver(() => Infinity);
    ada.runScheduled();
    lin.runScheduled();
  }
  const shared = sharedDocument(relay.room, 'flow') as Node;
  for (const editor of [ada, lin]) expect(editor.state.doc.eq(shared)).toBe(true);
  return shared;
}

describe('a deletion across blocks while another writer types inside them', () => {
  for (const { name, range, typed, kept } of CASES) {
    for (const holder of ['ada', 'lin'] as const) {
      it(`DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 ${kept ? 'keeps' : 'deletes'} typing in ${name}, the ${holder === 'lin' ? 'typing' : 'deletion'} held`, () => {
        const deletion = (editor: HeadlessEditor) => {
          const { from, to } = range(editor.state.doc);
          editor.dispatch(editor.state.tr.delete(from, to));
        };
        const typing = (editor: HeadlessEditor) =>
          editor.dispatch(editor.state.tr.insertText('NEW', positionOf(editor.state.doc, typed)));
        const edits =
          holder === 'lin' ? { first: deletion, held: typing } : { first: typing, held: deletion };
        const shared = heldAfter(room(), edits, holder);
        expect(shared.textContent.includes('NEW')).toBe(kept);
      });
    }
  }
});

describe('a deletion from inside a cell to the block after its table while a writer types in the cell', () => {
  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 keeps the typing in the cell, the typing held', () => {
    const deletion = (editor: HeadlessEditor) => {
      const { doc } = editor.state;
      editor.dispatch(editor.state.tr.delete(positionOf(doc, 'cell'), positionOf(doc, 'six')));
    };
    const typing = (editor: HeadlessEditor) =>
      editor.dispatch(editor.state.tr.insertText('NEW', positionOf(editor.state.doc, 'ell')));
    const shared = heldAfter(room(), { first: deletion, held: typing }, 'lin');
    expect(shared.textContent.includes('NEW')).toBe(true);
  });
});

describe('a table inserted before another while a writer types in that one', () => {
  for (const holder of ['ada', 'lin'] as const) {
    it(`DOCE-COLLAB-6.10 keeps the typing in its own table's cell, the ${holder === 'lin' ? 'typing' : 'insertion'} held`, () => {
      const insertion = (editor: HeadlessEditor) => {
        const at = positionOf(editor.state.doc, 'three');
        editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
        insertTable({ rows: 1, columns: 1 })(editor.state, (tr) => {
          assignElementIds(tr, {});
          editor.dispatch(tr);
        });
      };
      const typing = (editor: HeadlessEditor) =>
        editor.dispatch(editor.state.tr.insertText('NEW', positionOf(editor.state.doc, 'cell')));
      const edits =
        holder === 'lin' ? { first: insertion, held: typing } : { first: typing, held: insertion };
      const shared = heldAfter(room(), edits, holder);
      const cells: string[] = [];
      shared.descendants((node) => {
        if (node.type.name === 'table_cell') cells.push(node.textContent);
        return true;
      });
      expect(cells).toContain('NEWcell');
    });
  }
});

const NESTED = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        paragraph('b0000001', 'aaaa'),
        {
          type: 'bulletList',
          attrs: { id: 'b0000002' },
          content: [
            {
              type: 'listItem',
              attrs: { id: 'b0000003' },
              content: [
                paragraph('b0000004', 'bbbb'),
                {
                  type: 'orderedList',
                  attrs: { id: 'b0000005' },
                  content: [
                    {
                      type: 'listItem',
                      attrs: { id: 'b0000006' },
                      content: [paragraph('b0000007', 'cccc')],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as unknown as DocumentFile);

describe('a deletion into a nested list while another writer types where it starts', () => {
  // The editor deletes from inside the first block into the nested item as a replacement around
  // the item's text, which it lifts out of the lists.
  const deletion = (editor: HeadlessEditor) => {
    const { doc } = editor.state;
    editor.dispatch(editor.state.tr.delete(positionOf(doc, 'aaaa') + 1, positionOf(doc, 'ccc')));
  };
  const typing = (editor: HeadlessEditor) =>
    editor.dispatch(editor.state.tr.insertText('NEW', positionOf(editor.state.doc, 'aaaa') + 3));

  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 keeps the typing, the deletion held', () => {
    const shared = heldAfter(room(NESTED), { first: typing, held: deletion }, 'ada');
    expect(shared.textContent.includes('NEW')).toBe(true);
  });

  it('DOCE-COLLAB-4.13 DOCE-COLLAB-6.10 keeps it as the text typed, which its writer then deletes', () => {
    const { relay, ada, lin } = room(NESTED);
    typing(lin);
    lin.runScheduled();
    relay.send(lin.doc);
    ada.lagging = true;
    deletion(ada);
    relay.receive(ada.doc);
    ada.runScheduled();
    ada.lagging = false;
    ada.catchUp();
    ada.runScheduled();
    relay.send(ada.doc);
    const at = positionOf(lin.state.doc, 'NEW');
    lin.dispatch(lin.state.tr.delete(at, at + 3));
    lin.runScheduled();
    relay.send(lin.doc);
    for (let pass = 0; pass < 3; pass += 1) {
      relay.deliver(() => Infinity);
      ada.runScheduled();
      lin.runScheduled();
    }
    const shared = sharedDocument(relay.room, 'flow') as Node;
    for (const editor of [ada, lin]) expect(editor.state.doc.eq(shared)).toBe(true);
    expect(shared.textContent.includes('NEW')).toBe(false);
  });
});
