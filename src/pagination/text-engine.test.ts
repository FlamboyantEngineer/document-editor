import type { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema, findNode, parseMarkup } from '../../test/document-markup.js';
import { node as pageNode, page, pagesDocument } from '../../test/pages-fixtures.js';
import { mount } from '../../test/projection-fixtures.js';
import { rectList } from '../../test/rect-lists.js';
import {
  LAYOUT_RULES,
  type LayoutBlock,
  type LayoutRules,
  SIGNATURE_DRAWING,
  splitParagraph,
  type TemplateFile,
} from '../model/index.js';
import { createDocumentSchema } from '../model/schema/document-schema.js';
import { BASE_TEMPLATE } from '../model/templates/base-template.js';
import { requireDefined } from '../utils/value-guards.js';
import { footnoteAreaOf, measureFootnoteArea } from './footnote-area.js';
import { layoutScope } from './layout-scope.js';
import type { ServedFonts } from './served-fonts.js';
import { aliasTemplateFonts } from './served-template.js';
import { createPagesTextEngine } from './text-engine.js';
import { holdTextEngine } from './text-engine-holder.js';
import type { TextMeasureContext } from './text-engine-types.js';

const WORDS = Array.from({ length: 60 }, () => 'aaaa').join(' ');

function paragraph(text: string) {
  const node = findNode(parseMarkup(`<p>${text}</p>`), 'paragraph');
  if (!node) throw new Error('no paragraph');
  return node;
}

beforeEach(() => {
  installFakeCanvas();
});

// The host's rules as the engine reads them each time, which a test replaces.
interface CurrentRules {
  current: LayoutRules;
}

describe('createPagesTextEngine', () => {
  it('DOCE-PAGINATION-10.4 DOCE-PAGINATION-11.10 sizes the same figure and empty header under changed section overrides', () => {
    const template: TemplateFile = {
      ...BASE_TEMPLATE,
      header: { height: '20px' },
      sections: [{ name: 'main' }],
    };
    const scopeWith = (height: string) =>
      layoutScope(
        template,
        pageNode('page_section', { sectionName: 'main', pageHeader: { height } }),
      );
    const first = scopeWith('10px');
    const changed = scopeWith('40px');
    const header = pageNode('page_header', null);
    const figure = pageNode('figure', { width: 200, height: 2000, captionEnabled: false }, [
      pageNode('figure_caption', null),
    ]);
    const content = pageNode('page_content', null, [figure]);
    const engine = createPagesTextEngine({ template });
    const before = requireDefined(engine.measureContent(content, first)[0], 'first figure');
    const after = requireDefined(engine.measureContent(content, changed)[0], 'updated figure');
    expect(before.height - after.height).toBe(30);
    expect(engine.objectBoxes(figure, changed).get(figure)).toMatchObject({ height: after.height });
    expect(engine.measureRegion(header, first)?.height).toBe(10);
    expect(engine.measureRegion(header, changed)?.height).toBe(40);
    expect(engine.measureRegion(header, first)?.height).toBe(10);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.1 DOCE-PAGINATION-5.3 lays a paragraph out once, and keeps it while its node does', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const node = paragraph(WORDS);
    const block = engine.measureBlock(node, null);
    expect(block.height).toBeGreaterThan(0);
    expect(engine.measureBlock(node, null)).toBe(block);
    expect(engine.stats().laid).toBe(1);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.11 lays a block out again when the same inserted text has different widget boundaries', () => {
    const pages = createPagesTextEngine({ template: BASE_TEMPLATE });
    const node = paragraph('kept');
    const draw = (pieces: readonly string[]) =>
      pages.lines(node, { scope: null, inserted: [{ offset: 0, pieces, sides: [-4, -2] }] });
    const first = draw(['xx', 'yy']);
    expect(draw(['xx', 'yy'])).toBe(first);
    expect(draw(['x', 'xyy'])).not.toBe(first);
    pages.destroy();
  });

  it('DOCE-PAGINATION-11.1 DOCE-PAGINATION-7.17 gives a block a host view draws, or one holding it, no room when no rule sizes it', () => {
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      hostViews: ['blockquote'],
    });
    const quote = findNode(parseMarkup(`<blockquote><p>${WORDS}</p></blockquote>`), 'blockquote');
    const list = findNode(
      parseMarkup('<ul><li><p>a</p><blockquote><p>b</p></blockquote></li></ul>'),
      'bullet_list',
    );
    if (!quote || !list) throw new Error('no blocks');
    const none = { height: 0, marginTop: 0, marginBottom: 0 };
    expect(engine.measureBlock(quote, null)).toMatchObject(none);
    expect(engine.measureBlock(list, null)).toMatchObject(none);
    expect(engine.measureBlock(paragraph(WORDS), null).height).toBeGreaterThan(0);
    expect(engine.stats().reasons.get('drawn by a host view')).toBe(2);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.6 DOCE-PAGINATION-11.1 keeps a block that takes no room as the same object, counted once', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, hostViews: ['blockquote'] });
    const quote = findNode(parseMarkup(`<blockquote><p>${WORDS}</p></blockquote>`), 'blockquote');
    if (!quote) throw new Error('no quote');
    const first = engine.measureBlock(quote, null);
    expect(engine.measureBlock(quote, null)).toBe(first);
    expect(engine.measureBlock(quote, null)).toBe(first);
    expect(engine.stats()).toMatchObject({ refused: 1 });
    expect(engine.stats().reasons.get('drawn by a host view')).toBe(1);
    // In another scope it is laid out, and refused, again.
    expect(engine.measureBlock(quote, 'other')).not.toBe(first);
    expect(engine.stats().refused).toBe(2);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.11 keeps a block’s lines read with and without inserted words apart', () => {
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const node = paragraph(WORDS);
    const inserted = [{ offset: 4, pieces: ['new '], sides: [0] }];
    const withWords = engine.lines(node, { scope: null, inserted });
    const plain = engine.lines(node, { scope: null });
    expect(plain).not.toBe(withWords);
    expect(engine.lines(node, { scope: null, inserted })).toBe(withWords);
    expect(engine.lines(node, { scope: null })).toBe(plain);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.1 lays a block its host rule sizes out at that size, though a host view draws it', () => {
    const rules: CurrentRules = {
      current: {
        blockquote: {
          size: ({ width, text }) => ({
            height: 10 + text.lines(WORDS, { width: width / 2 }).height,
          }),
        },
      },
    };
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      hostViews: ['blockquote'],
      layoutRules: () => rules.current,
    });
    const quote = findNode(parseMarkup(`<blockquote><p>${WORDS}</p></blockquote>`), 'blockquote');
    if (!quote) throw new Error('no quote');
    const block = engine.measureBlock(quote, null);
    // Its words wrapped on half the column, as the engine lays a paragraph of them out.
    const half = engine.measureBlock(paragraph(WORDS), null);
    expect(block?.height).toBeGreaterThan(10);
    expect(block?.height).toBeGreaterThan((half?.height ?? 0) + 10);
    expect(block?.measurement).toBeUndefined();
    expect(engine.stats().refused).toBe(0);
    // Rules handed in again with the same size keep the size; another `sizeKey` sizes it anew.
    rules.current = { blockquote: { ...rules.current.blockquote } };
    expect(engine.measureBlock(quote, null)).toBe(block);
    rules.current = { blockquote: { size: () => ({ height: 7 }), sizeKey: 2 } };
    expect(engine.measureBlock(quote, null)?.height).toBe(7);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.1 gives a block whose host rule fails no room, and keeps the error for the host', () => {
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      layoutRules: () => ({
        blockquote: {
          size: () => {
            throw new Error('no chart data');
          },
        },
        horizontal_rule: { size: () => ({ height: Number.NaN }) },
      }),
    });
    const quote = findNode(parseMarkup('<blockquote><p>a</p></blockquote>'), 'blockquote');
    const rule = findNode(parseMarkup('<hr>'), 'horizontal_rule');
    if (!quote || !rule) throw new Error('no blocks');
    expect(engine.measureBlock(quote, null)?.height).toBe(0);
    expect(engine.measureBlock(rule, null)?.height).toBe(0);
    expect([...(engine.stats().sizeErrors?.keys() ?? [])]).toEqual([
      'blockquote',
      'horizontal_rule',
    ]);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.1 sets an inline node its host rule sizes on its line at that box, in the line’s width', () => {
    const widths: number[] = [];
    const tall = { width: 30, height: 80, baseline: 70 };
    const rules: CurrentRules = {
      current: {
        mention: {
          size: ({ width }) => {
            widths.push(width);
            return tall;
          },
        },
      },
    };
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      hostViews: ['mention'],
      layoutRules: () => rules.current,
    });
    const person = '<span data-mention-user-id="u1" data-mention-label="Ada">@Ada</span>';
    const node = findNode(parseMarkup(`<p>aaaa ${person} aaaa</p>`), 'paragraph');
    const plain = engine.measureBlock(paragraph('aaaa aaaa'), null);
    if (!node || !plain) throw new Error('no paragraph');
    const sized = engine.measureBlock(node, null);
    // The box raises its line: 70 above the baseline and 10 below it, in the column's width.
    expect(sized?.height).toBeGreaterThanOrEqual(80);
    expect(widths.length).toBeGreaterThan(0);
    expect(new Set(widths)).toEqual(new Set([widths[0]]));
    expect(widths[0]).toBeGreaterThan(400);
    // A failed rule gives the node a box of nothing: the line is as tall as its text alone.
    rules.current = { mention: { size: () => ({ height: -1 }), sizeKey: 'broken' } };
    expect(engine.measureBlock(node, null)?.height).toBe(plain.height);
    expect(engine.stats().sizeErrors?.has('mention')).toBe(true);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.2 DOCE-PAGINATION-14.3 sizes a signature by the library’s rule and keeps its box to draw it in', () => {
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      layoutRules: () => LAYOUT_RULES,
    });
    const signature = '<span data-signature="u1" data-signature-name="Ann Lee"></span>';
    const node = findNode(parseMarkup(`<p>aaaa ${signature}</p>`), 'paragraph');
    const atom = node && findNode(node, 'signature');
    if (!node || !atom) throw new Error('no signature');
    expect(engine.sizedType?.(atom)).toBe(true);
    expect(engine.objectOf?.(atom)).toBeNull();
    const before = engine.objectsVersion?.() ?? 0;
    engine.measureBlock(node, null);
    const box = engine.objectOf?.(atom);
    expect(box).toMatchObject({ inline: true, width: SIGNATURE_DRAWING.width });
    expect(box?.baseline).toBe(box?.height);
    expect(box?.height).toBeGreaterThan(1);
    expect(engine.objectsVersion?.()).toBeGreaterThan(before);
    engine.destroy();
  });

  it('DOCE-PAGINATION-14.1 reports a host rule that sizes the same node twice otherwise', () => {
    let calls = 0;
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      layoutRules: () => ({ horizontal_rule: { size: () => ({ height: (calls += 1) }) } }),
    });
    const rule = findNode(parseMarkup('<hr>'), 'horizontal_rule');
    if (!rule) throw new Error('no rule');
    expect(engine.measureBlock(rule, null)?.height).toBe(0);
    expect(engine.stats().sizeErrors?.get('horizontal_rule')).toMatch(/two sizes/u);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.12 measures a block with a suggestion again in another markup', () => {
    let markup: 'all' | 'final' | 'original' = 'all';
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      markup: () => markup,
    });
    const suggested = paragraph(`aaaa <del data-id="s1">${WORDS}</del>`);
    const plain = paragraph(WORDS);
    const all = engine.measureBlock(suggested, null);
    const kept = engine.measureBlock(plain, null);
    markup = 'final';
    const final = engine.measureBlock(suggested, null);
    expect(final?.height).toBeLessThan(all?.height ?? 0);
    expect(engine.lines(suggested, { scope: null })?.lines).toHaveLength(1);
    // A block without a suggestion keeps its measure in every markup.
    expect(engine.measureBlock(plain, null)).toBe(kept);
    markup = 'original';
    expect(engine.measureBlock(suggested, null)?.height).toBe(all?.height);
    engine.destroy();
  });

  it('DOCE-PAGINATION-11.2 gives the lines it measured a paragraph with, tiling its content', () => {
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
    });
    const node = paragraph(WORDS);
    const table = engine.lines(node, { scope: null });
    const lines = table?.lines ?? [];
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0]?.from).toBe(0);
    expect(lines.at(-1)?.to).toBe(node.content.size);
    expect(lines.slice(1).map((line) => line.from)).toEqual(
      lines.slice(0, -1).map((line) => line.to),
    );
    expect(engine.lines(node, { scope: null })).toBe(table);
    engine.destroy();
  });

  it('DOCE-PAGINATION-12.4 reserves the widths of an inserted word in its block font', () => {
    const fonts: string[] = [];
    const engine = createPagesTextEngine({
      template: BASE_TEMPLATE,
      reserve: (cluster, font) => {
        fonts.push(font);
        return cluster === '\u2603' ? 12 : null;
      },
    });
    expect(engine.insertedReserved(paragraph('kept'), null, 'a\u2603b\u2603 ')).toEqual([
      { from: 1, to: 2, width: 12 },
      { from: 3, to: 4, width: 12 },
    ]);
    // The paragraph's own font, as the inserted word is laid out in.
    expect(new Set(fonts).size).toBe(1);
    expect(fonts[0]).toMatch(/px /u);
    engine.destroy();
    const plain = createPagesTextEngine({
      template: BASE_TEMPLATE,
    });
    expect(plain.insertedReserved(paragraph('kept'), null, '\u2603')).toEqual([]);
    plain.destroy();
  });

  it('DOCE-PAGINATION-10.9 lays blocks out with the template’s numbers, not the page’s stylesheet', () => {
    const { style } = document.documentElement;
    style.setProperty('--de-quote-spacing', '50px');
    const template = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, blocks: { quoteSpacing: '30px' } },
    };
    const engine = createPagesTextEngine({ template });
    const quote = findNode(parseMarkup(`<blockquote><p>${WORDS}</p></blockquote>`), 'blockquote');
    if (!quote) throw new Error('no quote');
    expect(engine.measureBlock(quote, null)).toMatchObject({ marginTop: 30, marginBottom: 30 });
    engine.destroy();
    style.removeProperty('--de-quote-spacing');
  });
});
const engine = () =>
  createPagesTextEngine({
    template: BASE_TEMPLATE,
  });

describe('the engine on page regions', () => {
  const schema = createDocumentSchema();
  const type = (name: string) => {
    const found = schema.nodes[name];
    if (!found) throw new Error(`no ${name}`);
    return found;
  };
  const text = (value: string) => schema.text(value);

  it('DOCE-PAGINATION-11.10 lays a header out with its gap, keeps it by node, and refuses a block', () => {
    const pages = engine();
    const header = type('page_header').create(null, [
      type('paragraph').create(null, text('Header')),
    ]);
    const room = pages.measureRegion(header, null);
    expect(room?.height).toBeGreaterThan(0);
    expect(room?.children).toHaveLength(1);
    expect(pages.measureRegion(header, null)).toBe(room);
    expect(pages.measureRegion(type('page_header').create(), null)).toMatchObject({
      height: 0,
    });
    expect(pages.measureRegion(paragraph(WORDS), null)).toBeNull();
    pages.destroy();
  });

  it('DOCE-PAGINATION-11.10 lays a footer with a template variable out with the text it shows', () => {
    const pages = engine();
    const variable = type('template_variable').create({ variableKey: 'page.current' });
    const footer = type('page_footer').create(null, [
      type('paragraph').create(null, [text('Page '), variable]),
    ]);
    // Without the values, as the text each variable holds.
    expect(pages.measureRegion(footer, null)?.height).toBeGreaterThan(0);
    const first = pages.measureRegion(footer, null, new Map([['page.current', '1']]));
    expect(first?.height).toBeGreaterThan(0);
    expect(pages.measureRegion(footer, null, new Map([['page.current', '1']]))).toBe(first);
    // Another value lays the footer out again.
    const next = pages.measureRegion(footer, null, new Map([['page.current', '12']]));
    expect(next).not.toBe(first);
    expect(next?.height).toBe(first?.height);
    // The lines of its paragraph, laid out with the text the variable shows.
    const [paragraph] = footer.children;
    if (!paragraph) throw new Error('no paragraph');
    const texts = new Map([['page.current', '12']]);
    expect(pages.regionLines(footer, null, texts).get(paragraph)?.lines).toHaveLength(1);
    expect(pages.regionLines(footer, null).get(paragraph)?.lines).toHaveLength(1);
    pages.destroy();
  });

  it("DOCE-PAGINATION-11.2 gives a table's cell paragraphs the lines it lays them out on", () => {
    const pages = engine();
    const cell = (value: string) =>
      type('table_cell').create(null, [type('paragraph').create(null, text(value))]);
    const words = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk';
    const row = type('table_row').create(null, [cell(words), cell('b')]);
    const caption = type('table_caption').create(null, text('Table'));
    const table = type('table').create(null, [row]);
    const figure = type('table_figure').create(null, [caption, table]);
    const lines = pages.nestedLines(figure, null);
    const paragraphs: ProseMirrorNode[] = [];
    figure.descendants((node) => {
      if (node.type.name === 'paragraph') paragraphs.push(node);
      return true;
    });
    expect(paragraphs.map((node) => lines.has(node))).toEqual([true, true]);
    // Laid out in its cell's width, which is narrower than the page's.
    const [wide] = paragraphs;
    if (!wide) throw new Error('no paragraph');
    const own = pages.lines(wide, { scope: null });
    expect(lines.get(wide)?.lines.length).toBeGreaterThan(own?.lines.length ?? 0);
    expect(pages.nestedLines(figure, null)).toBe(lines);
    // None for a container the engine cannot lay out, such as a table figure with no caption.
    const bare = type('table_figure').create(null, [table]);
    expect(pages.nestedLines(bare, null).size).toBe(0);
    pages.destroy();
  });

  it("DOCE-PAGINATION-11.2 lays a container's captions out with the labels the pages show", () => {
    const pages = engine();
    const cell = type('table_cell').create(null, [type('paragraph').create(null, text('b'))]);
    const table = type('table').create(null, [type('table_row').create(null, [cell])]);
    const caption = type('table_caption').create(null, text('Table'));
    const figure = type('table_figure').create(null, [caption, table]);
    const bare = pages.nestedLines(figure, null).get(caption)?.lines[0]?.width ?? 0;
    const labelOf = (node: ProseMirrorNode) => (node === caption ? 'Table 9 - ' : undefined);
    const labelled = pages.nestedLines(figure, null, { labelOf });
    expect(labelled.get(caption)?.lines[0]?.width).toBeGreaterThan(bare);
    expect(pages.nestedLines(figure, null, { labelOf })).toBe(labelled);
    pages.destroy();
  });

  it("DOCE-PAGINATION-11.2 gives a layout section's column paragraphs the lines it lays them out on", () => {
    const pages = engine();
    const words = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm';
    const column = (value: string) =>
      type('layout_column').create(null, [type('paragraph').create(null, text(value))]);
    const item = type('list_item').create(null, [type('paragraph').create(null, text('b'))]);
    const list = type('bullet_list').create(null, [item]);
    const listed = type('layout_column').create(null, [list]);
    const section = type('layout_section').create({ preset: 'thirds' }, [
      column(words),
      listed,
      column(words),
    ]);
    const lines = pages.nestedLines(section, null);
    const paragraphs: ProseMirrorNode[] = [];
    section.descendants((node) => {
      if (node.type.name === 'paragraph') paragraphs.push(node);
      return true;
    });
    // A list's item paragraph in a column too.
    expect(paragraphs.map((node) => lines.has(node))).toEqual([true, true, true]);
    // Laid out in its column's width, a third of the page's less the gaps.
    const [first] = paragraphs;
    if (!first) throw new Error('no paragraph');
    const drawn = lines.get(first);
    const own = pages.lines(first, { scope: null });
    expect(drawn?.width).toBeLessThan((own?.width ?? 0) / 3);
    expect(drawn?.lines.length).toBeGreaterThan(own?.lines.length ?? 0);
    expect(pages.nestedLines(section, null)).toBe(lines);
    pages.destroy();
  });

  it('DOCE-PAGINATION-7.2 DOCE-PAGINATION-11.10 leaves room between entries in page citation order', () => {
    const pages = engine();
    const entry = (id: string) =>
      type('footnote_entry').create({ footnoteId: id }, text(`Note ${id}`));
    const area = type('page_footnotes').create(null, [entry('a'), entry('b')]);
    const room = pages.measureRegion(area, null);
    if (!room) throw new Error('no room');
    const [first, second] = room.children;
    if (!first || !second) throw new Error('no entries');
    const measured = footnoteAreaOf(area, room);
    expect(measured.entries.get('a')).toBeCloseTo(second.top - first.top);
    expect(measured.last?.get('b')).toBeCloseTo(second.bottom - second.top);
    expect(measured.overhead).toBeCloseTo(room.height - (second.bottom - first.top));
    expect(measureFootnoteArea(measured, ['a', 'b'])).toBeCloseTo(room.height);
    expect(measureFootnoteArea(measured, ['b', 'a'])).toBeCloseTo(room.height);
    expect(measureFootnoteArea(measured, ['b'])).toBeCloseTo(
      measured.overhead + second.bottom - second.top,
    );
    pages.destroy();
  });
});

// Served fonts as a host's would be, measured with the fake canvas.
function served(added: string[] = []): ServedFonts {
  const listeners = new Set<() => void>();
  return {
    phase: 'pretext',
    measureContext: () => requireDefined(new OffscreenCanvas(1, 1).getContext('2d'), 'Canvas 2D'),
    watch: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    isFontServed: (family) => family !== 'Lab Serif' || added.includes(family),
    generics: {},
    reserve: () => null,
    files: () => ({ faces: [] }),
    missing: () => undefined,
    drawing: () => ({
      files: { faces: [] },
      drawnFamily: (family) => family,
      drawnFiles: () => ({ faces: [] }),
      adopt: () => undefined,
    }),
    add: (families) => {
      added.push(...families);
      const arrived = families.includes('Lab Serif');
      if (arrived) queueMicrotask(() => listeners.forEach((listener) => listener()));
      return Promise.resolve(arrived);
    },
    destroy: () => undefined,
  };
}

const make = (template: TemplateFile) =>
  holdTextEngine({
    setting: { template: () => template, fonts: Promise.resolve(served()) },
    changed: () => undefined,
  });

describe('holdTextEngine', () => {
  it('DOCE-PAGINATION-14.2 redraws lines and removes old boxes when a host changes its rule on the same page', async () => {
    const person = pageNode('mention', { userId: 'ada', label: 'Ada' });
    const block = pageNode('paragraph', null, [person, documentSchema.text(' wrote this.')]);
    const state = EditorState.create({ doc: pagesDocument([page([block])]) });
    let wide = false;
    const size = ({ width }: { width: number }) => ({ width: wide ? width : 50, height: 20 });
    let rules: LayoutRules = { mention: { size, sizeKey: 'short' } };
    const holder = holdTextEngine({
      setting: {
        template: () => BASE_TEMPLATE,
        fonts: Promise.resolve(served()),
        layoutRules: () => rules,
      },
      changed: () => undefined,
    });
    await holder.loaded;
    const { projection, drain } = mount({ state, textEngine: holder });
    const lines = () => projection.view.dom.querySelector('.de-forced-lines');
    const box = () => projection.view.dom.querySelector('.de-object-box');
    const refresh = () => {
      projection.refresh({ remeasure: true });
      drain();
    };
    try {
      expect(lines()).toHaveAttribute('data-lines', '1');
      expect(box()).toHaveAttribute('data-object-box', 'inline');
      wide = true;
      rules = { mention: { size, sizeKey: 'full' } };
      refresh();
      expect(lines()).toHaveAttribute('data-lines', '2');
      rules = {};
      refresh();
      expect(lines()).toHaveAttribute('data-lines', '1');
      expect(box()).toBeNull();
      expect(holder.engine()?.objectOf(person)).toBeNull();
    } finally {
      projection.destroy();
      holder.destroy();
    }
  });

  it('DOCE-PAGINATION-13.12 records portable template inputs across local font aliases', async () => {
    const portable = {
      ...BASE_TEMPLATE,
      styles: {
        ...BASE_TEMPLATE.styles,
        paragraph: { ...BASE_TEMPLATE.styles?.paragraph, font: 'Lab Sans' },
      },
    };
    const firstTemplate = aliasTemplateFonts(portable, (font) =>
      font === 'Lab Sans' ? 'Lab Sans de-2' : font,
    );
    const secondTemplate = aliasTemplateFonts(portable, (font) =>
      font === 'Lab Sans' ? 'Lab Sans de-4' : font,
    );
    const first = make(firstTemplate);
    const second = make(secondTemplate);
    await Promise.all([first.loaded, second.loaded]);
    expect(first.engine()?.template.styles?.paragraph?.font).toBe('Lab Sans de-2');
    expect(second.engine()?.template.styles?.paragraph?.font).toBe('Lab Sans de-4');
    expect(second.engine()?.inputs()).toEqual(first.engine()?.inputs());
    first.destroy();
    second.destroy();
  });

  it('DOCE-PAGINATION-9.16 lays the pages out in the document language, never the page around them', async () => {
    // The page around the pages names another language, which the engine never reads.
    document.documentElement.lang = 'zh-Hans';
    const holder = holdTextEngine({
      setting: { template: () => BASE_TEMPLATE, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    await holder.loaded;
    // Without the document's, the template's: the base template's English.
    const first = holder.engine();
    expect(first?.language).toBe('en');
    document.documentElement.lang = 'ja';
    expect(holder.engine()).toBe(first);
    holder.destroy();
    let language = 'ja';
    const named = holdTextEngine({
      setting: {
        template: () => BASE_TEMPLATE,
        fonts: Promise.resolve(served()),
        language: () => language,
      },
      changed: () => undefined,
    });
    await named.loaded;
    const japanese = named.engine();
    expect(japanese?.language).toBe('ja');
    expect(named.engine()).toBe(japanese);
    // Another document language makes the engine again (DOCE-PAGINATION-9.7).
    language = 'th';
    const thai = named.engine();
    expect(thai).not.toBe(japanese);
    expect(thai?.language).toBe('th');
    named.destroy();
    document.documentElement.removeAttribute('lang');
  });

  it('DOCE-PAGINATION-11.1 keeps the engine and its laid blocks for an equal copy of its template', async () => {
    // A host that builds its template on each render hands over a new, equal object every time.
    let template: TemplateFile = structuredClone(BASE_TEMPLATE);
    const holder = holdTextEngine({
      setting: { template: () => template, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    await holder.loaded;
    const engine = holder.engine();
    const node = paragraph(WORDS);
    const block = engine?.measureBlock(node, null);
    const version = holder.version();
    template = structuredClone(BASE_TEMPLATE);
    expect(holder.engine()).toBe(engine);
    expect(holder.version()).toBe(version);
    expect(holder.engine()?.measureBlock(node, null)).toBe(block);
    expect(holder.engine()?.stats().laid).toBe(1);
    // Another template makes the engine again.
    template = { ...template, styles: { ...template.styles, paragraph: { size: '20px' } } };
    expect(holder.engine()).not.toBe(engine);
    holder.destroy();
  });

  it('DOCE-PAGINATION-7.17 makes the engine again for a node view the host adds after mount', async () => {
    let views: string[] = [];
    const holder = holdTextEngine({
      setting: {
        template: () => BASE_TEMPLATE,
        fonts: Promise.resolve(served()),
        hostViews: () => views,
      },
      changed: () => undefined,
    });
    await holder.loaded;
    const quote = findNode(parseMarkup(`<blockquote><p>${WORDS}</p></blockquote>`), 'blockquote');
    if (!quote) throw new Error('no quote');
    const first = holder.engine();
    expect(first?.measureBlock(quote, null).height).toBeGreaterThan(0);
    // The same names in another array keep the engine.
    views = [];
    expect(holder.engine()).toBe(first);
    views.push('blockquote');
    const drawn = holder.engine();
    expect(drawn).not.toBe(first);
    expect(drawn?.measureBlock(quote, null).height).toBe(0);
    expect(drawn?.inputs()).not.toEqual(first?.inputs());
    views.push('blockquote');
    expect(holder.engine()).toBe(drawn);
    holder.destroy();
  });

  it('DOCE-EDITOR-1.3 keeps measured blocks when the template identity or host metadata changes', async () => {
    let template: TemplateFile = {
      ...BASE_TEMPLATE,
      sections: [{ name: 'main', extensions: { host: { data: 'original' } } }],
    };
    const holder = holdTextEngine({
      setting: { template: () => template, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    await holder.loaded;
    const node = paragraph(WORDS);
    const engine = requireDefined(holder.engine(), 'text engine');
    const before = engine.measureBlock(node, 'main');
    const version = holder.version();
    template = {
      ...template,
      id: 'new-id',
      name: 'New name',
      parent: 'new-parent',
      extensions: { host: { folder: 'Archive' } },
      sections: [{ name: 'main', extensions: { host: { data: 'updated' } } }],
    };
    const after = requireDefined(holder.engine(), 'text engine');
    expect(holder.version()).toBe(version);
    expect(after.measureBlock(node, 'main')).toBe(before);
    expect(after.stats().laid).toBe(1);
    holder.destroy();
  });

  it('DOCE-PAGINATION-11.12 keeps the engine in another markup, its lines moved', async () => {
    let markup: 'all' | 'final' | 'original' = 'all';
    const holder = holdTextEngine({
      setting: {
        template: () => BASE_TEMPLATE,
        fonts: Promise.resolve(served()),
        markup: () => markup,
      },
      changed: () => undefined,
    });
    await holder.loaded;
    const engine = holder.engine();
    const version = holder.version();
    markup = 'final';
    expect(holder.engine()).toBe(engine);
    expect(holder.version()).toBe(version + 1);
    expect(holder.engine()).toBe(engine);
    expect(holder.version()).toBe(version + 1);
    holder.destroy();
  });

  it('DOCE-PAGINATION-12.13 moves its version when the engine lays provisional math out again, and never back', async () => {
    let template: TemplateFile = BASE_TEMPLATE;
    const holder = holdTextEngine({
      setting: { template: () => template, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    await holder.loaded;
    const engine = holder.engine();
    if (!engine) throw new Error('no engine');
    let atoms = 0;
    Object.assign(engine, { atomsVersion: () => atoms });
    const version = holder.version();
    atoms = 1;
    expect(holder.version()).toBe(version + 1);
    // An engine made again starts its own count; the holder's version still only moves on.
    // Another template makes the engine again.
    template = { ...BASE_TEMPLATE, language: 'fr' };
    expect(holder.engine()).not.toBe(engine);
    expect(holder.version()).toBeGreaterThan(version + 1);
    holder.destroy();
  });

  it('DOCE-PAGINATION-12.5 settles loaded with no engine when the served fonts fail', async () => {
    const failed = Promise.reject(new Error('no fonts'));
    const holder = holdTextEngine({
      setting: { template: () => BASE_TEMPLATE, fonts: failed },
      changed: () => undefined,
    });
    await expect(holder.loaded).resolves.toBeUndefined();
    expect(holder.engine()).toBeNull();
    holder.destroy();
  });

  it('DOCE-PAGINATION-10.7 numbers an engine made again with the last document and footnote mode', async () => {
    let template: TemplateFile = BASE_TEMPLATE;
    const holder = holdTextEngine({
      setting: { template: () => template, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    await holder.loaded;
    const earlier = Array.from(
      { length: 9 },
      (_, index) => `<sup data-footnote-id="earlier-${String(index)}">1</sup>`,
    ).join('');
    const doc = parseMarkup(`<p>Body${earlier}<sup data-footnote-id="a">10</sup></p>`);
    const { nodes } = createDocumentSchema();
    const entry = nodes.footnote_entry?.create({ footnoteId: 'a' }, doc.type.schema.text('Note a'));
    const area = entry && nodes.page_footnotes?.create(null, [entry]);
    if (!area) throw new Error('no footnote area');
    const drawn = () => [...(holder.engine()?.regionLines(area, null).values() ?? [])];
    const engine = holder.engine();
    if (!engine) throw new Error('No engine');
    engine.number(doc);
    const documentNumber = drawn();
    engine.number(doc, 'page');
    const numbered = drawn();
    expect(numbered).not.toEqual(documentNumber);
    // Another template makes the engine again.
    template = { ...BASE_TEMPLATE, language: 'fr' };
    // Drawn before the next layout numbers it, as a region is drawn after the fonts load.
    expect(drawn()).toEqual(numbered);
    holder.destroy();
  });

  it('DOCE-PAGINATION-11.1 loads the engine on first use and makes it again for another template', async () => {
    let template = BASE_TEMPLATE;
    const holder = holdTextEngine({
      setting: { template: () => template, fonts: Promise.resolve(served()) },
      changed: () => undefined,
    });
    expect(holder.engine()).toBeNull();
    await holder.loaded;
    const first = holder.engine();
    expect(first?.template).toBe(BASE_TEMPLATE);
    expect(holder.engine()).toBe(first);
    const version = holder.version();
    template = {
      ...BASE_TEMPLATE,
      styles: { ...BASE_TEMPLATE.styles, paragraph: { size: '20px' } },
    };
    expect(holder.engine()).not.toBe(first);
    expect(holder.version()).toBe(version + 1);
    holder.destroy();
    expect(holder.engine()).toBeNull();
  });

  it('DOCE-HOST-1.14.1 DOCE-PAGINATION-5.6 makes no engine without served fonts, and asks for a new family', async () => {
    const browser = holdTextEngine({
      setting: {
        template: () => BASE_TEMPLATE,
        fonts: Promise.resolve({ phase: 'browser', reason: 'no-shaper' }),
      },
      changed: () => undefined,
    });
    await browser.loaded;
    expect(browser.engine()).toBeNull();
    const added: string[] = [];
    const changed = vi.fn();
    const paragraphStyle = { font: 'Lab Serif' };
    const template = { ...BASE_TEMPLATE, textStyles: { paragraph: paragraphStyle } };
    const holder = holdTextEngine({
      setting: {
        template: () => template,
        fonts: Promise.resolve(served(added)),
      },
      changed,
    });
    await holder.loaded;
    const first = holder.engine();
    expect(added).toEqual(['Lab Serif']);
    await vi.waitFor(() => {
      expect(changed).toHaveBeenCalled();
    });
    expect(holder.engine()).not.toBe(first);
    holder.destroy();
  });
});

function engineOf(measureContext?: () => TextMeasureContext) {
  return createPagesTextEngine({
    template: BASE_TEMPLATE,
    measureContext,
  });
}

// A paragraph's split at two lines, and its fragments' heights as reserved and as laid out alone,
// which is how each fragment is drawn on its page.
function splitAtTwoLines(markup: string) {
  const engine = engineOf();
  const node = paragraph(markup);
  const block = engine.measureBlock(node, null);
  if (!block) throw new Error('not laid out');
  const lines = engine.lines(node, { scope: null })?.lines ?? [];
  const split = splitParagraph(block, (lines[0]?.height ?? 0) * 2 + 0.5);
  if (!split) throw new Error('not split');
  const fragments: LayoutBlock[] = [split.head, ...split.tail];
  const drawn = (fragment: LayoutBlock) => engine.measureBlock(fragment.node, null)?.height;
  const result = {
    node,
    joined: fragments.reduce(
      (content, fragment) => content.append(fragment.node.content),
      fragments[0]?.node.content.cut(0, 0) ?? node.content,
    ),
    reserved: fragments.map((fragment) => fragment.height),
    drawn: fragments.map(drawn),
  };
  engine.destroy();
  return result;
}

describe('split paragraphs on the engine', () => {
  it('DOCE-PAGINATION-11.1 fragments put together give back the paragraph, each reserving the height it draws', () => {
    const split = splitAtTwoLines(`${WORDS} ${WORDS}`);
    expect(split.joined.eq(split.node.content)).toBe(true);
    expect(split.drawn).toEqual(split.reserved);
  });

  it('DOCE-PAGINATION-3.6 DOCE-PAGINATION-11.1 a paragraph of hard breaks split after two lines reserves what each fragment draws', () => {
    const split = splitAtTwoLines('a<br>b<br>c<br>d');
    expect(split.joined.eq(split.node.content)).toBe(true);
    expect(split.drawn).toEqual(split.reserved);
  });
});

// The DOM geometry a layout may read, counted while the engine lays text out, each with a neutral
// value to give: a method's result or a getter's.
const GEOMETRY: readonly (readonly [object, string, 'value' | 'get', () => object | number])[] = [
  [Element.prototype, 'getBoundingClientRect', 'value', () => new DOMRect()],
  [Element.prototype, 'getClientRects', 'value', () => rectList()],
  [Range.prototype, 'getBoundingClientRect', 'value', () => new DOMRect()],
  [Range.prototype, 'getClientRects', 'value', () => rectList()],
  [HTMLElement.prototype, 'offsetWidth', 'get', () => 0],
  [HTMLElement.prototype, 'offsetHeight', 'get', () => 0],
  [Element.prototype, 'clientWidth', 'get', () => 0],
  [Element.prototype, 'clientHeight', 'get', () => 0],
  [window, 'getComputedStyle', 'value', () => document.createElement('div').style],
];

function countGeometryReads(): string[] {
  const reads: string[] = [];
  for (const [owner, name, kind, neutral] of GEOMETRY) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    const read = () => {
      reads.push(name);
      return neutral();
    };
    Object.defineProperty(
      owner,
      name,
      kind === 'get'
        ? { configurable: true, get: read }
        : { configurable: true, writable: true, value: read },
    );
    restores.push(() => {
      if (descriptor) Object.defineProperty(owner, name, descriptor);
      else Reflect.deleteProperty(owner, name);
    });
  }
  return reads;
}

const restores: (() => void)[] = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

// A width source on which an emoji is wider than its font size, as Canvas measures one in Chromium.
function wideEmojiContext(): TextMeasureContext {
  const context: TextMeasureContext = {
    font: '10px sans-serif',
    letterSpacing: '0px',
    textRendering: 'geometricPrecision',
    fontKerning: 'auto',
    measureText(text: string) {
      const size = Number(/(\d+(?:\.\d+)?)px/u.exec(context.font)?.[1] ?? 16);
      let width = 0;
      for (const character of text) {
        if (/\p{Extended_Pictographic}/u.test(character)) width += size * 2;
        else width += character === ' ' ? size / 4 : size / 2;
      }
      return { width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width };
    },
  };
  return context;
}

const TEXT_BLOCKS =
  '<h1>Title 😀</h1><p>Emoji 😀😀😀 👩‍👩‍👧 café <strong>bold</strong> <em>leaning</em> <code>code</code> and words that wrap the line, again and again and again and again.</p>';

describe('prediction reads no DOM', () => {
  // Since fork release 1.0.0-fe.6, Pretext measures emoji from the width source alone once a
  // measure context is set, and reads no span's box (outside review, row 11).
  it('DOCE-PAGINATION-11.1 lays text out, emoji included, without reading any DOM geometry', () => {
    const engine = engineOf(wideEmojiContext);
    const reads = countGeometryReads();
    parseMarkup(TEXT_BLOCKS).forEach((node: ProseMirrorNode) => {
      engine.lines(node, { scope: null });
      engine.measureBlock(node, null);
    });
    engine.destroy();
    expect(reads).toEqual([]);
  });
});
