import { DOMParser, DOMSerializer, type Node, type Slice } from 'prosemirror-model';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import { isString } from '../../utils/value-guards.js';
import { contentSlice } from '../index.js';
import { copiedSectionSlice } from './page-slice.js';

type Attrs = Record<string, unknown>;
const { nodes } = documentSchema;

function create(name: string, attrs: Attrs | null, content?: Node[] | string): Node {
  const type = nodes[name];
  if (!type) throw new Error(name);
  const children = isString(content) ? [documentSchema.text(content)] : content;
  return type.create(attrs, children);
}

const paragraph = (text: string, attrs: Attrs | null = null) => create('paragraph', attrs, text);

function page(blocks: Node[], chrome: { header?: string; footer?: string } = {}): Node {
  return create('page', null, [
    create('page_header', null, chrome.header ? [paragraph(chrome.header)] : []),
    create('page_content', null, blocks),
    create('page_footnotes', null),
    create('page_footer', null, chrome.footer ? [paragraph(chrome.footer)] : []),
  ]);
}

const paged = (...pages: Node[]) =>
  create('doc', null, [create('page_section', { sectionName: 'Body' }, pages)]);

function positionOf(document: Node, text: string): number {
  let found = -1;
  document.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text?.includes(text)) {
      found = pos + (node.text.indexOf(text) || 0);
    }
    return found < 0;
  });
  if (found < 0) throw new Error(text);
  return found;
}

const typesIn = (slice: Slice) => {
  const names = new Set<string>();
  slice.content.descendants((node) => {
    names.add(node.type.name);
  });
  return [...names];
};

const row = (cell: string, text: string) =>
  create('table_row', null, [create(cell, null, [paragraph(text)])]);

describe('a slice of pages', () => {
  it('DOCE-PAGINATION-7.11 takes a slice that crosses pages as the blocks of their content', () => {
    const document = paged(
      page([paragraph('Alpha'), paragraph('Beta two')], { footer: 'Foot' }),
      page([paragraph('Gamma three'), paragraph('Delta')], { header: 'Head' }),
    );
    const from = positionOf(document, 'two');
    const to = positionOf(document, 'three') - 1;
    const slice = contentSlice(document.slice(from, to));
    expect(typesIn(slice)).toEqual(['paragraph', 'text']);
    expect(slice.content.textBetween(0, slice.content.size, '|')).toBe('two|Gamma');
    expect([slice.openStart, slice.openEnd]).toEqual([1, 1]);
  });

  it('DOCE-PAGINATION-7.11 joins the parts of a block split across the pages of a slice', () => {
    const split = (index: number, text: string) =>
      paragraph(text, { dataId: 'aaaaaaaa', splitPartIndex: index });
    const document = paged(
      page([paragraph('Alpha'), split(0, 'One two ')]),
      page([split(1, 'three four'), paragraph('Omega')]),
    );
    const slice = contentSlice(document.slice(0, document.content.size));
    expect(slice.content.childCount).toBe(3);
    expect(slice.content.textBetween(0, slice.content.size, '|')).toBe(
      'Alpha|One two three four|Omega',
    );
    expect(slice.content.child(1).attrs.splitPartIndex).toBeNull();
    expect([slice.openStart, slice.openEnd]).toEqual([0, 0]);
  });

  it('DOCE-PAGINATION-1.4 keeps a pasted split table header once, which HTML gives no count', () => {
    const part = (index: number, text: string) =>
      create('table_figure', { splitPartIndex: index }, [
        create('table_caption', index ? { continuedText: 'Totals' } : null, index ? [] : 'Totals'),
        create(
          'table',
          { dataId: 't1', splitPartIndex: index, projectedHeaderRows: index || null },
          [row('table_header', 'Name'), row('table_cell', text)],
        ),
      ]);
    const pages = paged(page([part(0, 'One')]), page([part(1, 'Two')]));
    const html = document.createElement('div');
    html.append(DOMSerializer.fromSchema(documentSchema).serializeFragment(pages.content));
    const pasted = DOMParser.fromSchema(documentSchema).parseSlice(html);
    const slice = contentSlice(pasted);
    expect(slice.content.textBetween(0, slice.content.size)).toBe('TotalsNameOneTwo');
  });

  it('DOCE-PAGINATION-7.11 clips a cross-section body copy and keeps loose blocks and nested edges', () => {
    const first = paged(page([paragraph('Start here')], { footer: 'Foot' })).child(0);
    const list = create('bullet_list', null, [create('list_item', null, [paragraph('End here')])]);
    const last = paged(page([list], { header: 'Head' })).child(0);
    const doc = create('doc', null, [first, paragraph('Between'), last]);
    const from = positionOf(doc, 'Start') + 2;
    const to = positionOf(doc, 'End') + 2;
    const part = copiedSectionSlice(doc.slice(from, to, true));
    expect(part.content.textBetween(0, part.content.size, '|')).toBe('art here|Between|En');
    expect(part.content.lastChild?.type.name).toBe('bullet_list');
    expect([part.openStart, part.openEnd]).toEqual([1, 3]);
    // An intentional region endpoint and a closed structural slice keep their ordinary meaning.
    for (const slice of [
      doc.slice(from, positionOf(doc, 'Head') + 1, true),
      doc.slice(0, doc.content.size),
    ]) {
      expect(copiedSectionSlice(slice)).toBe(slice);
    }
  });

  it('DOCE-PAGINATION-7.11 leaves a slice of one page a section as it is', () => {
    const document = paged(page([paragraph('Alpha one'), paragraph('Beta two')]));
    const slice = document.slice(positionOf(document, 'one'), positionOf(document, 'two'), true);
    expect(contentSlice(slice)).toBe(slice);
    const blocks = document.slice(positionOf(document, 'one'), positionOf(document, 'two'), false);
    expect(contentSlice(blocks)).toBe(blocks);
  });
});
