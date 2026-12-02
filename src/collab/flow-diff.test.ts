// A change sent on the flowing layout (DOCE-COLLAB-6.10): a split, a join, a change of type and a
// change of nesting insert, delete or change markers, and never delete text.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Y from '@y/y';
import { joinBackward, setBlockType, splitBlock } from 'prosemirror-commands';
import type { MarkType, Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { afterCommand, FLOW_START as START, positionOf } from '../../test/flow-edits.js';
import type { DocumentFile } from '../model/index.js';
import { readContent, writeContent } from './delta.js';
import { diffNodes } from './diff.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) =>
    readFixture(JSON.parse(readFileSync(join(fixtures, file), 'utf8')) as DocumentFile),
  );

// Sends `b` to a room holding `a`, as the binding sends a change: the room then reads as `b`.
// Answers how many characters of text the change deleted.
function send(a: Node, b: Node): number {
  const doc = new Y.Doc();
  const type = doc.get('content');
  writeContent(type, a, 'flow');
  let deleted = 0;
  doc.on('afterTransaction', (transaction: Y.Transaction) => {
    Y.iterateStructsByIdSet(transaction, transaction.deleteSet, (struct) => {
      if (struct instanceof Y.Item && struct.content instanceof Y.ContentString)
        deleted += struct.length;
    });
  });
  doc.transact(() => type.applyDelta(diffNodes(a, b, { layout: 'flow' }) as never));
  expect(readContent(schema, type, 'flow')?.toJSON()).toEqual(b.toJSON());
  return deleted;
}

describe('changes sent on the flowing layout', () => {
  it.each([
    ['a split', splitBlock, 'two'],
    ['a split at a block’s start', splitBlock, 'four'],
    ['a join', joinBackward, 'four'],
    ['a change of type', setBlockType(schema.nodes['heading'] as never, { level: 2 }), 'four'],
    ['a list wrapped', wrapInList(schema.nodes['bullet_list'] as never), 'four'],
    ['a list item lifted', liftListItem(schema.nodes['list_item'] as never), 'eight'],
    ['a list item sunk', sinkListItem(schema.nodes['list_item'] as never), 'eight'],
  ] as const)('DOCE-COLLAB-6.10 sends %s without deleting text', (_name, command, text) => {
    expect(send(START, afterCommand(command as Command, text))).toBe(0);
  });

  it('DOCE-COLLAB-6.10 sends typing and formatting inside a block as they are', () => {
    const from = positionOf(START, 'two');
    const tr = EditorState.create({ doc: START }).tr.insertText('TWO', from, from + 3);
    tr.addMark(
      positionOf(tr.doc, 'four'),
      positionOf(tr.doc, 'four') + 4,
      (schema.marks['strong'] as MarkType).create(),
    );
    expect(send(START, tr.doc)).toBe(3);
  });

  it('DOCE-COLLAB-6.10 sends any document over any other', () => {
    for (let index = 1; index < documents.length; index += 1)
      send(documents[index - 1] as Node, documents[index] as Node);
  });
});
