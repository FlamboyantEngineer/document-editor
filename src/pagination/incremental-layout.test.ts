import { describe, expect, it } from 'vitest';
import { documentSchema } from '../../test/document-markup.js';
import {
  createLayoutRules,
  type LayoutBlock,
  layoutNextPage,
  layoutPages,
  type LayoutRules,
} from '../model/index.js';
import { fillPage } from '../model/pagination/page-layout.js';
import { layoutSectionIncrementally, type SectionLayout } from './incremental-layout.js';

const PAGE_HEIGHT = 300;

function block(height: number, heading = false): LayoutBlock {
  const node = heading
    ? documentSchema.node('heading', { level: 2 }, documentSchema.text('Heading'))
    : documentSchema.node('paragraph', null, documentSchema.text(`Text ${height}`));
  return { node, height, marginTop: 10, marginBottom: 10 };
}

function layOut(blocks: readonly LayoutBlock[], previous?: SectionLayout) {
  return layoutSectionIncrementally({
    blocks,
    key: 'page',
    previous,
    state: () => '',
    next: (cursor, index) => fillPage(cursor, index, { pageHeight: PAGE_HEIGHT }),
    page: () => undefined,
  });
}

const fresh = (blocks: readonly LayoutBlock[]) =>
  layoutPages(blocks, { pageHeight: PAGE_HEIGHT }).map((page) => page.map((b) => b.node));
const nodes = (pages: readonly (readonly LayoutBlock[])[]) =>
  pages.map((page) => page.map((b) => b.node));

// A small seeded generator, so a failing case can be run again.
function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}

// Even pages are 40px shorter, as a template whose even pages have a taller header.
const heightOf = (index: number) => PAGE_HEIGHT - (index % 2 ? 0 : 40);

// The footer's geometry changes at the last index of a long shifted suffix.
const footerHeight = (index: number) => (index >= 999 ? 40 : 0);

const freshAlternating = (list: readonly LayoutBlock[]) => {
  const queue = [...list];
  const pages: LayoutBlock[][] = [];
  while (queue.length)
    pages.push(layoutNextPage(queue, pages.length, { pageHeight: heightOf(pages.length) }));
  return nodes(pages);
};

const layOutAlternating = (list: readonly LayoutBlock[], previous?: SectionLayout) =>
  layoutSectionIncrementally({
    blocks: list,
    key: 'alternating',
    previous,
    state: () => '',
    geometry: (index) => String(index % 2),
    next: (cursor, index) => fillPage(cursor, index, { pageHeight: heightOf(index) }),
    page: () => undefined,
  });

describe('incremental layout', () => {
  const blocks = Array.from({ length: 40 }, (_, index) => block(40 + (index % 5) * 15));

  it('DOCE-PAGINATION-5.5 reuses every page of a section that did not change', () => {
    const first = layOut(blocks);
    const again = layOut(blocks, first.layout);
    expect(again.pagesLaidOut).toBe(0);
    expect(nodes(again.pages)).toEqual(nodes(first.pages));
  });

  it('DOCE-PAGINATION-5.5 lays out only the pages around a block that kept its height', () => {
    const first = layOut(blocks);
    const edited = blocks.map((b, index) => (index === 20 ? block(b.height) : b));
    const result = layOut(edited, first.layout);
    expect(result.pagesLaidOut).toBeLessThanOrEqual(2);
    expect(nodes(result.pages)).toEqual(fresh(edited));
  });

  it('DOCE-PAGINATION-5.5 lays every page out again when what the pages depend on changed', () => {
    const first = layOut(blocks);
    const result = layoutSectionIncrementally({
      blocks,
      key: 'taller',
      previous: first.layout,
      state: () => '',
      next: (cursor, index) => fillPage(cursor, index, { pageHeight: PAGE_HEIGHT }),
      page: () => undefined,
    });
    expect(result.pagesLaidOut).toBe(first.pages.length);
  });

  it('DOCE-PAGINATION-5.5 gives the pages a full layout gives after any edit', () => {
    const next = random(7);
    let current = blocks;
    let layout = layOut(current).layout;
    for (let step = 0; step < 300; step += 1) {
      const at = Math.floor(next() * (current.length + 1));
      const kind = next();
      const edited = [...current];
      if (kind < 0.3)
        edited.splice(
          at,
          0,
          block(next() < 0.05 ? 320 : 20 + Math.floor(next() * 120), next() < 0.3),
        );
      else if (kind < 0.5 && edited.length > 1) edited.splice(at, 1);
      else if (at < edited.length) edited[at] = block(20 + Math.floor(next() * 120), next() < 0.2);
      const result = layOut(edited, layout);
      expect(nodes(result.pages)).toEqual(fresh(edited));
      current = edited;
      layout = result.layout;
    }
  }, 20_000);

  it('DOCE-PAGINATION-5.5 reuses the later pages after an edit that adds or removes a page', () => {
    const height = random(3);
    const long = Array.from({ length: 3000 }, () => block(20 + Math.floor(height() * 120)));
    const first = layOut(long);
    const grown = long.map((b, index) => (index === 10 ? block(280) : b));
    const result = layOut(grown, first.layout);
    expect(result.pages.length).toBeGreaterThan(first.pages.length);
    // The pages after the edit fall back onto the old breaks within a few pages, wherever their
    // index: 8 of more than a thousand.
    expect(result.pagesLaidOut).toBeLessThanOrEqual(10);
    expect(nodes(result.pages)).toEqual(fresh(grown));
    const shrunk = layOut(long, result.layout);
    expect(shrunk.pagesLaidOut).toBeLessThanOrEqual(10);
    expect(nodes(shrunk.pages)).toEqual(fresh(long));
  });

  it('DOCE-PAGINATION-5.5 uses the new margin on a continuation from a host split', () => {
    const first = block(60).node;
    const second = block(80).node;
    const quote = documentSchema.node('blockquote', null, [first, second]);
    const whole: LayoutBlock = { node: quote, height: 140, marginTop: 0, marginBottom: 0 };
    const following = { ...block(65), marginTop: 0 };
    // The split has a compact continuation when its first page offered at least 80px.
    const rules: LayoutRules = {
      blockquote: {
        split: (_block, fitting) =>
          fitting < 60
            ? null
            : {
                head: { ...whole, node: first, height: 60 },
                tail: [
                  {
                    ...whole,
                    node: second,
                    height: 80,
                    marginBottom: fitting < 80 ? 24 : 0,
                    breakBefore: true,
                  },
                ],
              },
      },
    };
    const lay = (lead: number, previous?: SectionLayout) =>
      layoutSectionIncrementally({
        blocks: [{ ...block(lead), marginBottom: 0 }, whole, following],
        key: 'continued',
        previous,
        state: () => '',
        next: (cursor, index) => fillPage(cursor, index, { pageHeight: 150, rules }),
        page: () => undefined,
      });
    const before = lay(40);
    const after = lay(80);
    expect(before.pages).toHaveLength(2);
    expect(after.pages).toHaveLength(3);
    expect(lay(80, before.layout).pages).toEqual(after.pages);
  });

  it('DOCE-PAGINATION-5.5 keeps changed row measurements of a host continuation', () => {
    const first = block(60).node;
    const list = documentSchema.node('toc_block');
    const quote = documentSchema.node('blockquote', null, [first, list]);
    const whole: LayoutBlock = { node: quote, height: 260, marginTop: 0, marginBottom: 0 };
    const rules: LayoutRules = {
      ...createLayoutRules(),
      blockquote: {
        split: (_block, fitting) => {
          if (fitting < 60) return null;
          const middle = fitting < 80 ? 160 : 130;
          const rows = [
            { top: 0, bottom: 60 },
            { top: 60, bottom: middle },
            { top: middle, bottom: 200 },
          ];
          return {
            head: { ...whole, node: first, height: 60 },
            tail: [
              {
                ...whole,
                node: list,
                height: 200,
                breakBefore: true,
                measurement: { kind: 'rows', rows },
              },
            ],
          };
        },
      },
    };
    const lay = (lead: number, previous?: SectionLayout) =>
      layoutSectionIncrementally({
        blocks: [{ ...block(lead), marginBottom: 0 }, whole],
        key: 'continued',
        previous,
        state: () => '',
        next: (cursor, index) => fillPage(cursor, index, { pageHeight: 150, rules }),
        page: () => undefined,
      });
    const before = lay(40);
    const fresh = lay(80);
    expect(before.pages[1]?.[0]?.node.attrs.entryEnd).toBe(2);
    expect(fresh.pages[1]?.[0]?.node.attrs.entryEnd).toBe(1);
    expect(nodes(lay(80, before.layout).pages)).toEqual(nodes(fresh.pages));
  });

  it.each(['paragraph', 'blockquote'])(
    'DOCE-PAGINATION-5.5 DOCE-PAGINATION-5.11 resumes an equal-looking %s at its new host cursor',
    (type) => {
      const paragraph = block(500);
      const quote: LayoutBlock = {
        ...paragraph,
        node: documentSchema.node('blockquote', null, [paragraph.node]),
        measurement: { kind: 'container', children: [{ top: 0, bottom: paragraph.height }] },
      };
      const whole = type === 'paragraph' ? paragraph : quote;
      // Four and five remaining units produce identical 200px fragments, even inside a quote.
      const cursors = new WeakMap<LayoutBlock, number>();
      const remainingUnits = (part: LayoutBlock) => cursors.get(part) ?? 6;
      const rules: LayoutRules = {
        ...createLayoutRules(),
        paragraph: {
          splitUnits: remainingUnits,
          split(part, fitting) {
            const left = remainingUnits(part) - Math.floor(fitting / 50);
            if (left >= remainingUnits(part) || left < 1) return null;
            const tail = { ...part, height: left > 2 ? 200 : left * 50, breakBefore: true };
            cursors.set(tail, left);
            return { head: { ...part, height: fitting }, tail: [tail] };
          },
        },
      };
      const lay = (lead: number, previous?: SectionLayout) =>
        layoutSectionIncrementally({
          blocks: [block(lead), whole],
          key: 'continued',
          previous,
          state: () => '',
          next: (cursor, index) => fillPage(cursor, index, { pageHeight: 150, rules }),
          page: () => undefined,
        });
      const before = lay(40);
      const after = lay(90);
      expect(before.pages.at(-1)?.[0]?.height).toBe(50);
      expect(after.pages.at(-1)?.[0]?.height).toBe(100);
      expect(lay(90, before.layout).pages).toEqual(after.pages);
    },
  );

  it('DOCE-PAGINATION-5.5 looks up a long paragraph’s continuation without scanning every old part', () => {
    const count = 2048;
    const paragraph: LayoutBlock = {
      node: documentSchema.node('paragraph', null, documentSchema.text('x'.repeat(count))),
      height: count,
      marginTop: 0,
      marginBottom: 0,
      measurement: {
        kind: 'text',
        offset: 0,
        lines: { lines: Array.from({ length: count }, (_, from) => ({ from, height: 1 })) },
        measure: (from, to) => ({ height: to - from, lines: to - from }),
      },
    };
    const lay = (intro: number, previous?: SectionLayout) =>
      layoutSectionIncrementally({
        blocks: [{ ...block(intro), marginTop: 0, marginBottom: 0 }, paragraph],
        key: 'narrow',
        previous,
        state: () => '',
        next: (cursor, index) => fillPage(cursor, index, { pageHeight: 8 }),
        page: () => undefined,
      });
    const before = lay(2).layout;
    let reads = 0;
    const watched = before.pages.map((record) => ({
      ...record,
      head: record.head.map((part) => ({
        ...part,
        get height() {
          reads += 1;
          return part.height;
        },
      })),
    }));
    const edited = lay(3, { ...before, pages: watched });
    expect(nodes(edited.pages)).toEqual(nodes(lay(3).pages));
    expect(before.pages.length).toBeGreaterThan(250);
    expect(reads).toBeLessThan(before.pages.length * 4);
  });

  it('DOCE-PAGINATION-5.5 reuses a later page only at an index with its header and footer', () => {
    const next = random(11);
    let current = blocks;
    let layout = layOutAlternating(current).layout;
    for (let step = 0; step < 200; step += 1) {
      const at = Math.floor(next() * current.length);
      const edited = [...current];
      if (next() < 0.5) edited.splice(at, 0, block(20 + Math.floor(next() * 260)));
      else if (edited.length > 1) edited.splice(at, 1);
      const result = layOutAlternating(edited, layout);
      expect(nodes(result.pages)).toEqual(freshAlternating(edited));
      current = edited;
      layout = result.layout;
    }
  }, 20_000);

  it('DOCE-PAGINATION-5.5 checks a shifted suffix once through a change in footer geometry', () => {
    const sheets = Array.from({ length: 999 }, (_, index) => block(index === 998 ? 270 : 180));
    let reads = 0;
    const lay = (blocks: readonly LayoutBlock[], previous?: SectionLayout) =>
      layoutSectionIncrementally({
        blocks,
        key: 'numbered footer',
        previous,
        state: () => '',
        geometry: (index) => {
          reads += 1;
          return String(footerHeight(index));
        },
        next: (cursor, index) =>
          fillPage(cursor, index, { pageHeight: PAGE_HEIGHT - footerHeight(index) }),
        page: () => undefined,
      });
    const before = lay(sheets);
    expect(before.pages).toHaveLength(999);
    const edited = [block(180), ...sheets];
    const cold = lay(edited);
    reads = 0;
    const warm = lay(edited, before.layout);
    expect(warm.pages).toEqual(cold.pages);
    expect(warm.layout.pages.at(-1)?.geometry).toBe('40');
    expect(reads).toBeLessThan(edited.length * 4);
  });
});

it('DOCE-PAGINATION-5.11 stops an alternating custom split before committing incremental pages and retries', () => {
  const first = block(350);
  const other = block(350, true);
  const rules: LayoutRules = {
    paragraph: { split: () => ({ head: block(10), tail: [other] }) },
    heading: { split: () => ({ head: block(10), tail: [first] }) },
  };
  let pages = 0;
  const layout = () =>
    layoutSectionIncrementally({
      blocks: [first],
      key: 'custom',
      state: () => '',
      next: (cursor, index) => fillPage(cursor, index, { pageHeight: PAGE_HEIGHT, rules }),
      page: () => {
        pages += 1;
      },
    });
  expect(layout).toThrow(/Layout rule "heading".*no progress/u);
  expect(pages).toBe(1);
  expect(layOut([first]).pages).toHaveLength(1);
});
