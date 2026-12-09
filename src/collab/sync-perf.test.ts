import { applyUpdate, Doc, encodeStateAsUpdate } from '@y/y';
import type { Node } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { longDocument } from '../../labs/src/stress/stress-documents.js';
import { headlessEditor } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { calibrate, runnerFactor } from '../../test/runner-speed.js';
import { withElementIds } from '../engine/element-ids.js';
import { readDocumentFile } from '../model/index.js';
import { CONTENT_TYPE, readContent } from './delta.js';

// The binding's timing budget for a typed letter (DOCE-COLLAB-4.16), run alone with the other
// budgets (`npm run test:guard-budgets`), so no other test file competes for the processor.

const LETTERS = 40;

// A long document's positions where a letter is typed: inside a paragraph, a list item and a
// table cell, each in the middle of the document.
function placesIn(doc: Node) {
  const found: Record<'paragraph' | 'list' | 'cell', number[]> = {
    paragraph: [],
    list: [],
    cell: [],
  };
  doc.descendants((node, pos, parent) => {
    if (!node.isTextblock || node.content.size < 4) return true;
    const kind =
      parent?.type.name === 'list_item'
        ? 'list'
        : parent?.type.spec.tableRole === 'cell' || parent?.type.spec.tableRole === 'header_cell'
          ? 'cell'
          : parent?.type.name === 'page_content'
            ? 'paragraph'
            : null;
    if (kind) found[kind].push(pos + 3);
    return false;
  });
  return {
    paragraph: found.paragraph[found.paragraph.length >> 1] ?? 0,
    list: found.list[found.list.length >> 1] ?? 0,
    cell: found.cell[found.cell.length >> 1] ?? 0,
  };
}

/** A typed letter's cost in milliseconds: sending it, and another writer's editor taking it. */
interface LetterCost {
  readonly send: number;
  readonly take: number;
}

const median = (times: number[]) => times.sort((a, b) => a - b)[times.length >> 1] ?? 0;

// The median time of a typed letter with the binding, less the same letter's state change alone,
// so ProseMirror's own cost on a long document is not counted, and of another writer's editor
// taking it from the room: applying its update, repairs included, and replaying it.
function letterCost(doc: Node, at: number): LetterCost {
  const room = new Doc();
  const writer = headlessEditor(doc, { doc: room });
  const other = new Doc();
  applyUpdate(other, encodeStateAsUpdate(room));
  const reader = headlessEditor(doc, { doc: other, manual: true });
  reader.runScheduled();
  const updates: Uint8Array[] = [];
  room.on('update', (update: Uint8Array) => updates.push(update));
  const select = (state: EditorState) => state.tr.setSelection(TextSelection.create(state.doc, at));
  writer.dispatch(select(writer.state));
  const bound: number[] = [];
  const bare: number[] = [];
  const taken: number[] = [];
  let alone = EditorState.create({ doc: writer.state.doc, selection: writer.state.selection });
  for (let letter = 0; letter < LETTERS + 10; letter += 1) {
    let started = performance.now();
    alone = alone.apply(alone.tr.insertText('x'));
    if (letter >= 10) bare.push(performance.now() - started);
    started = performance.now();
    writer.dispatch(writer.state.tr.insertText('x'));
    if (letter >= 10) bound.push(performance.now() - started);
    started = performance.now();
    for (const update of updates.splice(0)) applyUpdate(other, update, 'remote');
    reader.runScheduled();
    if (letter >= 10) taken.push(performance.now() - started);
  }
  expect(readContent(documentSchema, room.get(CONTENT_TYPE))?.eq(writer.state.doc)).toBe(true);
  expect(reader.state.doc.eq(writer.state.doc)).toBe(true);
  for (const editor of [writer, reader]) editor.destroy();
  for (const each of [room, other]) each.destroy();
  return { send: median(bound) - median(bare), take: median(taken) };
}

describe('room typing budget', () => {
  it(
    'DOCE-COLLAB-4.16 sends a typed letter on a 300-page document in under a millisecond',
    { timeout: 60_000 },
    () => {
      const readings = [calibrate()];
      const costs = [4, 60].map((chapters) => {
        const doc = withElementIds(readDocumentFile(longDocument(chapters), documentSchema).doc);
        const places = placesIn(doc);
        return (['paragraph', 'list', 'cell'] as const).map((kind) =>
          letterCost(doc, places[kind]),
        );
      });
      readings.push(calibrate());
      const factor = runnerFactor(readings);
      const [short = [], long = []] = costs;
      long.forEach((cost, index) => {
        const near = short[index] ?? { send: 0, take: 0 };
        // A send under a millisecond on 300 pages, no more than half of one above 20 pages: what
        // grows is Yjs's own walk of the room's items to the place a change goes in.
        expect(cost.send).toBeLessThan(1 * factor);
        expect(cost.send - near.send).toBeLessThan(0.5 * factor);
        // Taking it under 4 milliseconds, no more than 3 above 20 pages: Yjs reads the change of a
        // long flow by walking all of its items, as markers hold its formats.
        expect(cost.take).toBeLessThan(4 * factor);
        expect(cost.take - near.take).toBeLessThan(3 * factor);
      });
    },
  );
});
