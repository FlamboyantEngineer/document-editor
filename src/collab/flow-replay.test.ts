// A change of a flow from another writer, replayed as steps (DOCE-COLLAB-6.10): the reader's
// document becomes the writer's, and a caret in text that moved follows it.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector, type YEvent } from '@y/y';
import { joinBackward, setBlockType, splitBlock } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list';
import { EditorState } from 'prosemirror-state';
import { AddMarkStep, ReplaceStep, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import { readFixture } from '../../test/collab-fixtures.js';
import { documentSchema as schema } from '../../test/document-markup.js';
import { afterCommand, FLOW_START as START, positionOf } from '../../test/flow-edits.js';
import { expectPresent } from '../../test/narrowing.js';
import type { DocumentFile } from '../model/index.js';
import { type AnyDelta, writeContent } from './delta.js';
import { diffNodes } from './diff.js';
import { replayChange } from './replay.js';

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const documents = readdirSync(fixtures)
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) =>
    readFixture(JSON.parse(readFileSync(join(fixtures, file), 'utf8')) as DocumentFile),
  );

// Sends `b` from a writer whose room holds `a`, and replays what a reader sees on `a`.
function replayed(a: Node, b: Node): Transform {
  const writer = new Doc();
  writeContent(writer.get('content'), a);
  const reader = new Doc();
  applyUpdate(reader, encodeStateAsUpdate(writer));
  const tr = new Transform(a);
  const shared = reader.get('content');
  shared.observeDeep(((event: YEvent<never>) => {
    const change = event.deltaDeep as unknown as AnyDelta;
    replayChange({ tr, schema, at: -1, shared }, change);
  }) as never);
  const before = encodeStateVector(writer);
  writer.transact(() => writer.get('content').applyDelta(diffNodes(a, b)));
  applyUpdate(reader, encodeStateAsUpdate(writer, before));
  return tr;
}

const quoted = (inside: boolean) => {
  const quote = {
    type: 'paragraph',
    attrs: { id: 'a0000002' },
    content: [{ type: 'text', text: 'quote' }],
  };
  const pageBreak = { type: 'pageBreak', attrs: { id: 'd0000001' } };
  const after = {
    type: 'paragraph',
    attrs: { id: 'a0000003' },
    content: [{ type: 'text', text: 'after' }],
  };
  const blockquote = {
    type: 'blockquote',
    attrs: { id: 'b0000001' },
    content: inside ? [quote, pageBreak] : [quote],
  };
  const content = inside ? [blockquote, after] : [blockquote, pageBreak, after];
  return readFixture({ formatVersion: 1, sections: [{ name: null, content }] });
};

describe('changes replayed on the flowing layout', () => {
  it.each([
    ['a split', splitBlock, 'two', 'three'],
    ['a split at a block’s start', splitBlock, 'four', 'five'],
    ['a join', joinBackward, 'four', 'five'],
    [
      'a change of type',
      setBlockType(expectPresent(schema.nodes['heading']), { level: 2 }),
      'four',
      'five',
    ],
    ['a list wrapped', wrapInList(expectPresent(schema.nodes['bullet_list'])), 'four', 'five'],
    ['a list item lifted', liftListItem(expectPresent(schema.nodes['list_item'])), 'eight', 'ight'],
    ['a list item sunk', sinkListItem(expectPresent(schema.nodes['list_item'])), 'eight', 'ight'],
  ] as const)(
    'DOCE-COLLAB-6.10 replays %s, carets following the text',
    (_name, command, at, kept) => {
      const b = afterCommand(command, at);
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
      expectPresent(schema.marks['strong']).create(),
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

  // Yjs reports a mark given to an inline node together with a new attribute as the attribute
  // alone; the replay reads that block from the flow (DOCE-COLLAB-4.1).
  it('DOCE-COLLAB-6.10 DOCE-COLLAB-4.1 replays a mark and an attribute given to an inline node at once', () => {
    const mark = expectPresent(schema.marks['insertion']).create({ dataId: 's0000001' });
    const footnote = schema.nodes['footnote_reference'];
    if (!footnote) throw new Error('No footnote markers.');
    const from = positionOf(START, 'two');
    const cited = EditorState.create({ doc: START }).tr.replaceWith(from, from + 3, [
      schema.text('Cites', [mark]),
      footnote.create({ footnoteId: 'n1' }),
      schema.text(' on'),
    ]).doc;
    const at = positionOf(cited, 'Cites') + 5;
    const b = EditorState.create({ doc: cited })
      .tr.addMark(at, at + 1, mark)
      .setNodeAttribute(at, 'dataId', 'm0000001').doc;
    expect(replayed(cited, b).doc.toJSON()).toEqual(b.toJSON());
  });

  // A join that brings a page break into the quote before it names other wrappers on the break's
  // own attributes; the replay reads it from the flow, so the break moves into the quote.
  it('DOCE-COLLAB-6.10 replays an embedded block given other wrappers, moving it', () => {
    const [a, b] = [quoted(false), quoted(true)];
    expect(replayed(a, b).doc.toJSON()).toEqual(b.toJSON());
  });

  it('DOCE-COLLAB-6.10 replays any document over any other', () => {
    for (let index = 1; index < documents.length; index += 1) {
      const [a, b] = [expectPresent(documents[index - 1]), expectPresent(documents[index])];
      expect(replayed(a, b).doc.toJSON()).toEqual(b.toJSON());
    }
  }, 30_000);
});
