// @vitest-environment node
// A writer's own mark not yet sent when another writer's mark of the same type reaches the editor:
// the editor moves its own steps after the room's, and a mark of a type that overlaps itself, as a
// comment anchor, goes back in canonical order (DOCE-SCHEMA-5.1), so the editor holds the document
// the room holds (DOCE-COLLAB-4.13).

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
import { addMarkInOrder, type DocumentFile } from '../model/index.js';

const START = readFixture({
  formatVersion: 1,
  sections: [
    {
      name: null,
      content: [
        {
          type: 'paragraph',
          attrs: { id: 'a0000001' },
          content: [{ type: 'text', text: 'alpha beta gamma' }],
        },
      ],
    },
  ],
} as DocumentFile);

// Anchors comment `id` on `text`.
function comment(editor: HeadlessEditor, text: string, id: string): void {
  const from = positionOf(editor.state.doc, text);
  const mark = schema.marks['comment_highlight']?.create({ commentId: id, commentState: 'open' });
  if (!mark) throw new Error('No comment mark.');
  editor.dispatch(addMarkInOrder(editor.state.tr, { from, to: from + text.length }, mark));
}

// The comment ids on the first run of `text`, in the order the run holds them.
function commentsOn(doc: Node, text: string): string[] {
  const node = doc.nodeAt(positionOf(doc, text));
  return (node?.marks ?? []).map((mark) => String(mark.attrs['commentId']));
}

describe('a writer’s own mark moved after another writer’s', () => {
  it.each(['tree', 'flow'] as const)(
    'DOCE-COLLAB-4.13 DOCE-SCHEMA-5.1 keeps comment anchors in canonical order (%s layout)',
    (layout) => {
      const seed = headlessEditor(START, { layout });
      const relay = createRelayRoom(seed.doc);
      seed.destroy();
      const start = sharedDocument(relay.room, layout) as Node;
      const [ada, grace] = [1, 2].map((id) =>
        headlessEditor(start, { doc: relay.join(id), manual: true, layout }),
      ) as [HeadlessEditor, HeadlessEditor];
      comment(ada, 'beta', 'c2');
      ada.runScheduled();
      relay.send(ada.doc);
      // Grace anchors her comment while her view renders late, so her editor has not sent it when
      // Ada's reaches her, and sends it after.
      grace.lagging = true;
      comment(grace, 'beta', 'c0');
      relay.receive(grace.doc);
      grace.runScheduled();
      grace.lagging = false;
      grace.catchUp();
      grace.runScheduled();
      relay.send(grace.doc);
      relay.receive(ada.doc);
      ada.runScheduled();
      const room = sharedDocument(relay.room, layout) as Node;
      expect(commentsOn(room, 'beta')).toEqual(['c0', 'c2']);
      for (const editor of [ada, grace]) expect(editor.state.doc.toJSON()).toEqual(room.toJSON());
    },
  );
});
