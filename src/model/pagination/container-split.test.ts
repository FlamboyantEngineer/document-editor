import { Fragment, type Node } from 'prosemirror-model';
import { TableMap } from 'prosemirror-tables';
import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import type { Fields } from '../../utils/value-guards.js';
import {
  type ChildLayout,
  createDocumentSchema,
  createLayoutRules,
  joinFragments,
  LAYOUT_RULES,
  type LayoutBlock,
  layoutNextPage,
  layoutPages,
  readDocumentFile,
  splitContainer,
  type SplitContext,
  splitLayoutSection,
  splitList,
  splitListItem,
  splitTableWith,
  type TextMeasurement,
  writeStoredContent,
} from '../index.js';
import { firstRowColumnWidths } from '../schema/object-layout.js';
import { splitTableFigureWith } from './table-split.js';

const context: SplitContext = {
  pageHeight: 100,
  remainingHeight: 100,
  rules: LAYOUT_RULES,
  context: null,
};

const node = (name: string, attrs: Fields | null, content: Node[] = []) =>
  documentSchema.node(name, attrs, content);
const paragraph = (text: string, attrs: Fields | null = null) =>
  node('paragraph', attrs, [documentSchema.text(text)]);
const item = (id: string, children: Node[]) => node('list_item', { dataId: id }, children);
const rows = (count: number, height: number, from = 0): ChildLayout[] =>
  Array.from({ length: count }, (_, index) => ({
    top: from + index * height,
    bottom: from + (index + 1) * height,
  }));

function measured(block: Node, height: number, children: ChildLayout[]): LayoutBlock {
  return {
    node: block,
    height,
    marginTop: 0,
    marginBottom: 0,
    measurement: { kind: 'container' as const, children },
  };
}

// Two words to a ten-pixel line, as in the text split tests.
const lines = (offset = 0): TextMeasurement => ({
  kind: 'text',
  offset,
  measure: (from, to) => {
    const count = Math.max(1, Math.ceil((to - from) / 8));
    return { height: count * 10, lines: count };
  },
});
const words = (count: number) =>
  Array.from({ length: count }, (_, index) => `w${String(index).padStart(2, '0')}`).join(' ');

// The list cites footnotes that take about half of a 98-pixel page: 48 pixels fit, one line of
// the second item's two.
const pageHeight = (blocks: readonly LayoutBlock[]) =>
  blocks.some((each) => each.node.type.name === 'bullet_list') ? 48 : 98;

describe('container splits', () => {
  it('DOCE-PAGINATION-4.1 splits a list between items, the second part numbering on', () => {
    const list = node('ordered_list', { dataId: 'l1', order: 1 }, [
      item('i1', [paragraph('One')]),
      item('i2', [paragraph('Two')]),
      item('i3', [paragraph('Three')]),
      item('i4', [paragraph('Four')]),
    ]);
    const split = splitList(measured(list, 80, rows(4, 20)), 50, context);
    expect(split?.head).toMatchObject({ height: 40 });
    expect(split?.head.node.childCount).toBe(2);
    expect(split?.tail[0]).toMatchObject({ height: 40, breakBefore: true });
    expect(split?.tail[0]?.node.attrs).toMatchObject({ order: 3, splitPartIndex: 1 });
    expect(split?.tail[0]?.measurement).toEqual({
      kind: 'container',
      children: rows(2, 20),
      overhead: 0,
    });
    expect(splitList(measured(list, 80, rows(4, 20)), 90, context)).toBeNull();
  });

  it('DOCE-PAGINATION-4.2 splits a list through the item and paragraph that cross the page foot', () => {
    const text = words(10);
    const list = node('bullet_list', { dataId: 'l1' }, [
      item('i1', [paragraph('One')]),
      item('i2', [paragraph(text, { dataId: 'p2' })]),
    ]);
    const itemMeasurement = {
      kind: 'container' as const,
      children: [{ top: 0, bottom: 50, measurement: lines() }],
    };
    const block = measured(list, 70, [
      { top: 0, bottom: 20 },
      { top: 20, bottom: 70, measurement: itemMeasurement },
    ]);
    const split = splitList(block, 52, context);
    const tail = split?.tail[0];
    expect(split?.head.height).toBe(40);
    expect(split?.head.node.lastChild?.textContent).toBe('w00 w01 w02 w03 ');
    expect(tail?.height).toBe(30);
    expect(tail?.node.firstChild?.attrs).toMatchObject({
      orphanedListContinuation: true,
      splitPartIndex: 1,
    });
    const [joined] = joinFragments(
      [split?.head.node, tail?.node].filter((part): part is Node => Boolean(part)),
    );
    expect(joined?.textContent).toBe(`One${text}`);
  });

  it('DOCE-PAGINATION-4.2 DOCE-PAGINATION-2.6 moves a two-line item whole past a page its footnotes leave one line', () => {
    const list = node('bullet_list', { dataId: 'l1' }, [
      item('i1', [paragraph('One')]),
      item('i2', [paragraph(words(4), { dataId: 'p2' })]),
    ]);
    const itemMeasurement = {
      kind: 'container' as const,
      children: [{ top: 0, bottom: 20, measurement: lines() }],
    };
    const block = measured(list, 50, [
      { top: 0, bottom: 30 },
      { top: 30, bottom: 50, measurement: itemMeasurement },
    ]);
    const queue = [block];
    const page = layoutNextPage(queue, 0, { pageHeight, rules: LAYOUT_RULES });
    expect(page.map((each) => each.node.childCount)).toEqual([1]);
    expect(page[0]?.height).toBe(30);
    expect(queue).toHaveLength(1);
    expect(queue[0]?.node.childCount).toBe(1);
    expect(queue[0]?.node.firstChild?.textContent).toBe(words(4));
  });

  it('DOCE-PAGINATION-4.3 opens a list item continuation that starts with another block with an empty paragraph', () => {
    const nested = node('bullet_list', null, [item('n1', [paragraph('Nested')])]);
    const listItem = item('i1', [paragraph('Lead'), nested]);
    const split = splitListItem(
      measured(listItem, 60, [
        { top: 0, bottom: 20 },
        { top: 20, bottom: 60 },
      ]),
      30,
      context,
    );
    const tail = split?.tail[0]?.node;
    expect(tail?.firstChild).toMatchObject({ type: { name: 'paragraph' } });
    expect(tail?.firstChild?.content.size).toBe(0);
    expect(tail?.attrs.orphanedListContinuation).toBe(true);
    const [joined] = joinFragments(
      [split?.head.node, tail].filter((part): part is Node => Boolean(part)),
    );
    expect(joined?.childCount).toBe(2);
  });

  it.each(['at the end', 'before more text'])(
    'DOCE-PAGINATION-4.3 fits a figure %s in a continued item',
    (position) => {
      const more = position === 'before more text';
      const figure = node('figure', { dataId: 'f', width: 200, height: 180, src: 'image.png' }, [
        node('figure_caption', null),
      ]);
      const children = [paragraph('Lead'), figure];
      const sizes = [
        { top: 0, bottom: 20 },
        { top: 20, bottom: 200 },
      ];
      if (more) {
        children.push(paragraph('After'));
        sizes.push({ top: 200, bottom: 220 });
      }
      const list = node('ordered_list', { order: 7 }, [
        item('first', children),
        item('second', [paragraph('Next')]),
      ]);
      const height = more ? 220 : 200;
      const first = {
        top: 0,
        bottom: height,
        measurement: { kind: 'container' as const, children: sizes },
      };
      const block = measured(list, height + 20, [first, ...rows(1, 20, height)]);
      const sheets = layoutPages([block], { pageHeight: 100 }).flat();
      expect(sheets.map((part) => part.height)).toEqual([20, 100, more ? 40 : 20]);
      expect(sheets.map((part) => part.node.attrs)).toMatchObject([
        { order: 7 },
        { order: 7 },
        { order: more ? 7 : 8 },
      ]);
      expect(sheets[1]?.fittedFigures).toEqual([{ id: 'f', height: 100 }]);
      expect(joinFragments(sheets.map((part) => part.node))[0]?.eq(list)).toBe(true);
    },
  );

  it('DOCE-PAGINATION-4.3 splits a continued item whose heading and lead exceed an empty sheet', () => {
    const heading = node('heading', { level: 1 }, [documentSchema.text('Heading')]);
    const entry = item('entry', [paragraph('Before'), heading, paragraph('After')]);
    const list = node('bullet_list', null, [entry]);
    const measuredItem = measured(entry, 210, [
      { top: 0, bottom: 90 },
      { top: 90, bottom: 130 },
      { top: 130, bottom: 210 },
    ]);
    const block = measured(list, 210, [
      { top: 0, bottom: 210, measurement: measuredItem.measurement },
    ]);
    const sheets = layoutPages([block], { pageHeight: 100 }).flat();
    expect(sheets.map((part) => part.node.textContent)).toEqual(['Before', 'Heading', 'After']);
    expect(joinFragments(sheets.map((part) => part.node))[0]?.eq(list)).toBe(true);
  });

  it('DOCE-PAGINATION-4.4 splits a quote between its blocks', () => {
    const quote = node('blockquote', { dataId: 'q1' }, [
      paragraph('A'),
      paragraph('B'),
      paragraph('C'),
    ]);
    const split = splitContainer(measured(quote, 64, rows(3, 20, 2)), 45, context);
    expect(split?.head.node.childCount).toBe(2);
    expect(split?.head.height).toBe(42);
    expect(split?.tail[0]).toMatchObject({ height: 22 });
  });

  it('DOCE-PAGINATION-4.5 splits a table between body rows, repeating its header rows when asked', () => {
    const row = (cell: string, text: string) =>
      node('table_row', null, [node(cell, null, [paragraph(text)])]);
    const table = node('table', { dataId: 't1' }, [
      row('table_header', 'Name'),
      row('table_cell', 'One'),
      row('table_cell', 'Two'),
      row('table_cell', 'Three'),
    ]);
    const layouts = [{ top: 0, bottom: 10 }, ...rows(3, 20, 10)];
    const repeated = splitTableWith(true)(measured(table, 75, layouts), 40);
    expect(repeated?.head).toMatchObject({ height: 35 });
    expect(repeated?.tail[0]?.node.textContent).toBe('NameTwoThree');
    expect(repeated?.tail[0]?.height).toBe(55);
    const plain = splitTableWith(false)(measured(table, 75, layouts), 40);
    expect(plain?.tail[0]?.node.textContent).toBe('TwoThree');
    expect(plain?.tail[0]?.height).toBe(45);
    const short = node('table', null, [row('table_header', 'Name'), row('table_cell', 'One')]);
    expect(splitTableWith(true)(measured(short, 35, layouts.slice(0, 2)), 20)).toBeNull();
    expect(createLayoutRules({ repeatTableHeader: false }).table?.split).toBeTypeOf('function');
  });

  it.each([false, true])(
    'DOCE-PAGINATION-1.4 keeps an equal authored row when a bare table splits with repeatHeader=%s',
    (repeatHeader) => {
      const schema = createDocumentSchema({
        extensions: [
          {
            name: 'bare-table-blocks',
            refineNode: (name, spec) => (name === 'table' ? { ...spec, group: 'block' } : spec),
          },
        ],
      });
      const row = (cell: string, text: string) =>
        schema.node('table_row', null, [
          schema.node(cell, null, [schema.node('paragraph', null, [schema.text(text)])]),
        ]);
      const header = row('table_header', 'Name');
      const authored = row('table_header', 'Name');
      expect(header).not.toBe(authored);
      expect(header.eq(authored)).toBe(true);
      const table = schema.node('table', null, [
        header,
        row('table_cell', 'One'),
        authored,
        row('table_cell', 'Two'),
      ]);
      const split = splitTableWith(repeatHeader)(measured(table, 40, rows(4, 10)), 20);
      const tail = split?.tail[0]?.node;
      if (!split || !tail) throw new Error('Expected two table fragments');
      // Carry the provenance through reconstructed ProseMirror nodes.
      const restored = [split.head.node, tail].map((part) => schema.nodeFromJSON(part.toJSON()));
      expect(restored[1]?.textContent).toBe(repeatHeader ? 'NameNameTwo' : 'NameTwo');
      const [joined] = joinFragments(restored);
      expect(joined?.eq(table)).toBe(true);
      if (repeatHeader) {
        const legacy = restored.map((part) =>
          part.type.create({ ...part.attrs, projectedHeaderRows: null }, part.content),
        );
        expect(joinFragments(legacy)[0]?.eq(table)).toBe(true);
      }
    },
  );

  it('DOCE-PAGINATION-4.5 sets a body row taller than a page alone on its page and goes on with the rest', () => {
    const row = (text: string) =>
      node('table_row', null, [node('table_cell', null, [paragraph(text)])]);
    const table = node('table', { dataId: 't2' }, [row('Tall'), row('Two'), row('Three')]);
    const layouts = [
      { top: 0, bottom: 150 },
      { top: 150, bottom: 170 },
      { top: 170, bottom: 190 },
    ];
    const queue = [measured(table, 191, layouts)];
    const first = layoutNextPage(queue, 0, { pageHeight: 100, rules: LAYOUT_RULES });
    // The tall row overflows its page alone; the rows after it start the next page.
    expect(first.map((block) => block.node.textContent)).toEqual(['Tall']);
    expect(queue.map((block) => block.node.textContent)).toEqual(['TwoThree']);
    // Below other blocks it moves to a page of its own first.
    const below = [measured(paragraph('Before'), 30, []), measured(table, 191, layouts)];
    const page = layoutNextPage(below, 0, { pageHeight: 100, rules: LAYOUT_RULES });
    expect(page.map((block) => block.node.textContent)).toEqual(['Before']);
  });

  it('DOCE-PAGINATION-4.5 keeps the continuation grid when a header cell spans into the body', () => {
    const cell = (text: string, type = 'table_cell', rowspan = 1) =>
      node(type, { rowspan, colwidth: text === 'A' ? [100] : null }, [paragraph(text)]);
    const row = (...cells: Node[]) => node('table_row', null, cells);
    const table = node('table', { dataId: 't1' }, [
      row(cell('A', 'table_header', 2), cell('B', 'table_header')),
      row(cell('C')),
      row(cell('D', 'table_header'), cell('E', 'table_header')),
      row(cell('F'), cell('G')),
    ]);
    const figure = node('table_figure', { dataId: 'figure1' }, [
      node('table_caption', null, [documentSchema.text('Spanning table')]),
      table,
    ]);
    const block = {
      ...measured(figure, 92, rows(4, 20)),
      measurement: { kind: 'container' as const, children: rows(4, 20), caption: 12 },
    };
    const split = splitTableFigureWith(true)(block, 52);
    const head = split?.head.node;
    const tail = split?.tail[0]?.node;
    if (!head?.lastChild || !tail?.lastChild) throw new Error('Expected two table fragments');
    expect(TableMap.get(head.lastChild)).toMatchObject({ width: 2, height: 2, problems: null });
    expect(TableMap.get(tail.lastChild)).toMatchObject({ width: 2, height: 2, problems: null });
    expect(tail.textBetween(0, tail.content.size)).toBe('DEFG');
    expect(tail.firstChild?.attrs.continuedText).toBeNull();
    expect(split?.tail[0]?.height).toBe(40);
    const again = split?.tail[0] ? splitTableFigureWith(true)(split.tail[0], 20) : null;
    expect(again?.head.height).toBe(20);
    expect(again?.tail[0]?.height).toBe(20);
    expect(again?.tail[0]?.node.firstChild?.attrs.continuedText).toBeNull();
    const remeasured = splitTableWith(true)(measured(tail.lastChild, 40, rows(2, 20)), 20);
    expect(remeasured?.head.node.textContent).toBe('DE');
    expect(remeasured?.tail[0]?.node.textContent).toBe('FG');
    expect(firstRowColumnWidths(tail.lastChild)).toEqual([100, 0]);
    expect(tail.lastChild.firstChild?.firstChild?.attrs.colwidth).toBeNull();
    const [stored] = writeStoredContent(Fragment.from(tail));
    if (!stored) throw new Error('Expected a stored table');
    for (const [attribute, value] of [
      ['projectedColumnWidths', [2, 2]],
      ['projectedHeaderRows', 0],
    ] as const) {
      expect(stored.attrs).not.toHaveProperty(attribute);
      const supplied = { ...stored, attrs: { ...stored.attrs, [attribute]: value } };
      expect(() =>
        readDocumentFile({ formatVersion: 1, sections: [{ content: [supplied] }] }, documentSchema),
      ).toThrow(attribute);
    }
    expect(joinFragments([head, tail])[0]?.eq(figure)).toBe(true);
  });

  it('DOCE-PAGINATION-4.5 splits a table with its caption, a later part repeating its text, and joins it back', () => {
    const row = (cell: string, text: string) =>
      node('table_row', null, [node(cell, null, [paragraph(text)])]);
    const caption = node('table_caption', { dataId: 'c1' }, [documentSchema.text('Totals')]);
    const table = node('table', { dataId: 't1' }, [
      row('table_header', 'Name'),
      row('table_cell', 'One'),
      row('table_cell', 'Two'),
      row('table_cell', 'Three'),
    ]);
    const figure = node('table_figure', null, [caption, table]);
    const layouts = [{ top: 0, bottom: 10 }, ...rows(3, 20, 10)];
    for (const repeat of [true, false]) {
      const split = splitTableFigureWith(repeat)(measured(figure, 75, layouts), 40);
      const head = split?.head.node;
      const tail = split?.tail[0]?.node;
      expect([head?.attrs.splitPartIndex, tail?.attrs.splitPartIndex]).toEqual([0, 1]);
      expect(head?.firstChild).toBe(caption);
      expect(head?.lastChild?.attrs.splitPartIndex).toBe(0);
      expect(tail?.firstChild?.attrs).toMatchObject({
        continuedText: repeat ? 'Totals' : null,
        dataId: null,
      });
      expect(tail?.firstChild?.content.size).toBe(0);
      expect(tail?.lastChild?.textContent).toBe(repeat ? 'NameTwoThree' : 'TwoThree');
      const [joined] = joinFragments([head, tail].filter((part): part is Node => Boolean(part)));
      expect(joined?.eq(figure)).toBe(true);
      const again = split?.tail[0];
      const last = again ? splitTableFigureWith(repeat)(again, 40)?.tail[0]?.node : undefined;
      expect(last?.firstChild?.attrs.continuedText).toBe(repeat ? 'Totals' : null);
    }
    expect(createLayoutRules().table_figure?.split).toBeTypeOf('function');
  });

  it('DOCE-PAGINATION-4.5 takes no caption height in a later part that opens with a body row', () => {
    const row = (cell: string, text: string) =>
      node('table_row', null, [node(cell, null, [paragraph(text)])]);
    const caption = node('table_caption', { dataId: 'c1' }, [documentSchema.text('Totals')]);
    const table = node('table', { dataId: 't1' }, [
      row('table_header', 'Name'),
      row('table_cell', 'One'),
      row('table_cell', 'Two'),
      row('table_cell', 'Three'),
    ]);
    const figure = node('table_figure', null, [caption, table]);
    // A 12px caption above 70px of rows, with 5px of borders.
    const layouts = [{ top: 0, bottom: 10 }, ...rows(3, 20, 10)];
    const block = {
      ...measured(figure, 87, layouts),
      measurement: { kind: 'container' as const, children: layouts, caption: 12 },
    };
    // The part repeating its header rows shows the caption; one opening with a body row does not.
    expect(splitTableFigureWith(true)(block, 52)?.tail[0]?.height).toBe(17 + 10 + 40);
    const plain = splitTableFigureWith(false)(block, 52);
    expect(plain?.head.height).toBe(17 + 30);
    expect(plain?.tail[0]?.height).toBe(5 + 40);
    // Split again, the part keeps no caption height.
    const again = plain?.tail[0] ? splitTableFigureWith(false)(plain.tail[0], 30) : null;
    expect(again?.head.height).toBe(5 + 20);
    expect(again?.tail[0]?.height).toBe(5 + 20);
  });

  it("DOCE-PAGINATION-11.2 takes a later part's taller caption, with the continued suffix, in its height", () => {
    const row = (cell: string, text: string) =>
      node('table_row', null, [node(cell, null, [paragraph(text)])]);
    const caption = node('table_caption', null, [documentSchema.text('Totals')]);
    const table = node('table', null, [
      row('table_header', 'Name'),
      row('table_cell', 'One'),
      row('table_cell', 'Two'),
      row('table_cell', 'Three'),
    ]);
    const figure = node('table_figure', null, [caption, table]);
    const layouts = [{ top: 0, bottom: 10 }, ...rows(3, 20, 10)];
    // A 12px caption, whose later part's copy wraps to 20px more.
    const block = {
      ...measured(figure, 87, layouts),
      measurement: {
        kind: 'container' as const,
        children: layouts,
        caption: 12,
        continuedCaption: 20,
      },
    };
    const split = splitTableFigureWith(true)(block, 52);
    expect(split?.head.height).toBe(17 + 30);
    expect(split?.tail[0]?.height).toBe(17 + 20 + 10 + 40);
    // Its own later part has the same caption: it takes no more.
    const again = split?.tail[0] ? splitTableFigureWith(true)(split.tail[0], 70) : null;
    expect(again?.tail[0]?.height).toBe(17 + 20 + 10 + 20);
    // A later part that opens with a body row shows no caption, so none of it.
    expect(splitTableFigureWith(false)(block, 52)?.tail[0]?.height).toBe(5 + 40);
  });

  it('DOCE-PAGINATION-4.5 splits a table only between rows no cell spans', () => {
    const cell = (text: string, rowspan = 1) => node('table_cell', { rowspan }, [paragraph(text)]);
    const table = node('table', { dataId: 't1' }, [
      node('table_row', null, [cell('A'), cell('B')]),
      node('table_row', null, [cell('C', 2), cell('D')]),
      node('table_row', null, [cell('E')]),
      node('table_row', null, [cell('F'), cell('G')]),
    ]);
    // Rows two and three share a cell: the page ending after row two splits after row one.
    const split = splitTableWith(false)(measured(table, 80, rows(4, 20)), 45);
    expect(split?.head.node.textContent).toBe('AB');
    expect(split?.tail[0]?.node.textContent).toBe('CDEFG');
    // A cell spanning every body row leaves no place to split.
    const spanning = node('table', null, [
      node('table_row', null, [cell('A', 3), cell('B')]),
      node('table_row', null, [cell('C')]),
      node('table_row', null, [cell('D')]),
    ]);
    expect(splitTableWith(false)(measured(spanning, 60, rows(3, 20)), 45)).toBeNull();
  });

  it.each([28, 58])(
    'DOCE-PAGINATION-2.1 DOCE-PAGINATION-4.5 lays out a nested table with %spx rows after a paragraph',
    (rowHeight) => {
      const table = node(
        'table',
        null,
        ['One', 'Two', 'Three'].map((text) =>
          node('table_row', null, [node('table_cell', null, [paragraph(text)])]),
        ),
      );
      const figure = node('table_figure', null, [node('table_caption', null), table]);
      const quote = node('blockquote', null, [paragraph('Lead'), figure]);
      const block = measured(quote, 30 + 3 * rowHeight, [
        { top: 0, bottom: 30 },
        {
          top: 30,
          bottom: 30 + 3 * rowHeight,
          measurement: { kind: 'container' as const, children: rows(3, rowHeight) },
        },
      ]);
      const pages = layoutPages([block], { pageHeight: 52 });

      expect(pages.map((page) => page.map((part) => part.node.textContent))).toEqual([
        ['Lead'],
        ['One'],
        ['Two'],
        ['Three'],
      ]);
      expect(pages.map((page) => page.map((part) => part.height))).toEqual([
        [30],
        [rowHeight],
        [rowHeight],
        [rowHeight],
      ]);
      expect(joinFragments(pages.flat().map((part) => part.node))[0]?.eq(quote)).toBe(true);
    },
  );
});

const columnLayout = (count: number) => ({
  top: 0,
  bottom: count * 20 + 10,
  measurement: { kind: 'container' as const, children: rows(count, 20), overhead: 10 },
});

const parts = (split: ReturnType<typeof splitContainer>) =>
  [split?.head.node, ...(split?.tail.map((part) => part.node) ?? [])].filter((part): part is Node =>
    Boolean(part),
  );

const column = (id: string, children: Node[]) => node('layout_column', { dataId: id }, children);

describe('script block and layout section splits', () => {
  it('DOCE-PAGINATION-4.6 DOCE-PAGINATION-1.8 splits a script block’s output between and through its blocks, and joins it back', () => {
    const text = words(10);
    const script = node('script_block', { dataId: 's1', script: 'report()' }, [
      paragraph('Lead', { dataId: 'p1' }),
      paragraph(text, { dataId: 'p2' }),
    ]);
    const block = {
      ...measured(script, 74, [
        { top: 0, bottom: 20 },
        { top: 20, bottom: 70, measurement: lines() },
      ]),
      measurement: {
        kind: 'container' as const,
        children: [
          { top: 0, bottom: 20 },
          { top: 20, bottom: 70, measurement: lines() },
        ],
        overhead: 4,
      },
    };
    const through = LAYOUT_RULES.script_block?.split?.(block, 46, context) ?? null;
    expect(through?.head.height).toBe(44);
    expect(through?.head.node.lastChild?.textContent).toBe('w00 w01 w02 w03 ');
    expect(through?.tail[0]).toMatchObject({ height: 34, breakBefore: true });
    expect(through?.tail[0]?.node.attrs).toMatchObject({ script: 'report()', splitPartIndex: 1 });
    const [joined] = joinFragments(parts(through));
    expect(joined?.eq(script)).toBe(true);
    const between = splitContainer(block, 30, context);
    expect(between?.head.node.childCount).toBe(1);
    expect(joinFragments(parts(between))[0]?.eq(script)).toBe(true);
    expect(LAYOUT_RULES.script_block?.keepsWithHeading).toBe(true);
  });

  it('DOCE-PAGINATION-4.7 DOCE-PAGINATION-1.8 splits a layout section by splitting every column at one height', () => {
    const section = node('layout_section', { dataId: 'ls1', preset: 'halves' }, [
      column('c1', [paragraph('A', { dataId: 'a' }), paragraph('B', { dataId: 'b' })]),
      column('c2', [
        paragraph('C', { dataId: 'c' }),
        paragraph('D', { dataId: 'd' }),
        paragraph('E', { dataId: 'e' }),
        paragraph('F', { dataId: 'f' }),
      ]),
    ]);
    const block = measured(section, 90, [columnLayout(2), columnLayout(4)]);
    const split = splitLayoutSection(block, 55, context);
    const tail = split?.tail[0];
    expect(split?.head.node.child(0).childCount).toBe(2);
    expect(split?.head.node.child(1).textContent).toBe('CD');
    expect(split?.head.height).toBe(50);
    expect(tail).toMatchObject({ height: 50, breakBefore: true });
    expect(tail?.node.attrs).toMatchObject({ preset: 'halves', splitPartIndex: 1 });
    expect(tail?.node.child(0).textContent).toBe('');
    expect(tail?.node.child(1).textContent).toBe('EF');
    expect(joinFragments(parts(split))[0]?.eq(section)).toBe(true);
    expect(splitLayoutSection(block, 15, context)).toBeNull();
    expect(LAYOUT_RULES.layout_section?.keepsWithHeading).toBe(true);
  });

  it('DOCE-PAGINATION-4.7 DOCE-PAGINATION-1.8 splits a layout column through a paragraph and joins it back', () => {
    const text = words(10);
    const section = node('layout_section', { dataId: 'ls1' }, [
      column('c1', [paragraph(text, { dataId: 'p1' })]),
      column('c2', [paragraph('Side', { dataId: 'p2' })]),
    ]);
    const block = measured(section, 50, [
      {
        top: 0,
        bottom: 50,
        measurement: {
          kind: 'container' as const,
          children: [{ top: 0, bottom: 50, measurement: lines() }],
        },
      },
      { top: 0, bottom: 20, measurement: { kind: 'container' as const, children: rows(1, 20) } },
    ]);
    const split = splitLayoutSection(block, 32, context);
    expect(split?.head.node.child(0).textContent).toBe('w00 w01 w02 w03 w04 w05 ');
    expect(split?.head.node.child(1).textContent).toBe('Side');
    expect(joinFragments(parts(split))[0]?.eq(section)).toBe(true);
  });

  it('DOCE-PAGINATION-4.7 places a column ending with a manual break beside the first split part', () => {
    const section = node('layout_section', null, [
      column('left', [paragraph('A'), node('page_break', null)]),
      column('right', [paragraph('B'), paragraph('C')]),
    ]);
    // The marker sits below the paragraph's margin, which the column already counts in its overhead.
    const left = {
      top: 0,
      bottom: 190,
      measurement: {
        kind: 'container' as const,
        overhead: 20,
        children: [
          { top: 0, bottom: 80 },
          { top: 90, bottom: 90 },
        ],
      },
    };
    const right = {
      top: 0,
      bottom: 190,
      measurement: { kind: 'container' as const, overhead: 10, children: rows(2, 90) },
    };
    const block = measured(section, 190, [left, right]);
    const sheets = layoutPages([block], { pageHeight: 100 }).flat();
    expect(sheets.map((part) => part.node.textContent)).toEqual(['AB', 'C']);
    expect(sheets.map((part) => part.height)).toEqual([100, 100]);
    expect(joinFragments(sheets.map((part) => part.node))[0]?.eq(section)).toBe(true);
  });

  it('DOCE-PAGINATION-4.7 keeps a column block taller than a page whole on the page after the split', () => {
    const section = node('layout_section', { dataId: 'ls1', preset: 'halves' }, [
      column('c1', [paragraph('Side', { dataId: 'p1' })]),
      column('c2', [node('heading', { dataId: 'h1', level: 2 }, [documentSchema.text('Tall')])]),
    ]);
    const block = measured(section, 500, [
      { top: 0, bottom: 20, measurement: { kind: 'container' as const, children: rows(1, 20) } },
      { top: 0, bottom: 500, measurement: { kind: 'container' as const, children: rows(1, 500) } },
    ]);
    // A layout that kept splitting off the empty paragraphs would never end, so two pages are
    // laid out by hand.
    const queue = [block];
    const pages = [0, 1].map((index) => layoutNextPage(queue, index, { pageHeight: 100 }));
    expect(queue).toHaveLength(0);
    expect(pages.map((page) => page.map((each) => each.node.textContent))).toEqual([
      ['Side'],
      ['Tall'],
    ]);
    expect(joinFragments(pages.flat().map((each) => each.node))[0]?.eq(section)).toBe(true);
  });
});

describe('container boundaries', () => {
  it('DOCE-TEMPLATES-9.1 DOCE-PAGINATION-1.2 joins every template fragment into one unchanged source', () => {
    const rendered = Array.from({ length: 80 }, (_, index) =>
      paragraph('Item ' + String(index), { dataId: 'p' + String(index) }),
    );
    const source = node(
      'dynamic_template',
      {
        dataId: 'template',
        templateHtml: '<p>{{key}}</p>',
        trackedKeys: 'key',
      },
      rendered,
    );
    const pages = layoutPages([measured(source, 1600, rows(80, 20))], { pageHeight: 720 });
    expect(pages.map((page) => page[0]?.node.childCount)).toEqual([36, 36, 8]);
    const fragments = pages.flat().map((block) => block.node);
    expect(fragments.map((n) => Number(n.attrs.splitPartIndex))).toEqual([0, 1, 2]);
    const joined = joinFragments(fragments);
    expect(joined).toHaveLength(1);
    expect(joined[0]?.eq(source)).toBe(true);
  });

  it('DOCE-PAGINATION-2.4 breaks a short quote at a leading, middle or trailing marker', () => {
    for (const index of [0, 1, 2]) {
      const blocks = [paragraph('A'), paragraph('B')];
      const sizes = rows(2, 10);
      blocks.splice(index, 0, node('page_break', null));
      sizes.splice(index, 0, { top: index * 10, bottom: index * 10 });
      const quote = node('blockquote', { dataId: 'q' }, blocks);
      const pages = layoutPages([measured(quote, 20, sizes), measured(paragraph('C'), 10, [])], {
        pageHeight: 100,
      });
      expect(pages.map((page) => page.map((part) => part.node.textContent).join(''))).toEqual([
        'AB'.slice(0, index),
        'ABC'.slice(index),
      ]);
      expect(joinFragments(pages.flat().map((part) => part.node))[0]?.eq(quote)).toBe(true);
    }
  });

  it('DOCE-PAGINATION-2.5 moves nested headings with their lead in quotes and columns', () => {
    const children = [
      paragraph('A'),
      node('heading', { level: 1 }, [documentSchema.text('B')]),
      node('heading', { level: 2 }, [documentSchema.text('C')]),
      paragraph('D'),
    ];
    const quote = measured(node('blockquote', null, children), 80, rows(4, 20));
    const section = measured(
      node('layout_section', null, [column('left', children), column('right', [paragraph('E')])]),
      90,
      [columnLayout(4), columnLayout(1)],
    );
    for (const container of [quote, section]) {
      const pages = layoutPages([container], { pageHeight: 70 });
      expect(pages).toHaveLength(2);
      expect(pages[1]?.[0]?.node.textContent).toBe('BCD');
    }
  });

  it('DOCE-PAGINATION-2.4 keeps the break after an oversized child on that child’s page', () => {
    const quote = node('blockquote', null, [
      paragraph('Tall'),
      node('page_break', null),
      paragraph('Next'),
    ]);
    const block = measured(quote, 220, [
      { top: 0, bottom: 200 },
      { top: 200, bottom: 200 },
      { top: 200, bottom: 220 },
    ]);
    const pages = layoutPages([block], { pageHeight: 100 });
    expect(pages.map((page) => page[0]?.node.textContent)).toEqual(['Tall', 'Next']);
    expect(pages[0]?.[0]?.node.lastChild?.type.name).toBe('page_break');
    expect(joinFragments(pages.flat().map((part) => part.node))[0]?.eq(quote)).toBe(true);
  });

  it('DOCE-PAGINATION-4.4 DOCE-PAGINATION-4.7 subtracts the surrounding column’s padding inside a quote', () => {
    const figure = node('figure', { dataId: 'f', width: 100, height: 95, src: 'image.png' }, [
      node('figure_caption', null),
    ]);
    const quote = node('blockquote', null, [figure, paragraph('After')]);
    const section = node('layout_section', null, [
      column('left', [quote]),
      column('right', [paragraph('Side')]),
    ]);
    const child = measured(quote, 115, [
      { top: 0, bottom: 95 },
      { top: 95, bottom: 115 },
    ]);
    const left = {
      top: 0,
      bottom: 125,
      measurement: {
        ...columnLayout(1).measurement,
        children: [{ top: 0, bottom: 115, measurement: child.measurement }],
      },
    };
    const pages = layoutPages([measured(section, 125, [left, columnLayout(1)])], {
      pageHeight: 100,
    });
    expect(pages.map((page) => page[0]?.height)).toEqual([100, 30]);
    expect(pages[0]?.[0]?.fittedFigures).toEqual([{ id: 'f', height: 90 }]);
    expect(joinFragments(pages.flat().map((part) => part.node))[0]?.eq(section)).toBe(true);
  });

  it('DOCE-PAGINATION-4.4 DOCE-PAGINATION-4.7 fits an oversized first figure inside its column', () => {
    const figure = node('figure', { dataId: 'f', width: 300, height: 1200, src: 'image.png' }, [
      node('figure_caption', null),
    ]);
    const section = node('layout_section', { dataId: 's' }, [
      column('left', [figure, paragraph('A'), paragraph('B')]),
      column('right', [paragraph('C')]),
    ]);
    const sizes = [{ top: 0, bottom: 1200 }, ...rows(2, 20, 1200)];
    const left = {
      ...columnLayout(3),
      bottom: 1250,
      measurement: { ...columnLayout(3).measurement, children: sizes },
    };
    const pages = layoutPages([measured(section, 1250, [left, columnLayout(1)])], {
      pageHeight: 100,
    });
    const first = pages[0]?.[0];
    expect(first?.height).toBe(100);
    expect(first?.fittedFigures).toEqual([{ id: 'f', height: 90 }]);
    expect(first?.node.child(0).firstChild?.attrs.height).toBe(1200);
    expect(pages[1]?.[0]?.node.textContent).toBe('AB');
    expect(joinFragments(pages.flat().map((part) => part.node))[0]?.eq(section)).toBe(true);
  });

  it('DOCE-PAGINATION-4.4 isolates one large unsplittable item while siblings continue', () => {
    const quote = node('blockquote', null, [paragraph('Tall'), paragraph('Next')]);
    const pages = layoutPages(
      [
        measured(quote, 220, [
          { top: 0, bottom: 200 },
          { top: 200, bottom: 220 },
        ]),
      ],
      { pageHeight: 100 },
    );
    expect(pages.map((page) => page[0]?.height)).toEqual([200, 20]);
  });

  it('DOCE-PAGINATION-4.5 reads row spans once and materializes only placed rows as a table grows', () => {
    for (const count of [1000, 2000, 4000, 8000]) {
      let spans = 0;
      let copies = 0;
      const entries = rows(count, 40).map((row) => ({
        top: row.top,
        get bottom() {
          copies += 1;
          return row.bottom;
        },
      }));
      const table = node(
        'table',
        null,
        entries.map(() => {
          const cell = node('table_cell', { rowspan: 1 }, [paragraph('Row')]);
          Object.defineProperty(cell.attrs, 'rowspan', {
            get() {
              spans += 1;
              return 1;
            },
          });
          return node('table_row', null, [cell]);
        }),
      );
      const pages = layoutPages([measured(table, count * 40, entries)], { pageHeight: 800 });
      expect(pages).toHaveLength(count / 20);
      expect(pages.flat().reduce((total, part) => total + part.node.childCount, 0)).toBe(count);
      expect(spans).toBe(count);
      expect(copies).toBeLessThan(count * 4);
    }
  });
});

const cursorUnits = (entry: LayoutBlock) => ('cursor' in entry ? Number(entry.cursor) : 2);

it('DOCE-PAGINATION-5.11 resumes a nested custom split at the cursor of the last tail', () => {
  const quote = node('blockquote', null, [paragraph('Repeated text')]);
  const queue = [measured(quote, 100, rows(1, 100))];
  const rules = {
    ...LAYOUT_RULES,
    paragraph: {
      splitUnits: cursorUnits,
      split(entry: LayoutBlock, height: number) {
        if (cursorUnits(entry) === 1) return null;
        const tail = { ...entry, cursor: 1, breakBefore: true };
        return { head: { ...entry, height }, tail: [tail] };
      },
    },
  };
  // Equal-looking fragments with different source positions. Bound calls even on regression.
  const pages = [0, 1].map((index) => layoutNextPage(queue, index, { pageHeight: 50, rules }));
  expect(pages.map((page) => page[0]?.height)).toEqual([50, 100]);
  expect(queue).toHaveLength(0);
});
