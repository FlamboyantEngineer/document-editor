import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../../test/document-markup.js';
import {
  LAYOUT_RULES,
  type LayoutBlock,
  layoutNextPage,
  layoutPages,
  type LayoutRules,
  measureStackedHeight,
  type TextMeasurement,
} from '../index.js';
import { createTableFigure } from '../schema/caption-content.js';

function block(
  name: string,
  height: number,
  { level = 1, ...extra }: Partial<LayoutBlock> & { level?: number } = {},
): LayoutBlock {
  const attrs = name === 'heading' ? { level } : name === 'embed' ? { source: 'e1' } : null;
  const type = documentSchema.nodes[name];
  const node = type?.isTextblock
    ? type.create(attrs, documentSchema.text(name))
    : type?.createAndFill(attrs);
  if (!node) throw new Error(name);
  return { node, height, marginTop: 0, marginBottom: 0, ...extra };
}

const paragraph = (height: number, extra: Partial<LayoutBlock> = {}) =>
  block('paragraph', height, extra);
const heading = (level: number, height = 20) => block('heading', height, { level });
// Two words to a ten-pixel line.
const lines = (): TextMeasurement => ({
  kind: 'text',
  offset: 0,
  measure: (from, to) => {
    const count = Math.max(1, Math.ceil((to - from) / 8));
    return { height: count * 10, lines: count };
  },
});
const row = (cell: string, text: string) =>
  documentSchema.node('table_row', null, [
    documentSchema.node(cell, null, [
      documentSchema.node('paragraph', null, [documentSchema.text(text)]),
    ]),
  ]);
const heights = (pages: LayoutBlock[][]) => pages.map((page) => page.map((entry) => entry.height));

function paragraphWithNotes(notes: Readonly<Record<number, string>>): LayoutBlock {
  const content = Array.from({ length: 8 }, (_, offset) => {
    const footnoteId = notes[offset];
    return footnoteId
      ? documentSchema.node('footnote_reference', { footnoteId })
      : documentSchema.text('x');
  });
  return {
    ...paragraph(80),
    node: documentSchema.node('paragraph', null, content),
    measurement: {
      kind: 'text' as const,
      offset: 0,
      lines: { lines: content.map((_, from) => ({ from, height: 10 })) },
      measure: () => ({ height: 80, lines: 8 }),
    },
  };
}

function roomWithNotes(blocks: readonly LayoutBlock[]): number {
  const ids = new Set<string>();
  for (const { node } of blocks) {
    node.descendants((child) => {
      if (child.type.name === 'footnote_reference') ids.add(String(child.attrs.footnoteId));
    });
  }
  return 52 - 18 * ids.size;
}

// A paragraph split into a head that fills the height and a tail that starts the next page.
const splitting: LayoutRules = {
  ...LAYOUT_RULES,
  paragraph: {
    ...LAYOUT_RULES.paragraph,
    splitUnits: (entry) => entry.height,
    split: (entry, height) =>
      height < 10
        ? null
        : {
            head: { ...entry, height },
            tail: [{ ...entry, height: entry.height - height, breakBefore: true }],
          },
  },
};
const pageHeight = (blocks: readonly LayoutBlock[]) =>
  blocks.some((entry) => 'footnote' in entry) ? 60 : 100;

// A footnote marker's height in a block and its entry's height, as a test's layout carries them.
interface Note {
  readonly at: number;
  readonly height: number;
}

const hasNotes = (entry: LayoutBlock): entry is LayoutBlock & { notes: readonly Note[] } =>
  'notes' in entry && Array.isArray(entry.notes);

// The layout carries a block's own properties with it, as the notes here.
const withNotes = (entry: LayoutBlock, notes: readonly Note[]) => ({ ...entry, notes });
const notesOf = (entry: LayoutBlock): readonly Note[] => (hasNotes(entry) ? entry.notes : []);
// A page of 198 less the entries of the markers it holds.
const roomBesideNotes = (blocks: readonly LayoutBlock[]) =>
  198 - blocks.flatMap(notesOf).reduce((sum, note) => sum + note.height, 0);

describe('page layout', () => {
  it('DOCE-PAGINATION-2.1 fills each page in order with the blocks that fit', () => {
    const blocks = [100, 100, 100, 100].map((height) => paragraph(height));
    expect(heights(layoutPages(blocks, { pageHeight: 300 }))).toEqual([[100, 100, 100], [100]]);
    expect(heights(layoutPages(blocks, { pageHeight: 299.99 }))).toEqual([
      [100, 100],
      [100, 100],
    ]);
    expect(layoutPages([], { pageHeight: 300 })).toEqual([]);
  });

  it('DOCE-PAGINATION-2.1 keeps a split continuation before its siblings and the next whole block', () => {
    const blocks = Object.freeze([paragraph(250), paragraph(10)]);
    const rules: LayoutRules = {
      paragraph: {
        splitUnits: (part) => part.height,
        split: (part) => ({
          head: paragraph(80),
          tail: (part.height === 250 ? [150, 20] : [70]).map((height) =>
            paragraph(height, { breakBefore: true }),
          ),
        }),
      },
    };
    const options = { pageHeight: 80, rules };
    const full = layoutPages(blocks, options);
    expect(heights(full)).toEqual([[80], [80], [70], [20, 10]]);
    const queue = [...blocks];
    for (const [index, page] of full.entries()) {
      expect(layoutNextPage(queue, index, options)).toEqual(page);
      if (index === 1) expect(queue.map((part) => part.height)).toEqual([70, 20, 10]);
    }
    expect(queue).toEqual([]);
  });

  it('DOCE-PAGINATION-2.1 keeps blocks that fill the page exactly, or with a pixel to spare', () => {
    const exact = [100.25, 99.5, 100.25].map((height) => paragraph(height));
    expect(heights(layoutPages(exact, { pageHeight: 300 }))).toEqual([[100.25, 99.5, 100.25]]);
    const spare = [100, 99, 100].map((height) => paragraph(height));
    expect(heights(layoutPages(spare, { pageHeight: 300 }))).toEqual([[100, 99, 100]]);
  });

  it('DOCE-PAGINATION-14.1 moves a block its rule sizes whole, never splitting it', () => {
    const sized: LayoutRules = {
      ...splitting,
      paragraph: { ...splitting.paragraph, size: () => ({ height: 120 }) },
    };
    const pages = layoutPages([paragraph(50), paragraph(120)], { pageHeight: 100, rules: sized });
    expect(heights(pages)).toEqual([[50], [120]]);
  });

  it('DOCE-PAGINATION-10.4 fits a figure alone on a page with less room than it takes to that room', () => {
    const node = documentSchema.nodes.figure?.createAndFill({ width: 400, height: 600 });
    if (!node) throw new Error('figure');
    const figure = (height: number): LayoutBlock => ({
      node,
      height,
      marginTop: 0,
      marginBottom: 0,
    });
    const pages = layoutPages([paragraph(50), figure(120), figure(80)], { pageHeight: 100 });
    expect(heights(pages)).toEqual([[50], [100], [80]]);
    // Only a block alone on its page: one that would fit there whole moves on as it is.
    const shorter = layoutPages([paragraph(50), figure(80)], { pageHeight: 100 });
    expect(heights(shorter)).toEqual([[50], [80]]);
  });

  it('DOCE-PAGINATION-2.2 collapses the margins between blocks and leaves out the outer ones', () => {
    const blocks = [
      paragraph(10, { marginTop: 50, marginBottom: 8 }),
      paragraph(10, { marginTop: 12, marginBottom: 50 }),
    ];
    expect(measureStackedHeight(blocks)).toBe(32);
    expect(heights(layoutPages(blocks, { pageHeight: 34 }))).toEqual([[10, 10]]);
  });

  it('DOCE-PAGINATION-2.2 DOCE-PAGINATION-2.4 leaves out the margin before the page break that ends a page', () => {
    // A block that fits only without its bottom margin, then a page break: the break ends the page
    // after it, and the margin still parts nothing.
    const blocks = [
      paragraph(10, { marginBottom: 8 }),
      paragraph(20, { marginTop: 4, marginBottom: 10 }),
      block('page_break', 0),
      paragraph(10),
    ];
    expect(measureStackedHeight(blocks.slice(0, 3))).toBe(38);
    expect(heights(layoutPages(blocks, { pageHeight: 38 }))).toEqual([[10, 20, 0], [10]]);
  });

  it('DOCE-PAGINATION-2.2 rounds a page’s total without rounding each addition', () => {
    const blocks = Array.from({ length: 3 }, () => paragraph(0.0006));
    expect(measureStackedHeight(blocks)).toBe(0.002);
    expect(layoutPages(blocks, { pageHeight: 2.002 })).toEqual([blocks]);
  });

  it('DOCE-PAGINATION-2.3 splits a block that does not fit, and keeps an unsplittable one whole', () => {
    const pages = layoutPages([paragraph(50), paragraph(120)], {
      pageHeight: 100,
      rules: splitting,
    });
    expect(heights(pages)).toEqual([[50, 50], [70]]);
    const tall = layoutPages([paragraph(50), block('table_figure', 500)], { pageHeight: 100 });
    expect(heights(tall)).toEqual([[50], [500]]);
  });

  it('DOCE-PAGINATION-2.5 DOCE-PAGINATION-5.5 splits the block a heading keeps with once, testing and placing it', () => {
    let splits = 0;
    const counting: LayoutRules = {
      ...splitting,
      paragraph: {
        ...splitting.paragraph,
        split: (entry, height, context) => {
          splits += 1;
          return splitting.paragraph?.split?.(entry, height, context) ?? null;
        },
      },
    };
    const lead = [paragraph(60), heading(1), paragraph(100)];
    expect(heights(layoutPages(lead, { pageHeight: 100, rules: counting }))).toEqual([
      [60, 20, 20],
      [80],
    ]);
    expect(splits).toBe(1);
  });

  it('DOCE-PAGINATION-2.7 tries a refused split once when the room cannot change', () => {
    const offers: number[] = [];
    const rules: LayoutRules = {
      paragraph: {
        split(_block, fitting) {
          offers.push(fitting);
          return null;
        },
      },
    };
    const pages = layoutPages([paragraph(85), paragraph(40)], { pageHeight: 100, rules });
    expect(heights(pages)).toEqual([[85], [40]]);
    expect(offers).toEqual([15]);
  });

  it('DOCE-PAGINATION-2.4 ends a page after a page break and before a block that starts one', () => {
    const blocks = [
      paragraph(10),
      block('page_break', 0),
      paragraph(10),
      paragraph(10, { breakBefore: true }),
    ];
    expect(heights(layoutPages(blocks, { pageHeight: 500 }))).toEqual([[10, 0], [10], [10]]);
  });

  it('DOCE-PAGINATION-2.5 keeps a heading on the page of what it heads', () => {
    const blocks = [paragraph(60), heading(1), heading(2), block('table_figure', 40)];
    expect(heights(layoutPages(blocks, { pageHeight: 100 }))).toEqual([[60], [20, 20, 40]]);
    const sibling = [paragraph(60), heading(2), heading(1), block('table_figure', 40)];
    expect(heights(layoutPages(sibling, { pageHeight: 100 }))).toEqual([
      [60, 20],
      [20, 40],
    ]);
    const lead = [paragraph(60), heading(1), paragraph(100)];
    expect(heights(layoutPages(lead, { pageHeight: 100, rules: splitting }))).toEqual([
      [60, 20, 20],
      [80],
    ]);
    expect(heights(layoutPages(lead, { pageHeight: 88, rules: splitting }))).toEqual([
      [60],
      [20, 68],
      [32],
    ]);
  });

  it('DOCE-PAGINATION-2.5 moves a heading with the block embed it heads', () => {
    const blocks = [paragraph(60), heading(1), block('embed', 40)];
    expect(heights(layoutPages(blocks, { pageHeight: 100 }))).toEqual([[60], [20, 40]]);
  });

  it('DOCE-PAGINATION-2.5 moves a heading with a three-line paragraph that cannot split under it', () => {
    const text = documentSchema.text('w00 w01 w02 w03 w04 w05');
    const short = {
      ...paragraph(30),
      node: documentSchema.node('paragraph', null, [text]),
      measurement: lines(),
    };
    expect(heights(layoutPages([paragraph(60), heading(1), short], { pageHeight: 100 }))).toEqual([
      [60],
      [20, 30],
    ]);
    expect(heights(layoutPages([paragraph(50), heading(1), short], { pageHeight: 100 }))).toEqual([
      [50, 20, 30],
    ]);
  });

  it('DOCE-PAGINATION-2.5 keeps a heading with a captioned table when its caption, header and first row fit', () => {
    // The table with its caption, in the node holding both, as the document holds it.
    const rows = documentSchema.node('table', { captionEnabled: true }, [
      row('table_header', 'Room'),
      row('table_cell', 'One'),
      row('table_cell', 'Two'),
      row('table_cell', 'Three'),
    ]);
    const table = createTableFigure(documentSchema, rows, 'Readings');
    if (!table) throw new Error('No table');
    const layouts = Array.from({ length: 4 }, (_, index) => ({
      top: index * 20,
      bottom: (index + 1) * 20,
    }));
    const captioned = {
      ...block('table_figure', 95),
      node: table,
      measurement: { kind: 'container' as const, children: layouts },
    };
    expect(
      heights(layoutPages([paragraph(123), heading(1), captioned], { pageHeight: 200 })),
    ).toEqual([[123, 20, 55], [75]]);
    expect(
      heights(layoutPages([paragraph(128), heading(1), captioned], { pageHeight: 200 })),
    ).toEqual([[128], [20, 95]]);
  });

  it('DOCE-PAGINATION-2.6 asks the page height for the blocks that would be on the page', () => {
    const noted = { ...paragraph(40), footnote: true };
    expect(heights(layoutPages([paragraph(40), noted, paragraph(40)], { pageHeight }))).toEqual([
      [40],
      [40],
      [40],
    ]);
  });

  describe('DOCE-PAGINATION-2.7 a split sized by the footnotes its head holds', () => {
    // A paragraph whose footnote markers sit at heights in it, split at whole ten-pixel lines; a
    // page of 198 leaves room for the entries of the markers it holds.
    const noted: LayoutRules = {
      ...LAYOUT_RULES,
      paragraph: {
        ...LAYOUT_RULES.paragraph,
        splitUnits: (entry) => entry.height,
        split: (entry, height) => {
          const cut = Math.floor(height / 10) * 10;
          if (cut < 10 || cut >= entry.height) return null;
          const notes = notesOf(entry);
          const tail = notes.filter((note) => note.at >= cut);
          return {
            head: withNotes(
              { ...entry, height: cut },
              notes.filter((note) => note.at < cut),
            ),
            tail: [
              withNotes(
                { ...entry, height: entry.height - cut, breakBefore: true },
                tail.map((note) => ({ ...note, at: note.at - cut })),
              ),
            ],
          };
        },
      },
    };
    const pagesOf = (height: number, notes: Note[]) =>
      layoutPages([withNotes(paragraph(height), notes)], {
        pageHeight: roomBesideNotes,
        rules: noted,
      }).map((page) => page.map((entry) => [entry.height, notesOf(entry).length]));

    it('leaves no room on a page for a footnote its tail holds', () => {
      expect(pagesOf(300, [{ at: 290, height: 50 }])).toEqual([[[190, 0]], [[110, 1]]]);
    });

    it('leaves the room on the page that holds the marker', () => {
      expect(pagesOf(300, [{ at: 100, height: 50 }])).toEqual([[[140, 1]], [[160, 0]]]);
    });

    it('fills the page up to the line before a marker whose entry does not fit with it', () => {
      expect(pagesOf(300, [{ at: 170, height: 50 }])).toEqual([[[170, 0]], [[130, 1]]]);
    });

    it('takes off the entries of the markers the head holds, each with its own height', () => {
      expect(
        pagesOf(400, [
          { at: 20, height: 30 },
          { at: 150, height: 60 },
          { at: 380, height: 10 },
        ]),
      ).toEqual([[[150, 1]], [[130, 1]], [[120, 1]]]);
    });

    it('looks above a height the split refuses for a shorter head that leaves out a marker', () => {
      // Two lines on each side, as a paragraph keeps: a three-line head holds the first marker
      // and leaves itself too little room, the room that marker leaves is under two lines, and
      // the two-line head between them is the one that fits, so the heading keeps with it.
      const twoLines: LayoutRules = {
        ...noted,
        paragraph: {
          ...noted.paragraph,
          split: (entry, height, context) =>
            Math.floor(height / 10) < 2 || entry.height - Math.floor(height / 10) * 10 < 20
              ? null
              : (noted.paragraph?.split?.(entry, height, context) ?? null),
        },
      };
      const notes = [
        { at: 20, height: 18 },
        { at: 70, height: 18 },
      ];
      const pages = layoutPages([paragraph(10), heading(2, 10), withNotes(paragraph(80), notes)], {
        pageHeight: (blocks) =>
          52 - blocks.flatMap(notesOf).reduce((sum, note) => sum + note.height, 0),
        rules: twoLines,
      });
      expect(pages.map((page) => page.map((entry) => entry.height))).toEqual([
        [10, 10, 20],
        [30],
        [30],
      ]);
    });
  });

  it('DOCE-PAGINATION-2.6 leaves later fragments’ footnotes on their own pages', () => {
    const block = paragraphWithNotes({ 3: 'first', 7: 'last' });
    const pages = layoutPages([block], { pageHeight: roomWithNotes });
    expect(heights(pages)).toEqual([[30], [30], [20]]);
    expect(pages.map(roomWithNotes)).toEqual([52, 34, 34]);
  });

  it('DOCE-PAGINATION-2.6 fills room freed by a footnote in the tail', () => {
    const block = paragraphWithNotes({ 4: 'note' });
    const pages = layoutPages([block], { pageHeight: roomWithNotes });
    expect(heights(pages)).toEqual([[40], [20], [20]]);
    expect(pages.map(roomWithNotes)).toEqual([52, 34, 52]);
  });

  it('DOCE-PAGINATION-2.5 keeps a heading when the lead fits beside its own footnotes', () => {
    const block = paragraphWithNotes({ 2: 'first', 7: 'last' });
    const pages = layoutPages([paragraph(10), heading(1, 10), block], {
      pageHeight: roomWithNotes,
    });
    expect(heights(pages)).toEqual([[10, 10, 20], [30], [30]]);
    expect(pages.map(roomWithNotes)).toEqual([52, 34, 34]);
  });
});

describe('complete page candidates and host boundaries', () => {
  it('DOCE-PAGINATION-2.1 rounds only the complete candidate and the full available height', () => {
    const exact = [paragraph(18.0625), paragraph(17.9375)];
    for (const blocks of [exact, [...exact].reverse()]) {
      expect(layoutPages(blocks, { pageHeight: 36 })).toHaveLength(1);
      expect(layoutPages([...blocks, paragraph(1 / 64)], { pageHeight: 36 })).toHaveLength(2);
    }
    const lines = Array.from({ length: 64 }, () => paragraph(13.1875));
    expect(heights(layoutPages(lines, { pageHeight: 844 }))[0]).toHaveLength(64);
  });

  it('DOCE-PAGINATION-2.1 carries the subtotal while preserving host callback prefixes', () => {
    let reads = 0;
    const blocks = Array.from({ length: 400 }, () => ({
      ...paragraph(1),
      get height() {
        reads += 1;
        return 1;
      },
    }));
    expect(layoutPages(blocks, { pageHeight: 400 })).toHaveLength(1);
    expect(reads).toBeLessThan(4 * blocks.length);
    const calls: number[][] = [];
    layoutPages([paragraph(8), paragraph(10), paragraph(12)], {
      pageHeight: (prefix) => {
        calls.push(prefix.map((entry) => entry.height));
        return 30;
      },
    });
    expect(calls).toEqual([[8], [8, 10], [8, 10, 12]]);
  });

  it('DOCE-PAGINATION-5.11 fits a nonempty block before ending its page, even when split', () => {
    const intro = block('blockquote', 70);
    const after = block('blockquote', 10);
    const layout = (height: number, rules: LayoutRules = {}) =>
      heights(
        layoutPages([intro, paragraph(height), after], {
          pageHeight: 100,
          rules: { paragraph: { ...rules.paragraph, endsPage: true } },
        }),
      );
    expect(layout(30)).toEqual([[70, 30], [10]]);
    expect(layout(40)).toEqual([[70], [40], [10]]);
    expect(layout(140)).toEqual([[70], [140], [10]]);
    expect(layout(140, splitting)).toEqual([[70, 30], [100], [10], [10]]);
    const many: LayoutRules = {
      paragraph: {
        endsPage: true,
        splitUnits: (entry) => entry.height,
        split: () => ({
          head: paragraph(30),
          tail: [paragraph(20, { breakBefore: true }), block('blockquote', 30)],
        }),
      },
    };
    expect(layout(80, many)).toEqual([[70, 30], [20, 30], [10]]);
  });

  it('DOCE-PAGINATION-5.11 rejects unchanged or alternating tails and invalid fragment geometry', () => {
    const bad = (tail: LayoutBlock) => () =>
      layoutPages([paragraph(100)], {
        pageHeight: 50,
        rules: { paragraph: { split: () => ({ head: paragraph(50), tail: [tail] }) } },
      });
    expect(bad(paragraph(100, { breakBefore: true }))).toThrow(/paragraph.*no progress/u);
    expect(bad(paragraph(Number.NaN))).toThrow(/paragraph.*geometry/u);
    const rules: LayoutRules = {
      paragraph: { split: () => ({ head: paragraph(50), tail: [paragraph(100)] }) },
    };
    expect(() => layoutPages([paragraph(100)], { pageHeight: 50, rules })).toThrow(/paragraph/u);
    expect(heights(layoutPages([paragraph(150)], { pageHeight: 50, rules: splitting }))).toEqual([
      [50],
      [50],
      [50],
    ]);
  });
});
