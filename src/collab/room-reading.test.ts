import type { Type } from '@y/y';
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { type GuardedWriter, guardedWriters, textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { validId } from '../engine/element-id-counts.js';
import { insertDocumentSection, moveTableLine } from '../engine/index.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';
import { readContent, readPhysical } from './delta.js';
import { findElement, keepElementIndexesThrough } from './element-index.js';
import { planOf } from './placement-plan.js';
import { elementPositions, project } from './placement-read.js';
import { readRoomReading, storedOrderAfter } from './room-reading.js';
import { getRoomSync } from './sync.js';

const editor = { edit: true, decide: true, suggest: true, comment: true };
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const grid = (): StoredNode => ({
  type: 'table',
  content: ['one two', 'red blue', 'low high'].map((words) => ({
    type: 'tableRow',
    content: words.split(' ').map((word) => ({ type: 'tableCell', content: [paragraph(word)] })),
  })),
});

function tableAt(doc: Node) {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.type.spec.tableRole === 'table') found = pos;
    return found < 0;
  });
  return found;
}

const rootOf = (writer: GuardedWriter): Type => expectPresent(getRoomSync(writer.state)).type;

// The kept reading against the room read afresh, stored order and visible reading both.
function expectKeptAsRead(root: Type) {
  const kept = expectPresent(readRoomReading(documentSchema, root));
  expect(kept.physical.eq(expectPresent(readPhysical(documentSchema, root)))).toBe(true);
  expect(kept.visible.eq(expectPresent(readContent(documentSchema, root)))).toBe(true);
  return kept;
}

function movedRoom() {
  const room = guardedWriters(
    [paragraph('first words'), paragraph('second words'), grid(), paragraph('last words')],
    { a: editor, b: editor },
  );
  const { a } = room.writers;
  a.run(moveTableLine({ table: tableAt(a.state.doc), axis: 'row', index: 2 }, 0));
  a.select(textAt(a.state.doc, 'first'));
  a.run(insertDocumentSection(BASE_TEMPLATE, null));
  room.sync();
  return room;
}

describe('The room’s kept readings under moves', () => {
  it('DOCE-COLLAB-4.9 keeps the stored order and the visible reading equal to a fresh read through typing, splits, moves and undo', () => {
    const room = movedRoom();
    const { a, b } = room.writers;
    const steps: ((writer: GuardedWriter) => void)[] = [
      (writer) => {
        writer.select(textAt(writer.state.doc, 'low') + 1);
        writer.type('x');
      },
      (writer) => {
        writer.select(textAt(writer.state.doc, 'second') + 3);
        writer.key('Enter');
      },
      (writer) => {
        writer.select(textAt(writer.state.doc, 'last') + 2);
        writer.dispatch(
          writer.state.tr.delete(writer.state.selection.from, writer.state.selection.from + 2),
        );
      },
      (writer) =>
        writer.run(moveTableLine({ table: tableAt(writer.state.doc), axis: 'row', index: 0 }, 2)),
      (writer) => writer.undo(),
      (writer) => {
        writer.select(textAt(writer.state.doc, 'words'));
        writer.type('new ');
      },
    ];
    for (const [index, step] of steps.entries()) {
      step(index % 2 === 0 ? a : b);
      room.sync();
      expect(room.refused).toEqual([]);
      expect(room.disagreements).toEqual([]);
      for (const writer of [a, b]) expect(expectKeptAsRead(rootOf(writer)).plan).not.toBeNull();
      expect(a.state.doc.eq(b.state.doc)).toBe(true);
    }
  });

  it('DOCE-COLLAB-4.9 carries typing to the visible reading, which keeps every block the typing left alone', () => {
    const room = movedRoom();
    const { a, b } = room.writers;
    const root = rootOf(b);
    const before = expectKeptAsRead(root);
    a.select(textAt(a.state.doc, 'last') + 1);
    a.type('x');
    room.sync();
    const after = expectKeptAsRead(root);
    expect(after.visible).not.toBe(before.visible);
    const table = tableAt(after.visible);
    expect(after.visible.nodeAt(table)).toBe(before.visible.nodeAt(tableAt(before.visible)));
    expect(b.state.doc.eq(after.visible)).toBe(true);
  });

  it('DOCE-COLLAB-4.9 lays the moves over again when a later move of the same rows rewrites its record', () => {
    const room = movedRoom();
    const { a, b } = room.writers;
    const move = () =>
      a.run(moveTableLine({ table: tableAt(a.state.doc), axis: 'row', index: 2 }, 0));
    move();
    move();
    a.select(textAt(a.state.doc, 'second') + 2);
    a.key('Enter');
    room.sync();
    expect(room.disagreements).toEqual([]);
    expectKeptAsRead(rootOf(b));
    expect(b.state.doc.eq(expectPresent(room.room()))).toBe(true);
  });

  it('DOCE-COLLAB-4.9 reads the room afresh inside a change that has not reached the kept reading yet', () => {
    const room = movedRoom();
    const { b } = room.writers;
    const root = rootOf(b);
    const sync = expectPresent(getRoomSync(b.state));
    const kept = expectKeptAsRead(root);
    sync.doc.transact(() => {
      root.setAttr('values.sample', 'value');
      const inside = expectPresent(readRoomReading(documentSchema, root));
      expect(inside.physical).not.toBe(kept.physical);
      expect(inside.physical.attrs.values).toEqual({ sample: 'value' });
    });
    expect(expectKeptAsRead(root).physical.attrs.values).toEqual({ sample: 'value' });
  });
});

describe("A writer's typing in a room that holds moves", () => {
  it('DOCE-COLLAB-4.9 gives the stored order with the typed textblock, which the moves lay over as the editor shows it, and nothing for a split', () => {
    const room = movedRoom();
    const { a, b } = room.writers;
    for (const writer of [a, b]) {
      const root = rootOf(writer);
      const plan = expectPresent(planOf(root));
      const before = writer.state.doc;
      const typed = writer.state.tr.insertText('typed', textAt(before, 'second') + 3).doc;
      const stored = expectPresent(storedOrderAfter(documentSchema, root, { a: before, b: typed }));
      expect(project(stored, plan).doc.eq(typed)).toBe(true);
      // The stored order keeps the room's order: only the typed textblock differs from it.
      const physical = expectPresent(readPhysical(documentSchema, root));
      expect(stored.childCount).toBe(physical.childCount);
      expect(stored.eq(physical)).toBe(false);
      // A split adds a block, which the moves must place again.
      const split = writer.state.tr.split(textAt(before, 'second') + 3).doc;
      expect(storedOrderAfter(documentSchema, root, { a: before, b: split })).toBeNull();
      // A document that does not show the room gives nothing.
      expect(storedOrderAfter(documentSchema, root, { a: typed, b: typed })).toBeNull();
    }
  });
});

// Every element a walk of the whole reading finds, found by its id where the walk found it.
function expectFoundAsWalked(doc: Node) {
  const walked = elementPositions(doc);
  for (const [id, { pos }] of walked) expect(findElement(doc, id)?.pos).toBe(pos);
  return walked;
}

describe('Finding an element by its id', () => {
  it('DOCE-COLLAB-4.9 finds every element of a long kept reading and of every editor document as a walk does while writers type, split and join', () => {
    const room = guardedWriters(
      Array.from({ length: 200 }, (_, index) =>
        index % 30 === 5 ? grid() : paragraph(`block ${String(index)} with some more words in it`),
      ),
      { a: editor, b: editor },
    );
    const { a, b } = room.writers;
    a.run(moveTableLine({ table: tableAt(a.state.doc), axis: 'row', index: 2 }, 0));
    a.select(textAt(a.state.doc, 'block 40 '));
    a.run(insertDocumentSection(BASE_TEMPLATE, null));
    room.sync();
    for (const [index, words] of [
      'block 3 ',
      'block 90 ',
      'block 3 ',
      'low',
      'block 7 ',
    ].entries()) {
      const writer = index % 2 === 0 ? a : b;
      writer.select(textAt(writer.state.doc, words) + 2);
      writer.type('typed');
      // A split and a join make and drop an element, which no kept index may miss.
      if (index === 3) writer.key('Enter');
      if (index === 4) writer.key('Backspace');
      room.sync();
      // Each editor's document keeps its indexes through the typing and answers as a walk does.
      expectFoundAsWalked(a.state.doc);
      expectFoundAsWalked(b.state.doc);
      const kept = expectKeptAsRead(rootOf(b));
      expect(kept.visible.nodeSize).toBeGreaterThan(4096);
      expect(expectFoundAsWalked(kept.visible).size).toBeGreaterThan(100);
      expectFoundAsWalked(kept.physical);
    }
  });

  it('DOCE-COLLAB-4.9 finds what a walk of the whole reading finds, and nothing for an id two elements hold', () => {
    const room = movedRoom();
    const { a } = room.writers;
    a.select(textAt(a.state.doc, 'last') + 4);
    for (let i = 0; i < 150; i += 1) a.type(' more words to make the reading long');
    a.select(textAt(a.state.doc, 'last'));
    for (let i = 0; i < 40; i += 1) a.key('Enter');
    room.sync();
    const doc = expectPresent(readContent(documentSchema, rootOf(a)));
    expect(doc.nodeSize).toBeGreaterThan(4096);
    const walked = expectFoundAsWalked(doc);
    expect(walked.size).toBeGreaterThan(40);
    // The first section twice: every id in it is held twice, and names nothing.
    const twice = doc.copy(doc.content.addToEnd(doc.child(0)));
    const inFirst = [...walked].filter(([, { pos }]) => pos < doc.child(0).nodeSize);
    expect(inFirst.length).toBeGreaterThan(0);
    for (const [id] of inFirst) {
      expect(elementPositions(twice).has(id)).toBe(false);
      expect(findElement(twice, id)).toBeUndefined();
    }
    expect(findElement(doc, 'ffffffff')).toBeUndefined();
  });

  it('DOCE-COLLAB-4.9 keeps an editor document index through typing, and makes it anew where a change replaces an element', () => {
    const room = guardedWriters(
      Array.from({ length: 200 }, (_, index) =>
        paragraph(`block ${String(index)} with some more words in it`),
      ),
      { a: editor },
    );
    const { a } = room.writers;
    const doc = a.state.doc;
    expect(doc.nodeSize).toBeGreaterThan(4096);
    expectFoundAsWalked(doc);
    const at = textAt(doc, 'block 60 ');
    const typed = a.state.tr.insertText('typed', at);
    keepElementIndexesThrough(typed);
    expect(findElement(typed.doc, expectPresent(validId(doc.resolve(at).parent)))?.pos).toBe(
      doc.resolve(at).before(),
    );
    expectFoundAsWalked(typed.doc);
    // A block replaced by one with another id: the new id is found and the old one no longer.
    const block = doc.resolve(at);
    const old = expectPresent(validId(block.parent));
    const swapped = a.state.tr.replaceWith(
      block.before(),
      block.after(),
      block.parent.type.create({ ...block.parent.attrs, dataId: 'abcdef12' }, block.parent.content),
    );
    keepElementIndexesThrough(swapped);
    expect(findElement(swapped.doc, 'abcdef12')?.pos).toBe(block.before());
    expect(findElement(swapped.doc, old)).toBeUndefined();
    expectFoundAsWalked(swapped.doc);
  });
});
