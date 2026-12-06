import { EditorState, TextSelection } from 'prosemirror-state';
import { describe, expect, it } from 'vitest';
import { parseMarkup } from '../../../test/document-markup.js';
import { documentWithRegions } from '../../../test/pages-fixtures.js';
import { setTextblockType } from '../../engine/block-type.js';
import { createSectionTextSelection } from '../../engine/section-text-selection.js';
import { listDocumentRegions } from '../../model/index.js';
import { blockStyle } from './block-styles.js';

const selected = (markup: string, from: number, to: number) => {
  const doc = parseMarkup(markup);
  return EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
};

describe('the text style shown', () => {
  it('DOCE-EDITOR-4.1 reads a common heading style across bodies with paragraph headers and footers', () => {
    const doc = documentWithRegions('First', 'Last');
    const [first, last] = listDocumentRegions(doc, new Set(['content']));
    if (!first || !last) throw new Error('Missing body');
    const selection = createSectionTextSelection(
      doc.resolve(first.pos + 3),
      doc.resolve(last.pos + 4),
    );
    const heading = doc.type.schema.nodes.heading;
    if (!selection || !heading) throw new Error('Missing selection or heading');
    let state = EditorState.create({ doc, selection });
    setTextblockType(heading, { level: 2 })(state, (tr) => {
      state = state.apply(tr);
    });
    expect(blockStyle(state)).toBe('heading-2');
  });

  it('DOCE-EDITOR-4.1 shows the style every selected block shares, and none for a mix', () => {
    // Two second-level headings: "One" at 1 to 4, "Two" at 6 to 9.
    expect(blockStyle(selected('<h2>One</h2><h2>Two</h2>', 2, 8))).toBe('heading-2');
    expect(blockStyle(selected('<h2>One</h2><p>Two</p>', 2, 8))).toBeNull();
    expect(blockStyle(selected('<p>One</p><p>Two</p>', 2, 8))).toBe('paragraph');
  });
});
