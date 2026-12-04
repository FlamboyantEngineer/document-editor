import type { Node } from 'prosemirror-model';
import { type Command, EditorState } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { createEditLock } from './edit-lock.js';
import { addParagraphAfterEnding, endingObjectAt } from './object-exits.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const paragraph = (value: string): StoredNode => ({ type: 'paragraph', content: [text(value)] });
const cell = (value: string): StoredNode => ({ type: 'tableCell', content: [paragraph(value)] });
const row = (...values: string[]): StoredNode => ({ type: 'tableRow', content: values.map(cell) });
const table: StoredNode = {
  type: 'table',
  content: [{ type: 'caption', content: [text('Caption')] }, row('A', 'B'), row('C', 'D')],
};
const code: StoredNode = { type: 'codeBlock', content: [text('x = 1')] };
const read = (...content: StoredNode[]) =>
  readDocumentFile({ formatVersion: 1, sections: [{ name: null, content }] }, documentSchema).doc;

// The position inside the text holding a value.
function at(doc: Node, value: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(value)) found = pos + 1;
    return found < 0;
  });
  return found;
}

// The top-level blocks of the first page.
const outline = (state: EditorState) =>
  state.doc
    .child(0)
    .child(0)
    .child(1)
    .children.map((block) => `${block.type.name}:${block.textContent}`);

function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null;
  command(state, (tr) => (next = state.apply(tr)));
  return next;
}

describe('leaving an object that ends the body', () => {
  it('DOCE-EDITING-2.15 finds a last table from any cell of its last row only', () => {
    const doc = read(paragraph('Before'), table);
    for (const value of ['C', 'D']) {
      const $pos = doc.resolve(at(doc, value));
      expect(endingObjectAt($pos)?.end).toBe($pos.after(4));
      expect(doc.resolve($pos.after(4)).nodeBefore?.type.name).toBe('table_figure');
    }
    expect(endingObjectAt(doc.resolve(at(doc, 'A')))).toBeNull();
    expect(endingObjectAt(doc.resolve(at(doc, 'Before')))).toBeNull();
  });

  it('DOCE-EDITING-2.15 tells the caption from the body, which may be drawn below the other', () => {
    const doc = read(table);
    const inBody = endingObjectAt(doc.resolve(at(doc, 'D')));
    const inCaption = endingObjectAt(doc.resolve(at(doc, 'Caption')));
    expect(inBody?.caption).not.toBeNull();
    expect(inBody?.body).toBeNull();
    expect(inCaption?.caption).toBeNull();
    expect(inCaption?.body).not.toBeNull();
    expect(doc.nodeAt(inBody?.caption ?? -1)?.type.name).toBe('table_caption');
    expect(doc.nodeAt(inCaption?.body ?? -1)?.type.name).toBe('table');
  });

  it('DOCE-EDITING-2.15 finds nothing for an object another block follows', () => {
    const doc = read(table, paragraph('After'));
    expect(endingObjectAt(doc.resolve(at(doc, 'D')))).toBeNull();
    const withCode = read(code, paragraph('After'));
    expect(endingObjectAt(withCode.resolve(at(withCode, 'x = 1')))).toBeNull();
  });

  it('DOCE-EDITING-2.15 adds a paragraph after a last table or code block with the caret in it', () => {
    for (const object of [table, code]) {
      const doc = read(paragraph('Before'), object);
      const state = EditorState.create({ doc });
      const value = object === table ? 'C' : 'x = 1';
      const next = run(state, addParagraphAfterEnding(at(doc, value)));
      expect(next && outline(next).at(-1)).toBe('paragraph:');
      expect(next?.selection.empty).toBe(true);
      expect(next?.selection.$head.parent.type.name).toBe('paragraph');
      expect(next?.selection.$head.parent.textContent).toBe('');
      expect(next && outline(next)).toHaveLength(3);
    }
  });

  it('DOCE-EDITING-2.15 adds nothing elsewhere or where the lock holds the place', () => {
    const doc = read(table);
    const state = EditorState.create({ doc });
    expect(addParagraphAfterEnding(at(doc, 'A'))(state)).toBe(false);
    const locked = EditorState.create({
      doc,
      plugins: [createEditLock({ isLocked: () => true })],
    });
    expect(addParagraphAfterEnding(at(doc, 'D'))(locked)).toBe(false);
    expect(addParagraphAfterEnding(at(doc, 'D'))(state)).toBe(true);
  });
});
