import { EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { node, page, pagesDocument } from '../../test/pages-fixtures.js';
import { positionOf } from '../../test/projection-fixtures.js';
import { createPageKeys } from './page-keys.js';

const paragraph = (text: string) => node('paragraph', null, [documentSchema.text(text)]);
const note = (text: string) =>
  node('footnote_entry', { footnoteId: text }, [documentSchema.text(text)]);
const doc = pagesDocument([
  page([paragraph('First')], { footnotes: [note('One')], footer: [paragraph('Footer')] }),
  page([], { footnotes: [note('Two')] }),
  page([paragraph('Last')], { header: [paragraph('Header')], footnotes: [note('Three')] }),
]);

function editor(at: number) {
  const state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [createPageKeys()],
  });
  return new EditorView(null, { state });
}

const press = (view: EditorView, key: string, init: KeyboardEventInit = {}) =>
  view.someProp('handleKeyDown', (handle) =>
    handle(view, new KeyboardEvent('keydown', { key, ...init })),
  );

describe('DOCE-PAGINATION-7.32 moving past editable footnotes', () => {
  it('skips notes on intervening pages, keeping the anchor when extending back', () => {
    const end = positionOf(doc, 'First') + 5;
    const start = positionOf(doc, 'Last');
    const view = editor(end);
    expect(press(view, 'ArrowRight', { ctrlKey: true })).toBe(true);
    expect(view.state.selection.head).toBe(start);
    expect(press(view, 'ArrowLeft', { shiftKey: true })).toBe(true);
    expect(view.state.selection.anchor).toBe(start);
    expect(view.state.selection.head).toBe(end);
    view.destroy();
  });

  it('stops at the final body and leaves typing in notes and composition alone', () => {
    const end = positionOf(doc, 'Last') + 4;
    const view = editor(end);
    expect(press(view, 'ArrowRight', { isComposing: true })).toBeFalsy();
    const first = editor(positionOf(doc, 'First') + 5);
    expect(press(first, 'ArrowDown', { metaKey: true })).toBeFalsy();
    expect(first.state.selection.head).toBe(positionOf(doc, 'First') + 5);
    first.destroy();
    expect(press(view, 'ArrowRight')).toBe(true);
    expect(view.state.selection.head).toBe(end);
    const at = positionOf(doc, 'One') + 3;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, at)));
    expect(press(view, 'ArrowRight')).toBeFalsy();
    view.destroy();
  });
});
