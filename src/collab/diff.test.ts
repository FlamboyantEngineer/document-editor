// @vitest-environment node
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';

// A document of one paragraph holding `text`.
const paragraph = (text: string): Node =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          { type: 'paragraph', attrs: { id: 'a0000001' }, content: [{ type: 'text', text }] },
        ],
      },
    ],
  });

// Where a text starts in a document, the first time.
function positionOf(doc: Node, value: string): number {
  let at = -1;
  doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(value)) at = pos + node.text.indexOf(value);
    return at < 0;
  });
  if (at < 0) throw new Error(`No text ${value}.`);
  return at;
}

/**
 * Ada and Grace on one paragraph, each on a Yjs document of their own: both edit before either
 * hears of the other, then `exchange` passes the updates, Grace's first when `graceFirst`.
 */
function writers(text: string, { graceFirst = false }: { graceFirst?: boolean } = {}) {
  const start = paragraph(text);
  const ada = headlessEditor(start, { manual: true });
  const graceDoc = new Doc();
  applyUpdate(graceDoc, encodeStateAsUpdate(ada.doc));
  const grace = headlessEditor(start, { manual: true, doc: graceDoc });
  const pass = (from: HeadlessEditor, to: HeadlessEditor) => {
    applyUpdate(to.doc, encodeStateAsUpdate(from.doc, encodeStateVector(to.doc)), 'network');
  };
  const exchange = () => {
    for (let round = 0; round < 3; round += 1) {
      if (graceFirst) pass(grace, ada);
      pass(ada, grace);
      if (!graceFirst) pass(grace, ada);
      ada.runScheduled();
      grace.runScheduled();
    }
  };
  return { ada, grace, exchange };
}

// Types a text one key at a time, the editor sending after each key, as a writer types.
function typeKeys(editor: HeadlessEditor, at: number, value: string): void {
  Array.from(value).forEach((key, index) => {
    editor.dispatch(editor.state.tr.insertText(key, at + index));
  });
}

// Replaces a text by typing over it, the first key replacing the selection and the rest following.
function typeOver(editor: HeadlessEditor, old: string, value: string): void {
  const at = positionOf(editor.state.doc, old);
  editor.dispatch(editor.state.tr.insertText(value.slice(0, 1), at, at + old.length));
  typeKeys(editor, at + 1, value.slice(1));
}

// Deletes a text.
function remove(editor: HeadlessEditor, value: string): void {
  const at = positionOf(editor.state.doc, value);
  editor.dispatch(editor.state.tr.delete(at, at + value.length));
}

// The text both writers and their shared documents hold, once they agree.
function agreed(ada: HeadlessEditor, grace: HeadlessEditor): string {
  expect(grace.state.doc.toJSON()).toEqual(ada.state.doc.toJSON());
  expect(sharedDocument(ada.doc)?.toJSON()).toEqual(ada.state.doc.toJSON());
  expect(sharedDocument(grace.doc)?.toJSON()).toEqual(grace.state.doc.toJSON());
  return ada.state.doc.textContent;
}

describe.each([
  { order: 'Ada’s update first', graceFirst: false },
  { order: 'Grace’s update first', graceFirst: true },
])('typed text sent where it was typed, $order', ({ graceFirst }) => {
  it('DOCE-COLLAB-4.12 keeps a word typed key by key before a word another writer deletes', () => {
    const { ada, grace, exchange } = writers('one this four', { graceFirst });
    typeKeys(ada, positionOf(ada.state.doc, 'this'), 'that ');
    remove(grace, 'this ');
    exchange();
    expect(agreed(ada, grace)).toBe('one that four');
  });

  it('DOCE-COLLAB-4.12 keeps both values when two writers retype one number', () => {
    const { ada, grace, exchange } = writers('pay 10 now', { graceFirst });
    typeOver(ada, '10', '15');
    typeOver(grace, '10', '20');
    exchange();
    expect(['pay 1520 now', 'pay 2015 now']).toContain(agreed(ada, grace));
  });

  it('DOCE-COLLAB-4.12 keeps both words when two writers retype one word', () => {
    const { ada, grace, exchange } = writers('a grey wall', { graceFirst });
    typeOver(ada, 'grey', 'gray');
    typeOver(grace, 'grey', 'green');
    exchange();
    expect(['a graygreen wall', 'a greengray wall']).toContain(agreed(ada, grace));
  });

  it('DOCE-COLLAB-4.12 keeps the place of text typed after inline math', () => {
    const { ada, grace, exchange } = writers('one two three', { graceFirst });
    const math = documentSchema.nodes.math_inline?.create(null, documentSchema.text('x^2'));
    if (!math) throw new Error('No inline math.');
    ada.dispatch(ada.state.tr.insert(positionOf(ada.state.doc, 'two'), math));
    exchange();
    typeKeys(ada, positionOf(ada.state.doc, 'three'), 'big ');
    typeKeys(grace, positionOf(grace.state.doc, 'one'), 'so ');
    exchange();
    expect(agreed(ada, grace)).toBe('so one x^2two big three');
  });

  it('DOCE-COLLAB-4.12 deletes every old letter when a writer types over the whole text', () => {
    const { ada, grace, exchange } = writers('one two three', { graceFirst });
    typeOver(ada, 'one two three', 'New');
    typeKeys(grace, positionOf(grace.state.doc, 'two'), 'big ');
    exchange();
    expect(['Newbig ', 'big New']).toContain(agreed(ada, grace));
  });
});
