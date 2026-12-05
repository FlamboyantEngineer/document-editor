// The paragraph sign a suggested break draws, and how the pages and a print read it
// (DOCE-SUGGESTIONS-1.4, DOCE-PAGINATION-11.11, DOCE-PAGINATION-11.12).
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { expectInstance } from '../../test/narrowing.js';
import { readDocumentFile, type StoredNode } from '../model/index.js';
import { insertedTexts, NO_INSERTED } from '../pagination/inserted-texts.js';
import { applySuggestionMarkup } from './print-view.js';
import { createSuggestedBreakSigns } from './suggested-break-marks.js';
import { type BreakChange, breakRecord, joinBreak, setBreak } from './suggested-breaks.js';

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

// A view of "one", "two" and "three", the break before "two" suggested as `change`.
function viewWith(change: BreakChange | null) {
  const doc = readDocumentFile(
    {
      formatVersion: 1,
      sections: [{ name: null, content: [paragraph('one'), paragraph('two'), paragraph('three')] }],
    },
    documentSchema,
  ).doc;
  let state = EditorState.create({ doc, plugins: [createSuggestedBreakSigns()] });
  if (change) {
    const tr = state.tr;
    setBreak(tr, blockStart(state, 'two'), breakRecord(change, 's0000001', 'lin'));
    state = state.apply(tr);
  }
  return new EditorView(document.createElement('div'), { state });
}

// The position before the paragraph holding a text.
function blockStart(state: EditorState, text: string): number {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.isTextblock && node.textContent === text) found = pos;
    return found < 0;
  });
  return found;
}

const paragraphs = (view: EditorView) =>
  [...view.dom.querySelectorAll('p')].map((each) => each.textContent);

describe('the paragraph sign of a suggested break', () => {
  for (const change of ['insert', 'delete'] as const) {
    it(`DOCE-SUGGESTIONS-1.4 draws a ¶ at the end of the block before a break suggested to ${change}`, () => {
      const view = viewWith(change);
      const sign = view.dom.querySelector('.de-suggested-break');
      expect(sign?.textContent).toBe('¶');
      expect(sign?.getAttribute('data-suggestion-break-sign')).toBe(change);
      expect(sign?.getAttribute('data-author')).toBe('lin');
      expect(sign?.getAttribute('aria-hidden')).toBe('true');
      expect(paragraphs(view)).toEqual(['one¶', 'two', 'three']);
      view.destroy();
    });
  }

  it('DOCE-SUGGESTIONS-1.4 keeps the sign after text typed at the end of the block, and drops it once the break is decided', () => {
    const view = viewWith('insert');
    view.dispatch(view.state.tr.insertText(' more', blockStart(view.state, 'two') - 1));
    expect(paragraphs(view)).toEqual(['one more¶', 'two', 'three']);
    const tr = view.state.tr;
    joinBreak(tr, blockStart(view.state, 'two'));
    view.dispatch(tr);
    expect(paragraphs(view)).toEqual(['one moretwo', 'three']);
    expect(view.dom.querySelector('.de-suggested-break')).toBeNull();
    view.destroy();
  });

  it('DOCE-SUGGESTIONS-1.4 draws no sign without a suggested break', () => {
    const view = viewWith(null);
    expect(view.dom.querySelector('.de-suggested-break')).toBeNull();
    view.destroy();
  });

  it('DOCE-PAGINATION-11.11 DOCE-PAGINATION-11.12 lays the sign out as a word of its block only in the markup showing every suggestion', () => {
    const view = viewWith('insert');
    const all = insertedTexts(view.state);
    const [block] = all.byBlock.keys();
    expect(block?.textContent).toBe('one');
    expect(
      all.byBlock.get(block ?? view.state.doc)?.map(({ offset, pieces }) => ({ offset, pieces })),
    ).toEqual([{ offset: 3, pieces: ['¶'] }]);
    expect(insertedTexts(view.state, [], 'deletion')).toBe(NO_INSERTED);
    expect(insertedTexts(view.state, [], 'insertion')).toBe(NO_INSERTED);
    view.destroy();
  });

  it('DOCE-SUGGESTIONS-1.4 prints the sign only in the markup showing every suggestion', () => {
    const view = viewWith('delete');
    for (const markup of ['all', 'final', 'original'] as const) {
      const copy = expectInstance(view.dom.cloneNode(true), Element);
      applySuggestionMarkup(copy, markup);
      expect(copy.querySelector('p')?.textContent).toBe(markup === 'all' ? 'one¶' : 'one');
    }
    view.destroy();
  });
});
