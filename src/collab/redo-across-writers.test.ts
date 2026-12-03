// A writer's redo after another writer changed the same place since the undo, in a guarded room
// (DOCE-COLLAB-6.11): the redo brings back only the writer's own change. Words another writer
// deleted since stay deleted, their pending deletions stay on the words they struck, and the
// writer's own words come back without the other writer's marks, so the room admits the redo.

import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  type GuardedWriter,
  guardedWriters,
  textAt,
  type WriterRights,
} from '../../test/guarded-writers.js';

const EDITOR: WriterRights = { edit: true, suggest: true, comment: true, decide: true };
const SUGGESTER: WriterRights = {
  edit: false,
  suggest: true,
  comment: true,
  decide: false,
  suggesting: true,
};

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

const CONTENT = [
  paragraph('a0000001', 'one two three four five six'),
  paragraph('a0000002', 'alpha beta gamma delta'),
  paragraph('a0000003', 'omega psi'),
];

function room(lin: WriterRights = EDITOR) {
  return guardedWriters(CONTENT, { lin, ada: EDITOR, grace: SUGGESTER });
}

// Selects from the start of one text to the end of another.
function select(writer: GuardedWriter, from: string, to = from) {
  writer.select(textAt(writer.state.doc, from), textAt(writer.state.doc, to) + to.length);
}

// The words a document holds under a writer's pending deletion.
function struckBy(doc: Node, author: string): string {
  let struck = '';
  doc.descendants((node) => {
    if (
      node.isText &&
      node.marks.some((mark) => mark.type.name === 'deletion' && mark.attrs.dataAuthor === author)
    )
      struck += node.text ?? '';
  });
  return struck;
}

const text = (doc: Node | null | undefined) =>
  doc ? doc.textBetween(0, doc.content.size, ' | ') : '';

describe('redo after another writer changed the same place, in a guarded room', () => {
  it('DOCE-COLLAB-6.11 splits the paragraph again without writing back a word another writer deleted', () => {
    const { writers, sync, refused, room: shared } = room();
    const { lin, ada } = writers;
    lin.select(textAt(lin.state.doc, 'four'));
    lin.key('Enter');
    sync();
    expect(lin.undo()).toBe(true);
    sync();
    select(ada, 'two ');
    ada.key('Backspace');
    sync();
    expect(lin.redo()).toBe(true);
    sync();
    expect(refused).toEqual([]);
    expect(text(shared())).toBe('one three  | four five six | alpha beta gamma delta | omega psi');
  });

  it('DOCE-COLLAB-6.11 suggests the deletion across paragraphs again without words another writer deleted', () => {
    const { writers, sync, refused, room: shared } = room({ ...EDITOR, suggesting: true });
    const { lin, ada } = writers;
    select(lin, 'five', 'beta');
    lin.key('Backspace');
    sync();
    expect(lin.undo()).toBe(true);
    sync();
    select(ada, 'six', 'alpha');
    ada.key('Backspace');
    sync();
    expect(lin.redo()).toBe(true);
    sync();
    expect(refused).toEqual([]);
    const doc = shared();
    expect(text(doc)).not.toMatch(/six|alpha/);
    expect(doc && struckBy(doc, 'lin')).toBe('five  beta');
  });

  it('DOCE-COLLAB-6.11 keeps another writer’s pending deletion on words the redone deletion suggests again', () => {
    const { writers, sync, refused, room: shared } = room({ ...EDITOR, suggesting: true });
    const { lin, grace } = writers;
    select(lin, 'five', 'beta');
    lin.key('Backspace');
    sync();
    expect(lin.undo()).toBe(true);
    sync();
    select(grace, 'beta');
    grace.key('Backspace');
    sync();
    expect(lin.redo()).toBe(true);
    sync();
    expect(refused).toEqual([]);
    const doc = shared();
    expect(doc && struckBy(doc, 'grace')).toBe('beta');
    expect(doc && struckBy(doc, 'lin')).toBe('five sixalpha beta');
  });

  it('DOCE-COLLAB-6.11 types the word again without the pending deletion another writer put around it', () => {
    const { writers, sync, refused, room: shared } = room();
    const { lin, grace } = writers;
    lin.select(textAt(lin.state.doc, 'four'));
    lin.type('LINWORD ');
    sync();
    expect(lin.undo()).toBe(true);
    sync();
    select(grace, 'two', 'five');
    grace.key('Backspace');
    sync();
    expect(lin.redo()).toBe(true);
    sync();
    expect(refused).toEqual([]);
    const doc = shared();
    expect(text(doc)).toContain('LINWORD');
    expect(doc && struckBy(doc, 'grace')).not.toContain('LINWORD');
  });
});
