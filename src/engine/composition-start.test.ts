import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { madeUpEnter } from '../../test/made-up-keys.js';
import { readDocumentFile } from '../model/index.js';
import { deleteBeforeComposing, startsComposing } from './composition-start.js';
import { createDocumentEditing } from './document-editing.js';
import { suggestTransaction } from './suggestions.js';

// A suggesting view over one paragraph, `selected` characters selected from its fifth.
function suggestingView(selected: number) {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'One two' }] }],
        },
      ],
    },
    documentSchema,
  ).doc;
  let start = 0;
  doc.descendants((node, pos) => {
    if (!start && node.isTextblock) start = pos + 1;
    return !start;
  });
  const state = EditorState.create({ doc, plugins: createDocumentEditing(documentSchema) });
  const view: EditorView = new EditorView(document.createElement('div'), {
    state: state.apply(
      state.tr.setSelection(TextSelection.create(doc, start + 4, start + 4 + selected)),
    ),
    dispatchTransaction: (tr) => {
      view.updateState(
        view.state.apply(suggestTransaction(tr, view.state, { author: 'ada' }) ?? tr),
      );
    },
  });
  return view;
}

// The paragraph's text, each suggested deletion as `[-text]`.
function read(view: EditorView): string {
  let text = '';
  view.state.doc.descendants((node) => {
    if (!node.isText) return true;
    const deleted = node.marks.some((mark) => mark.type.name === 'deletion');
    text += deleted ? `[-${node.text ?? ''}]` : (node.text ?? '');
    return false;
  });
  return text;
}

const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

describe('composing over a selection', () => {
  it('DOCE-SUGGESTIONS-3.9 tells the keys an input method sends before it composes', () => {
    expect(startsComposing(key({ key: 'Process' }))).toBe(true);
    expect(startsComposing(key({ key: 'Dead' }))).toBe(true);
    expect(startsComposing({ key: 'Unidentified', keyCode: 229 })).toBe(true);
    expect(startsComposing(key({ key: 'a' }))).toBe(false);
    expect(startsComposing(madeUpEnter())).toBe(false);
  });

  it('DOCE-SUGGESTIONS-3.9 suggests deleting the selection first, leaving the caret after it', () => {
    const view = suggestingView(3);
    deleteBeforeComposing(view, key({ key: 'Process' }));
    expect(read(view)).toBe('One [-two]');
    expect(view.state.selection.empty).toBe(true);
    expect(view.state.selection.from).toBe(view.state.doc.resolve(view.state.selection.from).end());
    view.destroy();
  });

  it('DOCE-SUGGESTIONS-3.9 leaves other keys and a caret alone', () => {
    const typed = suggestingView(3);
    deleteBeforeComposing(typed, key({ key: 'x' }));
    expect(read(typed)).toBe('One two');
    typed.destroy();
    const caret = suggestingView(0);
    deleteBeforeComposing(caret, key({ key: 'Process' }));
    expect(read(caret)).toBe('One two');
    caret.destroy();
  });
});
