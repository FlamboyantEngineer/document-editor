import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import { type Mark, type Node, Slice } from 'prosemirror-model';
import { findWrapping, Transform } from 'prosemirror-transform';
import { describe, expect, it } from 'vitest';
import {
  type HeadlessEditor,
  headlessEditor,
  readFixture,
  sharedDocument,
} from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { createDocumentEditing } from '../engine/document-editing.js';
import { suggestionRefusalOf } from '../engine/suggestion-refusal.js';
import { rebaseSteps } from './rebase.js';

const SENTENCE = 'one two three four five six';

const start = (): Node =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'paragraph',
            attrs: { id: 'a0000001' },
            content: [{ type: 'text', text: SENTENCE }],
          },
          {
            type: 'paragraph',
            attrs: { id: 'a0000002' },
            content: [{ type: 'text', text: 'alpha beta' }],
          },
        ],
      },
    ],
  });

const paragraph = (id: string, text: string) => ({
  type: 'paragraph',
  attrs: { id },
  content: [{ type: 'text', text }],
});

// A heading, then a list whose second item nests a list of its own.
const nested = (): Node =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'heading',
            attrs: { id: 'a0000001' },
            content: [{ type: 'text', text: 'Title' }],
          },
          {
            type: 'bulletList',
            attrs: { id: 'a0000002' },
            content: [
              {
                type: 'listItem',
                attrs: { id: 'a0000003' },
                content: [paragraph('a0000004', 'first')],
              },
              {
                type: 'listItem',
                attrs: { id: 'a0000005' },
                content: [
                  paragraph('a0000006', 'second'),
                  {
                    type: 'orderedList',
                    attrs: { id: 'a0000007' },
                    content: [
                      {
                        type: 'listItem',
                        attrs: { id: 'a0000008' },
                        content: [paragraph('a0000009', 'third')],
                      },
                      {
                        type: 'listItem',
                        attrs: { id: 'a000000a' },
                        content: [paragraph('a000000b', 'fourth')],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });

// A heading, a figure, then a list.
const figured = (): Node =>
  readFixture({
    formatVersion: 1,
    sections: [
      {
        name: null,
        content: [
          {
            type: 'heading',
            attrs: { id: 'a0000001' },
            content: [{ type: 'text', text: 'Title' }],
          },
          {
            type: 'figure',
            attrs: {
              src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
              alt: 'Plan',
              width: 1,
              height: 1,
              id: 'a0000002',
            },
            content: [{ type: 'caption', content: [{ type: 'text', text: 'Plot plan' }] }],
          },
          {
            type: 'bulletList',
            attrs: { id: 'a0000003' },
            content: [
              {
                type: 'listItem',
                attrs: { id: 'a0000004' },
                content: [paragraph('a0000005', 'Next item')],
              },
            ],
          },
        ],
      },
    ],
  });

function markType(name: string) {
  const type = documentSchema.marks[name];
  if (!type) throw new Error(`No mark type ${name}.`);
  return type;
}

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
 * Ada and Grace with the editing plugins, each on a Yjs document of their own. `grace` edits and
 * her change reaches Ada's shared document, where it waits, as during Ada's gesture, while Ada
 * edits; then Ada's waiting changes reach her editor and everyone hears of everything. Both start
 * from `begin`.
 */
function heldWhileAdaEdits(
  grace: (editor: HeadlessEditor) => void,
  ada: (editor: HeadlessEditor) => void,
  begin: () => Node = start,
) {
  const plugins = createDocumentEditing(documentSchema);
  const adaEditor = headlessEditor(begin(), { manual: true, plugins });
  const graceDoc = new Doc();
  applyUpdate(graceDoc, encodeStateAsUpdate(adaEditor.doc));
  const graceEditor = headlessEditor(begin(), { manual: true, doc: graceDoc, plugins });
  const pass = (from: HeadlessEditor, to: HeadlessEditor) => {
    applyUpdate(to.doc, encodeStateAsUpdate(from.doc, encodeStateVector(to.doc)), 'network');
  };
  grace(graceEditor);
  pass(graceEditor, adaEditor);
  ada(adaEditor);
  adaEditor.runScheduled();
  const held = adaEditor.state;
  for (let round = 0; round < 3; round += 1) {
    pass(adaEditor, graceEditor);
    pass(graceEditor, adaEditor);
    adaEditor.runScheduled();
    graceEditor.runScheduled();
  }
  expect(graceEditor.state.doc.toJSON()).toEqual(adaEditor.state.doc.toJSON());
  expect(sharedDocument(adaEditor.doc)?.toJSON()).toEqual(adaEditor.state.doc.toJSON());
  return { held, doc: adaEditor.state.doc };
}

const typeAt = (editor: HeadlessEditor, before: string, value: string) => {
  editor.dispatch(editor.state.tr.insertText(value, positionOf(editor.state.doc, before)));
};

const remove = (editor: HeadlessEditor, value: string) => {
  const at = positionOf(editor.state.doc, value);
  editor.dispatch(editor.state.tr.delete(at, at + value.length));
};

const mark = (value: string, added: Mark) => (editor: HeadlessEditor) => {
  const at = positionOf(editor.state.doc, value);
  editor.dispatch(editor.state.tr.addMark(at, at + value.length, added));
};

// A document's first paragraph.
function firstParagraph(doc: Node): Node {
  let found: Node | null = null;
  doc.descendants((node) => {
    found ??= node.type.name === 'paragraph' ? node : null;
    return !found;
  });
  if (!found) throw new Error('No paragraph.');
  return found;
}

// The text of a document's first paragraph, with the runs that carry a mark in braces.
function marked(doc: Node, name: string): string {
  let text = '';
  firstParagraph(doc).forEach((run) => {
    const value = run.text ?? '';
    text += run.marks.some((each) => each.type.name === name) ? `{${value}}` : value;
  });
  return text;
}

describe('local changes made while another writer’s change waits', () => {
  it('DOCE-COLLAB-4.13 keeps text typed inside a sentence another writer bolds meanwhile', () => {
    const { doc } = heldWhileAdaEdits(mark('two three four', markType('strong').create()), (ada) =>
      typeAt(ada, 'three', 'NEW '),
    );
    expect(marked(doc, 'strong')).toBe('one {two }NEW {three four} five six');
  });

  it('DOCE-COLLAB-4.13 keeps a word deleted inside a sentence another writer bolds meanwhile', () => {
    const { doc } = heldWhileAdaEdits(mark('two three four', markType('strong').create()), (ada) =>
      remove(ada, 'three '),
    );
    expect(marked(doc, 'strong')).toBe('one {two four} five six');
  });

  it('DOCE-COLLAB-4.13 keeps text typed inside words another writer comments on meanwhile', () => {
    const anchor = markType('comment_highlight').create({ commentId: 'c0000001' });
    const { doc } = heldWhileAdaEdits(mark('two three four', anchor), (ada) =>
      typeAt(ada, 'three', 'NEW '),
    );
    expect(marked(doc, 'comment_highlight')).toBe('one {two }NEW {three four} five six');
  });

  it('DOCE-COLLAB-4.13 keeps text another writer typed beside a word deleted meanwhile', () => {
    const { doc } = heldWhileAdaEdits(
      (grace) => typeAt(grace, 'three', 'that '),
      (ada) => remove(ada, 'three '),
    );
    expect(firstParagraph(doc).textBetween(0, firstParagraph(doc).content.size)).toBe(
      'one two that four five six',
    );
  });

  it('DOCE-COLLAB-4.13 keeps a word another writer typed over the word deleted meanwhile', () => {
    const { doc } = heldWhileAdaEdits(
      (grace) => {
        const at = positionOf(grace.state.doc, 'three');
        grace.dispatch(grace.state.tr.insertText('3', at, at + 'three'.length));
      },
      (ada) => remove(ada, 'three '),
    );
    expect(firstParagraph(doc).textBetween(0, firstParagraph(doc).content.size)).toBe(
      'one two 3four five six',
    );
  });

  it('DOCE-COLLAB-4.13 puts text typed among words another writer deleted meanwhile where they were', () => {
    const { held, doc } = heldWhileAdaEdits(
      (grace) => remove(grace, 'two three four '),
      (ada) => typeAt(ada, 'three', 'NEW '),
    );
    expect(firstParagraph(doc).textBetween(0, firstParagraph(doc).content.size)).toBe(
      'one NEW five six',
    );
    expect(suggestionRefusalOf(held)).toBeNull();
  });

  it('DOCE-COLLAB-4.13 deletes the writer’s own typing with the words after it another writer deleted meanwhile', () => {
    const { doc } = heldWhileAdaEdits(
      (grace) => remove(grace, 'three '),
      (ada) => {
        typeAt(ada, 'three', 'NEW ');
        remove(ada, 'NEW three ');
      },
    );
    expect(firstParagraph(doc).textBetween(0, firstParagraph(doc).content.size)).toBe(
      'one two four five six',
    );
  });

  it('DOCE-COLLAB-4.13 replaces the writer’s own typing with the words after it another writer deleted meanwhile', () => {
    const { doc } = heldWhileAdaEdits(
      (grace) => remove(grace, 'three '),
      (ada) => {
        typeAt(ada, 'three', 'NEW ');
        const at = positionOf(ada.state.doc, 'NEW three');
        ada.dispatch(ada.state.tr.insertText('X', at, at + 'NEW three'.length));
      },
    );
    expect(firstParagraph(doc).textBetween(0, firstParagraph(doc).content.size)).toBe(
      'one two Xfour five six',
    );
  });

  it('DOCE-COLLAB-4.13 DOCE-EDITOR-7.8 tells the writer of a change that no longer fits', () => {
    const { held, doc } = heldWhileAdaEdits(
      (grace) => {
        const at = positionOf(grace.state.doc, 'alpha') - 1;
        grace.dispatch(grace.state.tr.delete(at, at + 'alpha beta'.length + 2));
      },
      (ada) => {
        const range = ada.state.doc.resolve(positionOf(ada.state.doc, 'alpha')).blockRange();
        const quote = documentSchema.nodes.blockquote;
        const wrapping = range && quote && findWrapping(range, quote);
        if (!range || !wrapping) throw new Error('The paragraph cannot be quoted.');
        ada.dispatch(ada.state.tr.wrap(range, wrapping));
      },
    );
    expect(doc.textBetween(0, doc.content.size)).toBe(SENTENCE);
    expect(suggestionRefusalOf(held)?.reason).toBe('merge');
  });

  it('DOCE-COLLAB-4.13 keeps text another writer typed in nested list items a deletion from a heading takes meanwhile', () => {
    const { held, doc } = heldWhileAdaEdits(
      (grace) => {
        typeAt(grace, 'second', 'NEW ');
        typeAt(grace, 'third', 'MORE ');
      },
      (ada) => {
        const from = positionOf(ada.state.doc, 'itle');
        const tr = ada.state.tr.delete(from, positionOf(ada.state.doc, 'fourth') + 'fou'.length);
        expect(tr.steps[0]?.constructor.name).toBe('ReplaceAroundStep');
        ada.dispatch(tr);
      },
      nested,
    );
    expect(doc.firstChild?.firstChild?.child(1).firstChild?.textContent).toBe('TNEW MORE rth');
    expect(suggestionRefusalOf(held)).toBeNull();
  });
  it('DOCE-COLLAB-4.13 keeps text another writer typed in a list item joined to the one before it, which a deletion from a heading takes meanwhile', () => {
    const { held, doc } = heldWhileAdaEdits(
      (grace) => {
        typeAt(grace, 'fourth', 'NEW ');
        // The item holding the typing joins the one before it, in the same change Ada receives.
        const item = grace.state.doc.resolve(positionOf(grace.state.doc, 'NEW '));
        grace.dispatch(grace.state.tr.join(item.before(item.depth - 1)));
      },
      (ada) => {
        const from = positionOf(ada.state.doc, 'itle');
        ada.dispatch(ada.state.tr.delete(from, positionOf(ada.state.doc, 'fourth') + 'fou'.length));
      },
      nested,
    );
    expect(doc.firstChild?.firstChild?.child(1).firstChild?.textContent).toBe('TNEW rth');
    expect(suggestionRefusalOf(held)).toBeNull();
  });
  it('DOCE-COLLAB-4.13 lets text another writer typed in a figure’s caption go with the figure a deletion from a heading takes whole meanwhile', () => {
    const base = figured();
    // Grace types in the caption; Ada, meanwhile, deletes from inside the heading to the end of the
    // list's item, which the editor makes around a gap, the list's text lifted out.
    const shared = new Transform(base).insert(
      positionOf(base, 'Plot plan'),
      documentSchema.text('NEW '),
    ).steps;
    const end = positionOf(base, 'Next item') + 'Next item'.length;
    const local = new Transform(base).replaceRange(
      positionOf(base, 'itle'),
      end,
      Slice.empty,
    ).steps;
    expect(local[0]?.constructor.name).toBe('ReplaceAroundStep');
    const tr = new Transform(local.reduce((doc, step) => step.apply(doc).doc ?? doc, base));
    expect(rebaseSteps(tr, { base, local, shared })?.lost).toBe(false);
    expect(tr.doc.textBetween(0, tr.doc.content.size, '|')).toBe('T');
  });
});
