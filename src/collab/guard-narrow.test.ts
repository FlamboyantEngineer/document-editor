// The guard reads only the blocks a change touched (DOCE-COLLAB-7.2). A reference guard that reads
// the whole document checks every change of a seeded run of honest and forged edits beside it: the
// two answer alike, and the kept reading, replayed with the placements the guard keeps, matches a
// fresh read of the room after every change.

import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { addRowAfter, deleteColumn, deleteRow } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { type GuardedWriter, guardedWritersOn } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { seededRandom } from '../../test/seeded-random.js';
import { readRegressionDocument } from '../../test/stored-fixtures.js';
import { wrapInListAndJoin } from '../engine/editing-commands.js';
import { withElementIds } from '../engine/element-ids.js';
import { toggleHeaderLines } from '../engine/table-headers.js';
import { insertTable } from '../engine/tables.js';
import { readDocumentFile } from '../model/index.js';
import { isString } from '../utils/value-guards.js';
import { hasElementIdFault } from './guard-element-ids.js';
import { createGuardNarrowing } from './guard-narrow.js';

const EDITOR = { edit: true, suggest: true, decide: true, comment: true };
const SUGGESTER = { edit: false, suggest: true, decide: false, comment: true, suggesting: true };

function textblocks(doc: Node): { from: number; to: number }[] {
  const found: { from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    found.push({ from: pos + 1, to: pos + 1 + node.content.size });
    return false;
  });
  return found;
}

// One honest edit, as the editor makes it, at a seeded place.
function edit(writer: GuardedWriter, random: () => number) {
  const pick = <T>(items: readonly T[]): T =>
    expectPresent(items[Math.floor(random() * items.length)]);
  const blocks = textblocks(writer.state.doc);
  if (blocks.length === 0) return;
  const block = pick(blocks);
  const at = block.from + Math.floor(random() * (block.to - block.from + 1));
  writer.select(at, random() < 0.25 ? Math.min(block.to, at + 4) : at);
  const roll = random();
  if (roll < 0.4) writer.typeWithRules(pick(['x', 'word ', '1. ']));
  else if (roll < 0.65) writer.key(pick(['Enter', 'Backspace', 'Delete']));
  else if (roll < 0.7) writer.run(addRowAfter);
  else if (roll < 0.73) writer.run(deleteRow);
  else if (roll < 0.76) writer.run(deleteColumn);
  else if (roll < 0.79) writer.run(toggleHeaderLines('row'));
  else if (roll < 0.82) writer.run(insertTable({ rows: 2, columns: 2 }));
  else if (roll < 0.87) writer.run(wrapInListAndJoin(expectPresent(schema.nodes.bullet_list)));
  else if (roll < 0.94) writer.undo();
  else writer.redo();
}

// One change a suggester's own client could send but the editor never makes: plain text typed
// straight into the document, a deletion without a suggestion, or another element id.
function forge(writer: GuardedWriter, random: () => number) {
  const blocks = textblocks(writer.state.doc).filter(({ from, to }) => to - from > 2);
  const block = blocks[Math.floor(random() * blocks.length)];
  if (!block) return;
  const { tr } = writer.state;
  const roll = random();
  if (roll < 0.4) writer.raw(tr.insertText('forged', block.from + 1));
  else if (roll < 0.8) writer.raw(tr.delete(block.from, block.from + 2));
  else {
    const $at = writer.state.doc.resolve(block.from);
    writer.raw(tr.setNodeAttribute($at.before(), 'id', 'forged-id'));
  }
}

const documents = [
  'comments-and-suggestions',
  'table-merged-cells',
  'nested-lists',
  'footnote-heavy',
  'footnotes-in-structures',
];

// Two guards check every change of a real editor's run: a slow runner needs more than the default.
describe(
  'DOCE-COLLAB-7.2 the guard reads only the blocks a change touched',
  { timeout: 30_000 },
  () => {
    it.each(documents)('answers as the whole reading does over edits of %s', (name) => {
      for (let seed = 1; seed <= 4; seed += 1) {
        const random = seededRandom(seed * 7919 + name.length);
        const room = guardedWritersOn(
          readRegressionDocument(name),
          { ada: EDITOR, grace: SUGGESTER },
          { reference: true },
        );
        const { ada, grace } = room.writers;
        for (let step = 0; step < 30; step += 1) {
          edit(random() < 0.5 ? ada : grace, random);
          if (random() < 0.5) room.sync();
        }
        room.sync();
        expect(room.disagreements, `${name} seed ${String(seed)}`).toEqual([]);
      }
    });

    it.each(documents)('refuses as the whole reading does the forged changes in %s', (name) => {
      let refused = 0;
      for (let seed = 1; seed <= 6; seed += 1) {
        const random = seededRandom(seed * 104_729 + name.length);
        const room = guardedWritersOn(
          readRegressionDocument(name),
          { ada: EDITOR, grace: SUGGESTER },
          { reference: true },
        );
        const { ada, grace } = room.writers;
        edit(ada, random);
        room.sync();
        forge(grace, random);
        room.sync();
        expect(room.disagreements, `${name} seed ${String(seed)}`).toEqual([]);
        refused += room.refused.length;
      }
      expect(refused).toBeGreaterThan(0);
    });
  },
);

const plain = (index: number) => ({
  type: 'paragraph',
  content: [{ type: 'text', text: `Paragraph ${String(index)} of ordinary text.` }],
});

// A long section of plain paragraphs, with one suggestion whose thread reaches its first and last
// paragraph.
function longReading(): Node {
  const suggested = {
    type: 'paragraph',
    content: [
      { type: 'text', text: 'Suggested ' },
      { type: 'text', text: 'words', marks: [{ type: 'insertion', attrs: SHARED_THREAD }] },
    ],
  };
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [suggested, ...Array.from({ length: 40 }, (_, i) => plain(i)), suggested],
        },
      ],
    },
    schema,
  );
  let next = 0;
  return withElementIds(doc, { newId: () => (next += 1).toString(16).padStart(8, 'e') });
}

const SHARED_THREAD = { thread: 'thread-1', author: 'ada' };

// Where a paragraph's text holds `text`, as a document position.
function positionOf(doc: Node, text: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text))
      found = pos + node.text.indexOf(text);
    return found < 0;
  });
  return found;
}

const paragraphs = (doc: Node) => {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === 'paragraph') count += 1;
    return !node.isTextblock;
  });
  return count;
};

describe('DOCE-COLLAB-7.2 narrowing a change to the blocks it touched', () => {
  it('reads one typed letter on the paragraph and one on either side', () => {
    const before = longReading();
    const after = EditorState.create({ doc: before }).tr.insertText(
      'x',
      positionOf(before, 'Paragraph 20'),
    ).doc;
    const read = createGuardNarrowing().read(before, after);
    expect([paragraphs(read.before), paragraphs(read.after)]).toEqual([3, 3]);
    expect(read.idFault).toBe(false);
  });

  it('reads the whole document where the change reaches a thread held outside it', () => {
    const before = longReading();
    const after = EditorState.create({ doc: before }).tr.insertText(
      'x',
      positionOf(before, 'words') + 2,
    ).doc;
    const read = createGuardNarrowing().read(before, after);
    expect(read.before).toBe(before);
    expect(read.after).toBe(after);
  });

  it('finds an element id copied onto another block as the whole count does', () => {
    const before = longReading();
    const narrowing = createGuardNarrowing();
    let reading = before;
    const ids: string[] = [];
    reading.descendants((node) => {
      if (node.type.name === 'paragraph' && isString(node.attrs.dataId))
        ids.push(node.attrs.dataId);
      return !node.isTextblock;
    });
    // Typing first moves the kept counts on, so the copy is judged on counts the guard moved.
    for (const word of ['Paragraph 5', 'Paragraph 30']) {
      const next = EditorState.create({ doc: reading }).tr.insertText(
        'y',
        positionOf(reading, word),
      ).doc;
      expect(narrowing.read(reading, next).idFault).toBe(false);
      reading = next;
    }
    const $at = reading.resolve(positionOf(reading, 'Paragraph 12'));
    const copied = EditorState.create({ doc: reading }).tr.setNodeAttribute(
      $at.before(),
      'dataId',
      expectPresent(ids[30]),
    ).doc;
    expect(narrowing.read(reading, copied).idFault).toBe(true);
    expect(hasElementIdFault(reading, copied)).toBe(true);
  });
});
