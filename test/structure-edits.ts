// Edits that change a document's structure, not only its text, for the tests that check a count
// found from a document's version before against one of the whole document: wrapping and lifting
// a block, splitting and joining blocks, changing a block's type and replacing several at once.

import type { Node as ProseMirrorNode } from 'prosemirror-model';
import type { EditorState, Transaction } from 'prosemirror-state';
import { liftTarget } from 'prosemirror-transform';
import { documentSchema } from './document-markup.js';

// Where the document's `index`th textblock starts, and where it ends.
function textblock(doc: ProseMirrorNode, index: number) {
  let found: { node: ProseMirrorNode; from: number; to: number } | null = null;
  let seen = 0;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (!node.isTextblock) return true;
    if (seen === index) found = { node, from: pos, to: pos + node.nodeSize };
    seen += 1;
    return false;
  });
  if (!found) throw new Error(`No textblock ${String(index)}`);
  return found as { node: ProseMirrorNode; from: number; to: number };
}

const QUOTE = (): never => {
  throw new Error('No quote in the schema');
};

const paragraph = (id: string, author: string, text: string) =>
  documentSchema.node('paragraph', { dataId: id, dataAuthor: author }, documentSchema.text(text));

/** The edits, each made on the state it is given. */
export const STRUCTURE_EDITS: readonly ((state: EditorState) => Transaction)[] = [
  // Wraps a block in a quote, then lifts it out again.
  (state) => {
    const { from, to } = textblock(state.doc, 3);
    const range = state.doc.resolve(from + 1).blockRange(state.doc.resolve(to - 1));
    if (!range) throw new Error('No range to wrap');
    return state.tr.wrap(range, [{ type: documentSchema.nodes.blockquote ?? QUOTE() }]);
  },
  (state) => {
    const { from, to } = textblock(state.doc, 3);
    const range = state.doc.resolve(from + 1).blockRange(state.doc.resolve(to - 1));
    const target = range ? liftTarget(range) : null;
    if (!range || target === null || target === undefined) throw new Error('No range to lift');
    return state.tr.lift(range, target);
  },
  // Splits a block in two, as Enter does, then joins two blocks.
  (state) => {
    const { from, to } = textblock(state.doc, 5);
    return state.tr.split(Math.floor((from + to) / 2));
  },
  (state) => state.tr.join(textblock(state.doc, 8).to),
  // Makes a paragraph a heading, and a heading a paragraph.
  (state) => {
    const { node, from } = textblock(state.doc, 2);
    return state.tr.setNodeMarkup(from, documentSchema.nodes.heading, {
      dataId: node.attrs.dataId as unknown,
      level: 2,
    });
  },
  (state) => {
    const { node, from } = textblock(state.doc, 2);
    return state.tr.setNodeMarkup(from, documentSchema.nodes.paragraph, {
      dataId: node.attrs.dataId as unknown,
      dataAuthor: 'grace',
    });
  },
  // Replaces four blocks with two by another writer.
  (state) =>
    state.tr.replaceWith(textblock(state.doc, 9).from, textblock(state.doc, 12).to, [
      paragraph('r1r1r1r1', 'lin', 'Replaced once'),
      paragraph('r2r2r2r2', 'lin', 'Replaced twice'),
    ]),
];
