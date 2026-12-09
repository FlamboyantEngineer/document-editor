// @vitest-environment node
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from '@y/y';
import type { Node } from 'prosemirror-model';
import { TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { type HeadlessEditor, headlessEditor, readFixture } from '../../test/collab-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import { readRoomSyncChange } from './sync.js';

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
            content: [{ type: 'text', text: 'one two three four five six' }],
          },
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

function markType(name: string) {
  const type = documentSchema.marks[name];
  if (!type) throw new Error(`No mark type ${name}.`);
  return type;
}

// Ada, with her caret inside "three", and Grace, whose change reaches Ada when `bring` runs.
function readers() {
  const ada = headlessEditor(start(), { manual: true });
  const graceDoc = new Doc();
  applyUpdate(graceDoc, encodeStateAsUpdate(ada.doc));
  const grace = headlessEditor(start(), { manual: true, doc: graceDoc });
  const caret = positionOf(ada.state.doc, 'three') + 2;
  ada.dispatch(ada.state.tr.setSelection(TextSelection.create(ada.state.doc, caret)));
  const bring = () => {
    applyUpdate(ada.doc, encodeStateAsUpdate(grace.doc, encodeStateVector(ada.doc)), 'network');
    ada.runScheduled();
    const brought = ada.dispatched.findLast((tr) => readRoomSyncChange(tr) !== null);
    if (!brought) throw new Error('Nothing was brought.');
    return brought;
  };
  return { ada, grace, bring };
}

// The text of a document, with the runs that carry a mark in braces.
function marked(doc: Node, name: string): string {
  let text = '';
  doc.descendants((node) => {
    if (!node.isText) return true;
    const value = node.text ?? '';
    text += node.marks.some((each) => each.type.name === name) ? `{${value}}` : value;
    return false;
  });
  return text.replaceAll('}{', '');
}

const caretText = (ada: HeadlessEditor) => {
  const { from } = ada.state.selection;
  return ada.state.doc.textBetween(from - 2, from + 3);
};

describe('changes from the shared document replayed as their writer made them', () => {
  it('DOCE-COLLAB-4.13 brings formatting with the caret staying on its letter', () => {
    const { ada, grace, bring } = readers();
    const from = positionOf(grace.state.doc, 'two');
    const to = positionOf(grace.state.doc, ' five');
    grace.dispatch(grace.state.tr.addMark(from, to, markType('strong').create()));
    bring();
    expect(caretText(ada)).toBe('three');
    expect(marked(ada.state.doc, 'strong')).toBe('one {two three four} five six');
  });

  it('DOCE-COLLAB-4.13 brings typing where it was typed, the caret staying on its letter', () => {
    const { ada, grace, bring } = readers();
    grace.dispatch(grace.state.tr.insertText('always ', positionOf(grace.state.doc, 'two')));
    grace.dispatch(grace.state.tr.insertText(' then', positionOf(grace.state.doc, ' five')));
    bring();
    expect(caretText(ada)).toBe('three');
    expect(ada.state.doc.textBetween(0, ada.state.doc.content.size)).toBe(
      'one always two three four then five six',
    );
  });
});
