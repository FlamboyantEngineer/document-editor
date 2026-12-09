// Rooms seeded from stored documents as a room server seeds them (`encodeRoomDocument`): every
// document a room takes is one its write guard lets honest writers change, and a document holding
// what the guard refuses is refused at the seed, by name (DOCE-COLLAB-6.2, DOCE-FORMAT-1.4).

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Doc } from '@y/y';
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema as schema } from '../../test/document-markup.js';
import { guardedWritersOn, textAt } from '../../test/guarded-writers.js';
import { readDocumentFileAt, readRegressionDocument } from '../../test/stored-fixtures.js';
import type { DocumentFile, StoredNode } from '../model/format/document-format.js';
import { encodeRoomDocument, updateRoomDocument, writeRoomDocument } from './convert.js';

const ALL = { edit: true, suggest: true, decide: true, comment: true };
const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const documents = readdirSync(fixtures).filter((file) => file.endsWith('.json'));

// Where each run of text carrying a suggestion mark starts, and the first text of the document.
function placesToType(doc: Node): number[] {
  const places: number[] = [];
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    if (places.length === 0) places.push(pos + 1);
    const suggested = node.marks.some((mark) =>
      ['insertion', 'deletion', 'format_change'].includes(mark.type.name),
    );
    if (suggested && (node.text?.length ?? 0) > 1) places.push(pos + 1);
    return false;
  });
  return places;
}

const paragraph = (text: string, mark: { type: string; attrs: Record<string, string> }) => ({
  type: 'paragraph',
  content: [
    { type: 'text', text: 'Plain ' },
    { type: 'text', text, marks: [mark] },
  ],
});
const fileOf = (...content: StoredNode[]): DocumentFile => ({
  formatVersion: 1,
  sections: [{ name: null, content }],
});
const authorless = fileOf(paragraph('suggested', { type: 'insertion', attrs: { thread: 't-1' } }));

describe('DOCE-COLLAB-6.2 DOCE-COLLAB-7.2 rooms seeded from stored documents', () => {
  it.each(documents)('%s seeds a room whose guard admits an honest writer', (name) => {
    const room = guardedWritersOn(readDocumentFileAt(join(fixtures, name)), { ada: ALL });
    const { ada } = room.writers;
    for (const at of placesToType(ada.state.doc)) {
      ada.select(at);
      ada.type('x');
      room.sync();
    }
    expect(room.refused).toEqual([]);
    expect(room.room()?.eq(ada.state.doc)).toBe(true);
  });

  it('admits typing inside another writer’s suggested deletion (fuzz seed 2)', () => {
    const room = guardedWritersOn(readRegressionDocument('comments-and-suggestions'), {
      ada: ALL,
      grace: ALL,
    });
    const { grace } = room.writers;
    grace.select(textAt(grace.state.doc, 'a deletion') + 'a dele'.length);
    grace.type('1. ');
    room.sync();
    expect(room.refused).toEqual([]);
    expect(room.room()?.textContent).toContain('a dele1. tion');
  });

  it('admits a redo that brings suggested text back (fuzz seed 4)', () => {
    const room = guardedWritersOn(readRegressionDocument('comments-and-suggestions'), {
      ada: ALL,
      grace: ALL,
    });
    const { grace } = room.writers;
    const from = textAt(grace.state.doc, 'Text with');
    const to = textAt(grace.state.doc, 'Overlapping') + 'Overlapping'.length;
    grace.raw(grace.state.tr.setSelection(TextSelection.create(grace.state.doc, from, to)));
    grace.key('Backspace');
    room.sync();
    expect(grace.undo()).toBe(true);
    room.sync();
    expect(grace.redo()).toBe(true);
    room.sync();
    expect(room.refused).toEqual([]);
    expect(room.room()?.textContent).not.toContain('an insertion');
  });

  it('refuses, by name, a document whose suggestion names no author', () => {
    expect(() => encodeRoomDocument(authorless, { schema, unknown: 'keep' })).toThrow(
      /insertion suggestion \(t-1\) names no author or id/,
    );
    expect(() => writeRoomDocument(new Doc(), authorless, { schema, unknown: 'keep' })).toThrow(
      /names no author or id/,
    );
    const room = new Doc();
    writeRoomDocument(room, fileOf(paragraph('kept', { type: 'bold', attrs: {} })), { schema });
    expect(() => updateRoomDocument(room, authorless, { schema, unknown: 'keep' })).toThrow(
      /names no author or id/,
    );
  });

  it('refuses a block suggested whole that names no author', () => {
    const block = fileOf({
      type: 'paragraph',
      attrs: { suggestionKind: 'insertion', suggestionId: 's-1' },
      content: [{ type: 'text', text: 'New' }],
    });
    expect(() => encodeRoomDocument(block, { schema, unknown: 'keep' })).toThrow(
      /paragraph suggested whole names no author or id/,
    );
  });

  it('seeds the suggestion left out under drop, and refuses it under the default policy', () => {
    expect(() => encodeRoomDocument(authorless, { schema })).toThrow(/must name its author/);
    expect(encodeRoomDocument(authorless, { schema, unknown: 'drop' }).length).toBeGreaterThan(0);
  });
});
