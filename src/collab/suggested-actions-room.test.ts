import { join } from 'node:path';
import { toggleMark } from 'prosemirror-commands';
import type { Node } from 'prosemirror-model';
import { AllSelection, NodeSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import {
  type GuardedWriter,
  guardedWritersOn,
  type WriterRights,
} from '../../test/guarded-writers.js';
import { expectPresent } from '../../test/narrowing.js';
import { readDocumentFixture } from '../../test/stored-file-fixtures.js';
import { deleteObject, moveLayoutSection } from '../engine/index.js';
import { convertMath, insertMath } from '../engine/object-commands.js';
import { listSuggestions } from '../engine/suggestion-decisions.js';

const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};
const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };

const fixtures = join(import.meta.dirname, '../../test/fixtures/documents');
const fixture = (name: string) => readDocumentFixture(join(fixtures, `${name}.json`));

// A room holding a fixture, with a writer who may only suggest and an editor.
function roomOf(name: string, rights = SUGGESTER) {
  const room = guardedWritersOn(fixture(name), { writer: rights, editor: { ...EDITOR } });
  room.sync();
  return room;
}

// The first node of a type, and where it is.
function find(doc: Node, type: string): { node: Node; pos: number } {
  let found: { node: Node; pos: number } | null = null;
  doc.descendants((node, pos) => {
    if (!found && node.type.name === type) found = { node, pos };
    return !found;
  });
  return expectPresent(found);
}

// The first text block another writer's split suggestion holds.
function suggestedBlock(doc: Node): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.attrs.suggestionSplitKind) at = pos;
    return at < 0;
  });
  expect(at).toBeGreaterThanOrEqual(0);
  return at;
}

// The writer's change reached the room as a suggestion: their document changed, nothing cut them
// off, and the room and the other writer hold what they hold.
function expectSuggested(room: ReturnType<typeof roomOf>, before: Node) {
  const { writer, editor } = room.writers;
  room.sync();
  expect(room.refused).toEqual([]);
  expect(writer.state.doc.eq(before)).toBe(false);
  expect(writer.refusal()).toBeNull();
  expect(room.room()?.eq(writer.state.doc)).toBe(true);
  expect(editor.state.doc.eq(writer.state.doc)).toBe(true);
}

const allSelected = (writer: GuardedWriter) =>
  writer.raw(writer.state.tr.setSelection(new AllSelection(writer.state.doc)));

describe('actions a writer who may only suggest makes in a guarded room (DOCE-COLLAB-7.9)', () => {
  it('DOCE-SUGGESTIONS-2.1 gives each suggestion its own id where a split block and its text share a thread', () => {
    const { doc } = roomOf('comments-and-suggestions').writers.writer.state;
    const ids = listSuggestions(doc).map((suggestion) => suggestion.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each([
    ['deletes two letters', (writer: GuardedWriter, at: number) => writer.select(at + 2, at + 4)],
    ['formats a few letters', (writer: GuardedWriter, at: number) => writer.select(at + 2, at + 8)],
  ])(
    "DOCE-COLLAB-7.9 admits a writer who %s in another writer's suggested paragraph",
    (name, select) => {
      const room = roomOf('comments-and-suggestions');
      const { writer } = room.writers;
      const before = writer.state.doc;
      select(writer, suggestedBlock(before));
      if (name.startsWith('deletes')) writer.key('Delete');
      else writer.run(toggleMark(expectPresent(documentSchema.marks.em)));
      expectSuggested(room, before);
    },
  );

  it('DOCE-COLLAB-7.9 admits a layout section moved down past another', () => {
    const room = roomOf('columns');
    const { writer } = room.writers;
    const before = writer.state.doc;
    writer.select(find(before, 'layout_column').pos + 2);
    writer.run(moveLayoutSection(1));
    expectSuggested(room, before);
  });

  it.each([
    ['inserted', (writer: GuardedWriter) => writer.run(insertMath('x^2', { display: true }))],
    [
      'converted from inline math',
      (writer: GuardedWriter) => {
        const { pos } = find(writer.state.doc, 'math_inline');
        writer.raw(writer.state.tr.setSelection(NodeSelection.create(writer.state.doc, pos)));
        writer.run(convertMath);
      },
    ],
  ])('DOCE-COLLAB-7.9 admits display math %s', (_name, act) => {
    const room = roomOf('math');
    const { writer } = room.writers;
    const before = writer.state.doc;
    writer.select(find(before, 'paragraph').pos + 2);
    act(writer);
    expectSuggested(room, before);
  });

  it('DOCE-COLLAB-7.9 admits formatting cleared over a document whose table has no id', () => {
    const room = roomOf('contents-lists');
    const { writer } = room.writers;
    const before = writer.state.doc;
    allSelected(writer);
    writer.key('Mod-Space');
    expectSuggested(room, before);
  });

  it.each([
    ['contents-lists', 'toc_block'],
    ['scripts', 'script_block'],
  ])('DOCE-SUGGESTIONS-1.5 refuses deleting a %s object no suggestion marks', (name, type) => {
    const room = roomOf(name, { ...EDITOR, suggesting: true });
    const { writer } = room.writers;
    const before = writer.state.doc;
    const { pos } = find(before, type);
    writer.raw(writer.state.tr.setSelection(NodeSelection.create(before, pos)));
    writer.run(deleteObject);
    room.sync();
    expect(writer.refusal()).toBe('object');
    expect(writer.state.doc.eq(before)).toBe(true);
    expect(room.refused).toEqual([]);
  });
});
