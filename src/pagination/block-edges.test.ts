import type { Node } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import { node, page, pagesDocument } from '../../test/pages-fixtures.js';
import type { Fields } from '../utils/value-guards.js';
import { createBlockEdges, edgeBlocks } from './block-edges.js';

const text = (value: string) => documentSchema.text(value);
const paragraph = (value: string, attrs: Fields | null = null) =>
  node('paragraph', attrs, [text(value)]);
const item = (...blocks: Node[]) => node('list_item', null, blocks);
const list = (...items: Node[]) => node('bullet_list', null, items);

// Each marked block's text, or its type when it holds blocks, with its edges.
function marked(doc: Node): string[] {
  return edgeBlocks(doc).map(({ node: block, edges }) => {
    const name = block.isTextblock ? block.textContent : block.type.name;
    return `${name}: ${edges}`;
  });
}

const column = (...blocks: Node[]) => node('layout_column', null, blocks);

describe('block edges', () => {
  it("DOCE-PAGINATION-2.2 marks a page's first and last block and the blocks their margins pass through to", () => {
    const doc = pagesDocument([
      page([
        node('blockquote', null, [paragraph('Quoted'), paragraph('Quoted end')]),
        paragraph('Middle'),
        list(item(paragraph('One')), item(paragraph('Two'), list(item(paragraph('Deep'))))),
      ]),
      page([paragraph('Alone')]),
    ]);
    expect(marked(doc)).toEqual([
      'blockquote: start',
      'Quoted: start',
      'bullet_list: end',
      'list_item: end',
      'bullet_list: end',
      'list_item: end',
      'Deep: end',
      'Alone: start end',
    ]);
  });

  it("DOCE-PAGINATION-2.2 DOCE-PAGINATION-4.3 passes a continued item's placeholder at any depth", () => {
    const placeholder = node('paragraph', { continuationPlaceholder: true });
    const nested = (depth: number): Node =>
      depth === 0
        ? list(item(paragraph('Innermost')), item(paragraph('Last')))
        : list(item(placeholder, nested(depth - 1)));
    const doc = pagesDocument([page([nested(4), paragraph('After')])]);
    expect(marked(doc).filter((entry) => entry.endsWith('start'))).toEqual([
      ...Array.from({ length: 4 }, () => ['bullet_list: start', 'list_item: start']).flat(),
      'bullet_list: start',
      'list_item: start',
      'Innermost: start',
    ]);
  });

  it('DOCE-PAGINATION-2.2 marks the block before the page break that ends a page as its last', () => {
    const doc = pagesDocument([
      page([paragraph('First'), list(item(paragraph('Ends'))), node('page_break', null)]),
      page([node('page_break', null)]),
    ]);
    expect(marked(doc)).toEqual([
      'First: start',
      'bullet_list: end',
      'list_item: end',
      'Ends: end',
      'page_break: start end',
    ]);
  });

  it('DOCE-PAGINATION-2.2 stops at a checklist item, whose content keeps its margins', () => {
    const task = node('list_item', { checked: false }, [paragraph('Task')]);
    const doc = pagesDocument([page([list(task), paragraph('After')])]);
    expect(marked(doc)).toEqual(['bullet_list: start', 'list_item: start', 'After: end']);
  });

  it("DOCE-PAGINATION-2.2 marks both edges of every header and footer block and a column's ends", () => {
    const doc = pagesDocument([
      page(
        [
          node('layout_section', null, [
            column(paragraph('Column start'), paragraph('Column middle'), paragraph('Column end')),
            column(paragraph('Other')),
          ]),
        ],
        {
          header: [paragraph('Header'), node('blockquote', null, [paragraph('Quoted header')])],
          footer: [paragraph('Footer')],
        },
      ),
    ]);
    expect(marked(doc)).toEqual([
      'Header: start end',
      'blockquote: start end',
      'Quoted header: start end',
      'layout_section: start end',
      'Column start: start',
      'Column end: end',
      'Other: start end',
      'Footer: start end',
    ]);
  });

  it('DOCE-PAGINATION-2.2 draws the marks on the pages and keeps them while typing', () => {
    const doc = pagesDocument([page([paragraph('First'), paragraph('Last')])]);
    const view = new EditorView(document.createElement('div'), {
      state: EditorState.create({ doc, plugins: [createBlockEdges()] }),
    });
    const edges = () =>
      [...view.dom.querySelectorAll('.pm-page-content > p')].map((block) =>
        block.getAttribute('data-edge'),
      );
    expect(edges()).toEqual(['start', 'end']);
    view.dispatch(view.state.tr.insertText('Typed ', 6));
    expect(edges()).toEqual(['start', 'end']);
    // A new block at the page's end takes the mark from the block before it.
    let at = 0;
    view.state.doc.descendants((block, pos) => {
      if (block.type.name === 'page_content') at = pos + block.nodeSize - 1;
      return !at;
    });
    view.dispatch(view.state.tr.insert(at, paragraph('New last')));
    expect(edges()).toEqual(['start', null, 'end']);
    view.destroy();
  });
});
