import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { type GuardedWriter, guardedWriters, textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { DEFAULT_BANNER_LABELS } from '../components/document-editor/banner-labels.js';
import { wrapInListAndJoin } from '../engine/editing-commands.js';
import {
  insertDocumentSection,
  insertFootnote,
  insertLayoutSectionBelow,
  insertTableLines,
  moveLayoutSection,
  moveTableLine,
  setLayoutPreset,
} from '../engine/index.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';

const editor = { edit: true, decide: true, suggest: true, comment: true };
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const columns = (...texts: string[]): StoredNode => ({
  type: 'columns',
  attrs: { preset: 'halves' },
  content: texts.map((text) => ({ type: 'column', content: [paragraph(text)] })),
});
const grid = (tag: string, rows: number, columns: number): StoredNode => ({
  type: 'table',
  content: Array.from({ length: rows }, (_, row) => ({
    type: 'tableRow',
    content: Array.from({ length: columns }, (_, column) => ({
      type: 'tableCell',
      content: [paragraph(`${tag}${String(row)}${String(column)}`)],
    })),
  })),
});
const seed = (): StoredNode[] => [
  paragraph('alpha one'),
  paragraph('bravo two'),
  grid('first', 4, 3),
  paragraph('charlie three'),
  {
    type: 'bulletList',
    content: ['item one', 'item two'].map((text) => ({
      type: 'listItem',
      content: [paragraph(text)],
    })),
  },
  grid('cell', 3, 2),
  paragraph('delta four'),
  paragraph('echo five'),
];

function place(writer: GuardedWriter, text: string, offset = 0) {
  const pos = textAt(writer.state.doc, text);
  if (pos < 0) throw new Error('Could not find ' + text);
  writer.select(pos + offset);
}
function tableAt(doc: Node, nth: number) {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.tableRole === 'table') found.push(pos);
    return true;
  });
  return expectPresent(found[nth]);
}
// Every textblock's text, so that a block the room holds twice shows as a repeated entry.
function repeatedTexts(doc: Node) {
  const seen = new Map<string, number>();
  doc.descendants((node) => {
    if (node.isTextblock && node.textContent)
      seen.set(node.textContent, (seen.get(node.textContent) ?? 0) + 1);
    return !node.isTextblock;
  });
  return [...seen].flatMap(([text, count]) => (count > 1 ? [text] : []));
}
function sectionCount(doc: Node) {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === 'page_content') count += 1;
    return true;
  });
  return count;
}
// Three columns, a section break and a row move: the room holds placement records.
function roomWithMoves() {
  const room = guardedWriters(seed(), { a: editor, b: editor }, { reference: true });
  room.sync();
  const { a, b } = room.writers;
  place(a, 'bravo');
  a.run(setLayoutPreset('thirds'));
  place(a, 'charlie');
  a.run(insertDocumentSection(BASE_TEMPLATE, null));
  a.run(moveTableLine({ table: tableAt(a.state.doc, 1), axis: 'row', index: 2 }, 1));
  room.sync();
  expect(room.refused).toEqual([]);
  expect(a.state.doc.eq(b.state.doc)).toBe(true);
  return { room, a, b };
}
function expectAgreed(room: ReturnType<typeof roomWithMoves>['room']) {
  room.sync();
  const shared = expectPresent(room.room());
  expect(room.refused).toEqual([]);
  expect(room.conflicted).toEqual([]);
  expect(room.writers.a.state.doc.eq(shared)).toBe(true);
  expect(room.writers.b.state.doc.eq(shared)).toBe(true);
  expect(expectPresent(room.lateJoin()).eq(shared)).toBe(true);
  expect(repeatedTexts(shared)).toEqual([]);
  return shared;
}

// Two layout sections whose order another writer swapped: no place between them in the room.
function swappedLayouts() {
  const room = guardedWriters(
    [
      paragraph('alpha one'),
      columns('left', 'right'),
      columns('low', 'high'),
      paragraph('omega end'),
    ],
    { a: editor, b: editor },
    { reference: true },
  );
  room.sync();
  const { a } = room.writers;
  place(a, 'low');
  a.run(moveLayoutSection(-1));
  room.sync();
  return room;
}

// A section break in a room of three paragraphs: "one" in the first section, the rest in the next.
function brokenAfterOne(writer: 'a' | 'b') {
  const room = guardedWriters(
    ['one two three', 'red green blue', 'large small'].map(paragraph),
    { a: editor, b: editor },
    { reference: true },
  );
  room.sync();
  const mover = room.writers[writer];
  place(mover, 'one');
  mover.run(insertDocumentSection(BASE_TEMPLATE, null));
  room.sync();
  return room;
}
const footnotesIn = (doc: Node) => {
  const counts: number[] = [];
  doc.descendants((node) => {
    if (node.type.name === 'page_footnotes') counts.push(node.childCount);
    return !node.isTextblock;
  });
  return counts;
};
const bodies = (doc: Node) => {
  const found: string[][] = [];
  doc.descendants((node) => {
    if (node.type.name !== 'page_content') return true;
    found.push(node.children.map((block) => `${block.type.name}:${block.textContent}`));
    return false;
  });
  return found;
};

describe('Writing into a room that holds placement records', () => {
  it('DOCE-COLLAB-4.9 DOCE-EDITOR-7.8 refuses a change the room cannot place with a notice naming no other writer', () => {
    const room = swappedLayouts();
    const { b } = room.writers;
    const before = b.state.doc;
    place(b, 'low');
    b.run(insertLayoutSectionBelow);
    expect(b.state.doc.eq(before)).toBe(false);
    const shared = expectAgreed(room);
    expect(shared.eq(before)).toBe(true);
    expect(b.refusal()).toBe('unplaced');
    const notice = DEFAULT_BANNER_LABELS.suggestionRefusedDetail('unplaced');
    expect(notice).toMatch(/could not be written around the sections, table rows or layouts/);
    expect(notice).not.toMatch(/another writer/i);
  });

  it('DOCE-COLLAB-4.9 keeps a later change whole when an earlier one was refused before the replay', () => {
    const room = swappedLayouts();
    const { b } = room.writers;
    const before = sectionCount(b.state.doc);
    place(b, 'low');
    b.run(insertLayoutSectionBelow);
    // The writer's next change comes before the scheduled replay takes the first one back.
    place(b, 'alpha');
    b.run(insertDocumentSection(BASE_TEMPLATE, null));
    const shared = expectAgreed(room);
    expect(b.refusal()).toBe('unplaced');
    expect(sectionCount(shared)).toBe(before + 1);
  });

  it('DOCE-COLLAB-4.9 keeps a row added beside a moved row and a section break made before the replay', () => {
    const { room, b } = roomWithMoves();
    const before = sectionCount(b.state.doc);
    place(b, 'cell10', 1);
    b.run(insertTableLines('row', 'after'));
    place(b, 'echo');
    b.run(insertDocumentSection(BASE_TEMPLATE, null));
    const shared = expectAgreed(room);
    expect(sectionCount(shared)).toBe(before + 1);
  });

  it.each([
    ['a', 'one', [1, 0]],
    ['a', 'large', [0, 1]],
    ['b', 'one', [1, 0]],
    ['b', 'red', [0, 1]],
  ] as const)(
    'DOCE-COLLAB-4.9 keeps a footnote writer %s inserts in "%s" after a section break',
    (who, word, counts) => {
      const room = brokenAfterOne('a');
      const writer = room.writers[who];
      place(writer, word, 2);
      writer.run(insertFootnote());
      const made = writer.state.doc;
      const shared = expectAgreed(room);
      expect(writer.refusal()).toBeNull();
      expect(shared.eq(made)).toBe(true);
      expect(footnotesIn(shared)).toEqual(counts);
    },
  );

  it.each(['a', 'b'] as const)(
    'DOCE-COLLAB-4.9 keeps a list writer %s makes of the block a section break starts at',
    (who) => {
      const room = brokenAfterOne('b');
      const writer = room.writers[who];
      place(writer, 'red', 1);
      writer.run(wrapInListAndJoin(expectPresent(documentSchema.nodes.bullet_list)));
      const made = writer.state.doc;
      const shared = expectAgreed(room);
      expect(writer.refusal()).toBeNull();
      expect(shared.eq(made)).toBe(true);
      expect(bodies(shared)).toEqual([
        ['paragraph:one two three'],
        ['bullet_list:red green blue', 'paragraph:large small'],
      ]);
    },
  );

  it('DOCE-COLLAB-4.9 keeps a paragraph added before the block a section break starts at', () => {
    const room = brokenAfterOne('a');
    const { b } = room.writers;
    place(b, 'red');
    b.key('Enter');
    const made = b.state.doc;
    const shared = expectAgreed(room);
    expect(b.refusal()).toBeNull();
    expect(shared.eq(made)).toBe(true);
    expect(bodies(shared)).toEqual([
      ['paragraph:one two three'],
      ['paragraph:', 'paragraph:red green blue', 'paragraph:large small'],
    ]);
  });

  it('DOCE-COLLAB-4.9 adds a row after a row another writer moved, after a section break', () => {
    const { room, b } = roomWithMoves();
    place(b, 'cell10', 1);
    b.run(insertTableLines('row', 'after'));
    const made = b.state.doc;
    const shared = expectAgreed(room);
    expect(b.refusal()).toBeNull();
    expect(shared.eq(made)).toBe(true);
    const table = expectPresent(shared.nodeAt(tableAt(shared, 1)));
    expect(table.children.map((row) => row.textContent)).toEqual([
      'cell00cell01',
      'cell20cell21',
      'cell10cell11',
      '',
    ]);
  });

  it.each([false, true])(
    'DOCE-COLLAB-4.9 keeps a deletion made while another writer’s row move waits, a move before %s',
    (before) => {
      const room = guardedWriters(
        [paragraph('alpha'), grid('cell', 3, 2)],
        { a: editor, b: editor },
        { reference: true },
      );
      room.sync();
      const { a, b } = room.writers;
      const moveFirstRow = () =>
        a.run(moveTableLine({ table: tableAt(a.state.doc, 0), axis: 'row', index: 0 }, 2));
      if (before) {
        moveFirstRow();
        room.sync();
      }
      place(b, 'cell10');
      b.type('xyz');
      moveFirstRow();
      // The move reaches the writer's room but waits, as a composition or a drag holds it.
      room.deliver();
      const at = textAt(b.state.doc, 'xyz');
      b.select(at, at + 3);
      b.type('Q');
      const shared = expectAgreed(room);
      const table = expectPresent(shared.nodeAt(tableAt(shared, 0)));
      expect(table.children.map((row) => row.textContent)).toEqual(
        before
          ? ['cell20cell21', 'cell00cell01', 'Qcell10cell11']
          : ['Qcell10cell11', 'cell20cell21', 'cell00cell01'],
      );
    },
  );
});
