import { EditorState, TextSelection } from 'prosemirror-state';
import { expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { heldEngine, stubEngine } from '../../test/pages-fixtures.js';
import { mount, pageCount, positionOf } from '../../test/projection-fixtures.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
function stateFor(middle: StoredNode[]) {
  const content = [paragraph('Start'), ...middle, paragraph('End')];
  const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
  return EditorState.create({
    doc,
    selection: TextSelection.create(doc, positionOf(doc, 'End') + 1),
  });
}

it.each(['deletion', 'insertion'] as const)(
  'DOCE-PAGINATION-11.12 maps edits beyond whole blocks hidden by a suggested %s back to the original',
  (kind) => {
    const state = stateFor(
      Array.from({ length: 16 }, (_, index) => ({
        type: 'paragraph',
        attrs: {
          id: 'c' + String(index).padStart(7, '0'),
          author: 'Ann',
          suggestionKind: kind,
          suggestionId: 'a0000005',
        },
        content: [
          {
            type: 'text',
            text: 'Removed text',
            marks: [{ type: kind, attrs: { id: 'a0000005', author: 'Ann' } }],
          },
        ],
      })),
    );
    let hidden: typeof kind | null = kind;
    const textEngine = heldEngine({
      ...stubEngine({ perLine: 1000, blockHeight: 400 }),
      hiddenSuggestion: () => hidden,
    });
    const { projection, drain } = mount({ state, textEngine });
    try {
      const { view } = projection;
      expect(pageCount(view.state.doc)).toBe(1);
      expect(view.state.doc).toMatchObject({ textContent: 'StartEnd' });
      expect(projection.state.doc.eq(state.doc)).toBe(true);
      const caret = positionOf(view.state.doc, 'End') + 1;
      expect(view.state.selection.head).toBe(caret);
      expect(projection.map.toCanonical(caret)).toBe(state.selection.head);
      hidden = null;
      projection.layout();
      expect(pageCount(view.state.doc)).toBeGreaterThan(1);
      expect(view.state.doc).toMatchObject({ textContent: state.doc.textContent });
      expect(view.state.selection.head).toBe(positionOf(view.state.doc, 'End') + 1);
      hidden = kind;
      projection.layout();
      view.dispatch(view.state.tr.insertText('X'));
      drain();
      expect(projection.state.doc).toMatchObject({
        textContent: state.doc.textContent.replace('End', 'EXnd'),
      });
      expect(view.state.doc).toMatchObject({ textContent: 'StartEXnd' });
    } finally {
      projection.destroy();
    }
  },
);

it('DOCE-PAGINATION-11.12 joins deleted breaks and maps text inside the joined paragraph', () => {
  const state = stateFor([
    {
      ...paragraph(' middle'),
      attrs: { suggestionBreak: { id: 'e0000002', author: 'Ann', change: 'delete' } },
    },
  ]);
  const textEngine = heldEngine({
    ...stubEngine({ perLine: 1000, blockHeight: 400 }),
    hiddenSuggestion: () => 'deletion',
  });
  const { projection } = mount({ state, textEngine });
  try {
    const doc = projection.view.state.doc;
    expect(pageCount(doc)).toBe(1);
    expect(projection.map.toCanonical(positionOf(doc, 'middle'))).toBe(
      positionOf(state.doc, 'middle'),
    );
    expect(projection.state.doc.eq(state.doc)).toBe(true);
  } finally {
    projection.destroy();
  }
});

it('DOCE-PAGINATION-11.12 restores a selection inside a block hidden during export', () => {
  const source = stateFor([
    {
      ...paragraph('Removed'),
      attrs: { author: 'Ann', suggestionKind: 'deletion', suggestionId: 'a0000005' },
    },
  ]);
  const at = positionOf(source.doc, 'Removed');
  const state = source.apply(
    source.tr.setSelection(TextSelection.create(source.doc, at + 1, at + 5)),
  );
  let hidden: 'deletion' | null = null;
  const textEngine = heldEngine({
    ...stubEngine({ perLine: 1000, blockHeight: 400 }),
    hiddenSuggestion: () => hidden,
  });
  const { projection } = mount({ state, textEngine });
  try {
    hidden = 'deletion';
    projection.layout();
    expect(projection.view.state.doc).toMatchObject({ textContent: 'StartEnd' });
    hidden = null;
    projection.layout();
    expect(projection.state.selection.eq(state.selection)).toBe(true);
    const { doc, selection } = projection.view.state;
    expect(doc.textBetween(selection.from, selection.to)).toBe('emov');
  } finally {
    projection.destroy();
  }
});
