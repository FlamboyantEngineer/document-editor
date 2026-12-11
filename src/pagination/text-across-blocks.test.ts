// Text typed or inserted over a selection that runs from one block into another on the pages
// (DOCE-EDITING-2.16): where a block the selection reaches is split across pages, the text goes to
// the canonical state, where the block stands whole, so it arrives as it would on one page.

import { EditorState, TextSelection } from 'prosemirror-state';
import { CellSelection } from 'prosemirror-tables';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema } from '../../test/document-markup.js';
import tableSimple from '../../test/fixtures/documents/table-simple.json' with { type: 'json' };
import { expectPresent } from '../../test/narrowing.js';
import { heldEngine } from '../../test/pages-fixtures.js';
import { mount, positionOf } from '../../test/projection-fixtures.js';
import { insertTypedText } from '../components/document-editor/typed-text.js';
import { BASE_TEMPLATE, readDocumentFile } from '../model/index.js';
import { createPagesTextEngine } from './text-engine.js';

beforeEach(() => {
  installFakeCanvas();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const item = (text: string) => ({ type: 'list_item', content: [paragraph(text)] });

const ITEMS = Array.from({ length: 30 }, (_, index) => `Item ${String(index)}`);

// Two paragraphs, then a list of thirty-one items, which pages 80 pixels tall split after its first.
function withList(): EditorState {
  const { doc } = readDocumentFile(
    {
      formatVersion: 1,
      sections: [
        {
          content: [
            paragraph('Alpha one'),
            paragraph('Beta two'),
            {
              type: 'bullet_list',
              content: ['Gamma three', ...ITEMS].map(item),
            },
          ],
        },
      ],
    },
    documentSchema,
  );
  return EditorState.create({ doc });
}

// A key's typed text, or text inserted in one piece, as the browser announces it.
const typing = (data: string) =>
  new InputEvent('beforeinput', { inputType: 'insertText', data, cancelable: true });

describe('text over a selection into a split block', () => {
  it('DOCE-EDITING-2.16 types over a selection that ends in the first part of a split list', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: withList(),
      pageHeight: 80,
    });
    drain();
    const { view } = projection;
    const doc = view.state.doc;
    const parts: number[] = [];
    doc.descendants((node) => {
      if (node.type.name === 'bullet_list') parts.push(node.childCount);
      return !node.isTextblock;
    });
    // The list stands on more than one page, its first part holding one item, in which the selection
    // below ends.
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]).toBe(1);
    const from = positionOf(doc, 'two');
    const to = positionOf(doc, 'three');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, from, to)));
    expect(insertTypedText(view, typing('XY'))).toBe(true);
    const texts: string[] = [];
    projection.state.doc.descendants((node) => {
      if (node.isTextblock) texts.push(node.textContent);
      return !node.isTextblock;
    });
    expect(texts).toEqual(['Alpha one', 'Beta XYthree', ...ITEMS]);
    expect(projection.state.selection.from).toBe(positionOf(projection.state.doc, 'three'));
    engine.destroy();
  });
});

describe('text over a selection of cells', () => {
  it('DOCE-EDITING-2.16 writes typed text once over the selected cells', () => {
    const [, table] = tableSimple.sections[0]?.content ?? [];
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [{ content: [paragraph('Lead text'), expectPresent(table)] }],
      },
      documentSchema,
    );
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const { projection, drain } = mount({
      textEngine: heldEngine(engine),
      state: EditorState.create({ doc }),
      pageHeight: 400,
    });
    drain();
    const { view } = projection;
    const headers: number[] = [];
    view.state.doc.descendants((node, pos) => {
      if (node.type.name === 'table_header') headers.push(pos);
      return true;
    });
    const [first, second] = headers;
    if (first === undefined || second === undefined)
      throw new Error('the table holds no header cells');
    view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, first, second)));
    expect(insertTypedText(view, typing('Q'))).toBe(true);
    const cells: string[] = [];
    projection.state.doc.descendants((node) => {
      if (node.type.name === 'table_header') cells.push(node.textContent);
      return true;
    });
    // The selected cells are emptied and the text written once, never once per cell.
    expect(cells.slice(0, 2).toSorted()).toEqual(['', 'Q']);
    expect(cells[2]).toBe('Notes');
    engine.destroy();
  });
});
