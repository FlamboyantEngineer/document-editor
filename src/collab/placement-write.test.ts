import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { type GuardedWriter, guardedWriters, textAt } from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import {
  insertDocumentSection,
  insertTableLines,
  moveTableLine,
  setLayoutPreset,
} from '../engine/index.js';
import { BASE_TEMPLATE, type StoredNode } from '../model/index.js';

const editor = { edit: true, decide: true, suggest: true, comment: true };
const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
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

describe('Writing into a room that holds placement records', () => {
  it('DOCE-COLLAB-4.9 takes a refused change back with its own steps, so a change made before that holds each block once', () => {
    const { room, b } = roomWithMoves();
    place(b, 'cell10', 1);
    b.run(insertTableLines('row', 'after'));
    place(b, 'echo');
    b.run(insertDocumentSection(BASE_TEMPLATE, null));
    // Taken back with its own steps: the room holds each block once, as both writers do.
    expectAgreed(room);
  });
});
