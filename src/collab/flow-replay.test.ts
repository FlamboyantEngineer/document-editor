// A change of a flow from another writer, replayed as steps (DOCE-COLLAB-6.10): the reader's
// document becomes the writer's, and a caret in text that moved follows it.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Y from '@y/y';
import { joinBackward, setBlockType, splitBlock } from 'prosemirror-commands';
import type { MarkType, Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState } from 'prosemirror-state';
import { AddMarkStep, ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { afterCommand, FLOW_START as START, positionOf } from '../../test/flow-edits.js';
import type { DocumentFile } from '../model/index.js';
import { type AnyDelta, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { replayChange } from './replay.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) =>
    readFixture(JSON.parse(readFileSync(join(fixtures, file), 'utf8')) as DocumentFile),
  );

// Sends `b` from a writer whose room holds `a`, and replays what a reader sees on `a`.
function replayed(a: Node, b: Node): Transform {
  const writer = new Y.Doc();
  writeContent(writer.get('content'), a, 'flow');
  const reader = new Y.Doc();
  Y.applyUpdate(reader, Y.encodeStateAsUpdate(writer));
  const tr = new Transform(a);
  const shared = reader.get('content');
  shared.observeDeep(((event: Y.YEvent<never>) => {
    const change = event.deltaDeep as unknown as AnyDelta;
    replayChange({ tr, schema, at: -1, shared, layout: 'flow' }, change);
  }) as never);
  const before = Y.encodeStateVector(writer);
  writer.transact(() =>
    writer.get('content').applyDelta(diffNodes(a, b, { layout: 'flow' }) as never),
  );
  Y.applyUpdate(reader, Y.encodeStateAsUpdate(writer, before));
  return tr;
}

describe('changes replayed on the flowing layout', () => {
  it.each([
    ['a split', splitBlock, 'two', 'three'],
    ['a split at a block’s start', splitBlock, 'four', 'five'],
    ['a join', joinBackward, 'four', 'five'],
    [
      'a change of type',
      setBlockType(schema.nodes['heading'] as never, { level: 2 }),
      'four',
      'five',
    ],
    ['a list wrapped', wrapInList(schema.nodes['bullet_list'] as never), 'four', 'five'],
    ['a list item lifted', liftListItem(schema.nodes['list_item'] as never), 'eight', 'ight'],
    ['a list item sunk', sinkListItem(schema.nodes['list_item'] as never), 'eight', 'ight'],
  ] as const)(
    'DOCE-COLLAB-6.10 replays %s, carets following the text',
    (_name, command, at, kept) => {
      const b = afterCommand(command as Command, at);
      const tr = replayed(START, b);
      expect(tr.doc.toJSON()).toEqual(b.toJSON());
      expect(tr.mapping.map(positionOf(START, kept))).toBe(positionOf(b, kept));
    },
  );

  it('DOCE-COLLAB-6.10 replays typing and formatting inside blocks as steps of their own', () => {
    const from = positionOf(START, 'two');
    const edit = EditorState.create({ doc: START }).tr.insertText('TWO', from, from + 3);
    edit.addMark(
      positionOf(edit.doc, 'four'),
      positionOf(edit.doc, 'four') + 4,
      (schema.marks['strong'] as MarkType).create(),
    );
    const tr = replayed(START, edit.doc);
    expect(tr.doc.toJSON()).toEqual(edit.doc.toJSON());
    // Typing as text steps and formatting as mark steps: no step replaces a block.
    const slices = tr.steps.flatMap((step) => (step instanceof ReplaceStep ? [step.slice] : []));
    expect(slices.every((slice) => slice.content.firstChild?.isInline ?? true)).toBe(true);
    expect(tr.steps.some((step) => step instanceof AddMarkStep)).toBe(true);
    expect(tr.mapping.map(positionOf(START, 'three'))).toBe(positionOf(edit.doc, 'three'));
    expect(tr.mapping.map(positionOf(START, 'six'))).toBe(positionOf(edit.doc, 'six'));
  });

  it('DOCE-COLLAB-6.10 replays any document over any other', () => {
    for (let index = 1; index < documents.length; index += 1) {
      const [a, b] = [documents[index - 1] as Node, documents[index] as Node];
      expect(replayed(a, b).doc.toJSON()).toEqual(b.toJSON());
    }
  }, 30_000);
});
