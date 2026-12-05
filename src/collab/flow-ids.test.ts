// @vitest-environment node
// Element ids two writers' changes repeat on the flowing layout (DOCE-COLLAB-4.11, DOCE-COLLAB-6.10):
// a block's id is on its marker, the later block takes an id made from its marker's item, and a
// block right after its twin, the same id, type, attributes and content, keeps it.

import type { Node } from 'prosemirror-model';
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

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const START = readFixture({
  formatVersion: 1,
  sections: [{ name: null, content: [paragraph('a0000001', 'one'), paragraph('a0000002', 'two')] }],
});

// A copy of a block the writers both hold: the same id, as a paste of it keeps.
const copy = (text: string) => schema.node('paragraph', { dataId: 'c0000001' }, schema.text(text));

function room() {
  const seed = headlessEditor(START);
  const relay = createRelayRoom(seed.doc);
  seed.destroy();
  const start = expectPresent(sharedDocument(relay.room));
  const [ada, grace] = [1, 2].map((id) =>
    headlessEditor(start, { doc: relay.join(id), manual: true }),
  ) as [HeadlessEditor, HeadlessEditor];
  const settle = () => {
    for (let pass = 0; pass < 3; pass += 1) {
      ada.runScheduled();
      grace.runScheduled();
      relay.deliver(() => Infinity);
    }
  };
  return { relay, ada, grace, settle };
}

// Inserts a block after the paragraph that holds `text`.
function insertAfter(editor: HeadlessEditor, text: string, block: Node): void {
  const $at = editor.state.doc.resolve(positionOf(editor.state.doc, text));
  editor.dispatch(editor.state.tr.insert($at.after(), block));
}

const idsOf = (doc: Node): string[] => {
  const ids: string[] = [];
  doc.descendants((node) => {
    if (node.isTextblock) ids.push(String(node.attrs['dataId']));
    return !node.isTextblock;
  });
  return ids;
};

describe('element ids two writers repeat on the flowing layout', () => {
  it('DOCE-COLLAB-4.11 DOCE-COLLAB-6.10 gives the later of two copies an id of its own', () => {
    const { relay, ada, grace, settle } = room();
    insertAfter(ada, 'one', copy('copied by Ada'));
    insertAfter(grace, 'two', copy('copied by Grace'));
    settle();
    const shared = expectPresent(sharedDocument(relay.room));
    const ids = idsOf(shared);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[1]).toBe('c0000001');
    for (const editor of [ada, grace]) expect(editor.state.doc.eq(shared)).toBe(true);
  });

  it('DOCE-COLLAB-4.11 DOCE-COLLAB-6.10 gives a block right after its twin an id of its own', () => {
    const { relay, ada, grace, settle } = room();
    insertAfter(ada, 'one', copy('the same'));
    insertAfter(grace, 'one', copy('the same'));
    settle();
    const shared = expectPresent(sharedDocument(relay.room));
    const ids = idsOf(shared);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(4);
    expect(ids.filter((id) => id === 'c0000001')).toHaveLength(1);
    for (const editor of [ada, grace]) expect(editor.state.doc.eq(shared)).toBe(true);
  });
});
