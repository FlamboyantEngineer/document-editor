import { applyUpdate, Doc, encodeStateAsUpdate } from '@y/y';
import type { Node } from 'prosemirror-model';
import { type Command, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { longDocument } from '../../labs/src/stress/stress-documents.js';
import { type HeadlessEditor, headlessEditor } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { calibrate, runnerFactor } from '../../test/runner-speed.js';
import { withElementIds } from '../engine/element-ids.js';
import { insertDocumentSection, moveTableLine } from '../engine/index.js';
import { BASE_TEMPLATE, readDocumentFile } from '../model/index.js';
import { CONTENT_TYPE, readContent } from './delta.js';
import { planOf } from './placement-plan.js';
import { fromRelativeJSON, toRelativeJSON } from './relative-positions.js';
import { getRoomSync } from './sync.js';

// The cost of a room that holds move records (DOCE-COLLAB-4.9), run alone with the other budgets
// (`npm run test:guard-budgets`): converting a caret to a shared position and back, as presence
// does for every selection change, and another writer's editor taking a typed letter.

const LETTERS = 30;

const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1] ?? 0;

function tables(doc: Node): number[] {
  const found: number[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.tableRole === 'table' && node.childCount >= 3) found.push(pos);
    return node.type.spec.tableRole !== 'table';
  });
  return found;
}

// The middle of a paragraph in the middle of the document.
function paragraphAt(doc: Node, fraction: number): number {
  const found: number[] = [];
  doc.descendants((node, pos, parent) => {
    if (node.isTextblock && node.content.size > 6 && parent?.type.name === 'page_content')
      found.push(pos + 3);
    return !node.isTextblock;
  });
  return found[Math.floor(found.length * fraction)] ?? 0;
}

const run = (editor: HeadlessEditor, command: Command) => {
  expect(command(editor.state, (tr) => editor.dispatch(tr))).toBe(true);
};

// A room on the scale document with `moves` row moves and a section break.
function movedRoom(chapters: number, moves: number) {
  const doc = withElementIds(readDocumentFile(longDocument(chapters), documentSchema).doc);
  const room = new Doc();
  const writer = headlessEditor(doc, { doc: room });
  const other = new Doc();
  applyUpdate(other, encodeStateAsUpdate(room));
  const reader = headlessEditor(doc, { doc: other, manual: true });
  const deliver = (updates: Uint8Array[]) => {
    for (const update of updates.splice(0)) applyUpdate(other, update, 'remote');
    reader.runScheduled();
  };
  const updates: Uint8Array[] = [];
  room.on('update', (update: Uint8Array) => updates.push(update));
  for (const [index, table] of tables(writer.state.doc).slice(0, moves).entries()) {
    const at = tables(writer.state.doc)[index] ?? table;
    run(writer, moveTableLine({ table: at, axis: 'row', index: 0 }, 2));
  }
  const at = paragraphAt(writer.state.doc, 0.25);
  writer.dispatch(writer.state.tr.setSelection(TextSelection.create(writer.state.doc, at)));
  run(writer, insertDocumentSection(BASE_TEMPLATE, null));
  deliver(updates);
  expect(planOf(room.get(CONTENT_TYPE))).not.toBeNull();
  expect(reader.state.doc.eq(writer.state.doc)).toBe(true);
  return {
    writer,
    reader,
    updates,
    deliver,
    destroy: () => [room, other].forEach((d) => d.destroy()),
  };
}

// Median times of a caret's conversions there and back, and of the other writer taking a letter.
function costs(chapters: number, moves: number) {
  const { writer, reader, updates, deliver, destroy } = movedRoom(chapters, moves);
  const sync = getRoomSync(reader.state);
  if (!sync) throw new Error('The reader has no room.');
  const at = paragraphAt(writer.state.doc, 0.6);
  writer.dispatch(writer.state.tr.setSelection(TextSelection.create(writer.state.doc, at)));
  const there: number[] = [];
  const back: number[] = [];
  const taken: number[] = [];
  for (let letter = 0; letter < LETTERS + 5; letter += 1) {
    writer.dispatch(writer.state.tr.insertText('x'));
    let started = performance.now();
    deliver(updates);
    if (letter >= 5) taken.push(performance.now() - started);
    started = performance.now();
    const shared = toRelativeJSON(sync, reader.state.doc, at + 1);
    if (letter >= 5) there.push(performance.now() - started);
    started = performance.now();
    const pos = fromRelativeJSON(sync, reader.state.doc, shared);
    if (letter >= 5) back.push(performance.now() - started);
    expect(pos).toBe(at + 1);
  }
  expect(reader.state.doc.eq(writer.state.doc)).toBe(true);
  expect(readContent(documentSchema, sync.type)?.eq(reader.state.doc)).toBe(true);
  destroy();
  return { there: median(there), back: median(back), take: median(taken) };
}

describe('typing in a room that holds moves', () => {
  it(
    'DOCE-COLLAB-4.9 converts a caret and takes a typed letter on 300 pages with 32 moves about as fast as without moves',
    { timeout: 120_000 },
    () => {
      const readings = [calibrate()];
      const moved = costs(60, 32);
      readings.push(calibrate());
      const factor = runnerFactor(readings);
      // A caret's conversion each way reads the blocks around it, not the room: about a
      // millisecond (most of it Yjs finding the index, as without moves) where it was tens.
      expect(moved.there).toBeLessThan(2 * factor);
      expect(moved.back).toBeLessThan(2 * factor);
      // Taking a letter replays it on the kept readings: within the 4 ms of a room without moves
      // (DOCE-COLLAB-4.16) and twice that for the kept readings.
      expect(moved.take).toBeLessThan(8 * factor);
    },
  );
});
