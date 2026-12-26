import { EditorState } from 'prosemirror-state';
import { Transform } from 'prosemirror-transform';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeCanvas } from '../../test/canvas-fixtures.js';
import { documentSchema, parseMarkup } from '../../test/document-markup.js';
import { footnoteState, note, paragraph as stored } from '../../test/footnote-fixtures.js';
import type { SuggestionMarkup } from '../layout-engine/hidden-suggestions.js';
import {
  BASE_TEMPLATE,
  BASE_TEMPLATE_ID,
  joinFragments,
  layoutPages,
  projectDocument,
  readDocumentFile,
  resolveTemplateFile,
  setPageRegions,
  type StoredNode,
  type StoredSection,
  type TemplateFile,
} from '../model/index.js';
import {
  createLayoutMemory,
  type DocumentLayoutOptions,
  layoutDocument,
  type SectionReport,
} from './layout-document.js';
import type { PageMetric } from './page-metric.js';
import { createPageVariables } from './page-variables.js';
import { createPagesTextEngine } from './text-engine.js';
import type { PagesTextEngine, RegionRoom } from './text-engine-types.js';

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const variable = (key: string): StoredNode => ({ type: 'variable', attrs: { key } });
const line = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

// A long heading that leaves room for some single-digit numerals, but not the counter's box.
const report = (letters: number) => text(`Report ${'A'.repeat(letters)} `);

function templateWith(regions: { header?: StoredNode[]; footer?: StoredNode[] }): TemplateFile {
  const templateFile: TemplateFile = { formatVersion: 1, id: 'numbered-regions' };
  if (regions.header) templateFile.header = { content: regions.header };
  if (regions.footer) templateFile.footer = { content: regions.footer };
  return resolveTemplateFile(templateFile, {
    loadTemplate: (id) => (id === BASE_TEMPLATE_ID ? BASE_TEMPLATE : null),
    baseTemplateId: BASE_TEMPLATE_ID,
  });
}

// A state of a document of one-line paragraphs, with the template's header and footer showing
// their variables, and the room each page laid out in it gave its regions.
function layOut(
  template: TemplateFile,
  paragraphs: number,
  pageHeight: number,
  more: Partial<DocumentLayoutOptions> & {
    regionRoom?: RegionRoomBy;
    storedSection?: Pick<StoredSection, 'name' | 'header' | 'footer'>;
  } = {},
): PageMetric[] {
  const { regionRoom, storedSection, ...options } = more;
  const content = Array.from({ length: paragraphs }, (_, index) => line(text(`Line ${index}`)));
  const { doc } = readDocumentFile(
    { formatVersion: 1, sections: [{ ...storedSection, content }] },
    documentSchema,
  );
  const state = EditorState.create({
    doc: setPageRegions(new Transform(doc), template).doc,
    plugins: [createPageVariables()],
  });
  const real = createPagesTextEngine({
    template,
  });
  const engine: PagesTextEngine = regionRoom
    ? { ...real, measureRegion: (node, scope, texts) => regionRoom(texts) }
    : real;
  const pages: PageMetric[] = [];
  const layout = { ...options, pageHeight, engine, onPage: (page: PageMetric) => pages.push(page) };
  layoutDocument(state, layout);
  layoutDocument(state, { ...layout, onPage: undefined });
  real.destroy();
  return pages;
}

// A region's room by the texts its variables show, standing in for the engine's.
type RegionRoomBy = (texts: ReadonlyMap<string, string> | undefined) => RegionRoom;

// One line paragraph and its spacing, as the engine lays it out under the fake Canvas.
const LINE = 26;

describe('footnote room', () => {
  it('DOCE-PAGINATION-7.2 reserves footnote room only on the page of each paragraph fragment', () => {
    installFakeCanvas();
    const doc = parseMarkup(
      '<div class="pm-section" data-pm-section="true">' +
        '<p>abc<sup data-footnote-id="a"></sup>def<sup data-footnote-id="b"></sup></p>' +
        '<div class="pm-page-footnotes" data-pm-page-footnotes="true">' +
        '<p class="pm-footnote-entry" data-footnote-id="a">First</p>' +
        '<p class="pm-footnote-entry" data-footnote-id="b">Second</p></div></div>',
    );
    const state = EditorState.create({ doc });
    const real = createPagesTextEngine({ template: BASE_TEMPLATE });
    const engine: PagesTextEngine = {
      ...real,
      measureBlock: (node) => ({
        node,
        height: 80,
        marginTop: 0,
        marginBottom: 0,
        measurement: {
          kind: 'text',
          offset: 0,
          lines: { lines: Array.from({ length: 8 }, (_, from) => ({ from, height: 10 })) },
          measure: () => ({ height: 80, lines: 8 }),
        },
      }),
      // The page content's blocks are measured as each block is.
      measureContent(content, scope, inserted) {
        return content.children.map((node) => this.measureBlock(node, scope, inserted));
      },
      measureRegion: (node) =>
        node.type.name === 'page_footnotes'
          ? {
              height: 36,
              gap: 0,
              children: [
                { top: 0, bottom: 18 },
                { top: 18, bottom: 36 },
              ],
            }
          : null,
    };
    const metrics: PageMetric[] = [];
    const [pages] = layoutDocument(state, {
      engine,
      pageHeight: 52,
      onPage: (page) => metrics.push(page),
    });

    expect(pages).toHaveLength(3);
    expect(metrics.map(({ used, footnotes }) => [used, footnotes])).toEqual([
      [30, 0],
      [30, 18],
      [20, 18],
    ]);
    real.destroy();
  });
});
// Synthetic footer geometry to exercise count-dependent rooms with a short document: the taller
// footer at 9 pages makes 10 pages, and the shorter one at 10 makes 9.
const regionRoom: RegionRoomBy = (texts) => {
  const total = texts?.get('page.total');
  const height = total === '9' ? 2 * LINE : LINE;
  return { height, gap: 0, children: [] };
};

// A footer taller the more pages there are: each count lays out more pages than the one before.
const roomOfRegions: RegionRoomBy = (texts) => {
  const total = Number(texts?.get('page.total') ?? 0);
  return { height: Math.min(total * 6, 200), gap: 0, children: [] };
};

describe('headers and footers showing page numbers', () => {
  it('DOCE-PAGINATION-11.10 breaks the body around empty headers and a gap-only footer', () => {
    const unconfigured = templateWith({});
    const template: TemplateFile = {
      ...unconfigured,
      header: { content: [], height: '10px', spacingToContent: '5px' },
      footer: { content: [], spacingToContent: '10px' },
    };
    expect(layOut(unconfigured, 3, 71)).toHaveLength(1);
    const pages = layOut(template, 3, 71);
    expect(pages).toHaveLength(2);
    expect(pages.map(({ header, footer, available }) => [header, footer, available])).toEqual([
      [15, 10, 46],
      [15, 10, 46],
    ]);
  });

  it('DOCE-PAGINATION-11.10 DOCE-TEMPLATES-6.2 uses stored section geometry over configured template rooms', () => {
    const template: TemplateFile = {
      ...templateWith({}),
      header: { content: [], height: '10px', spacingToContent: '5px' },
      sections: [{ name: 'main', footer: { height: '4px', spacingToContent: '6px' } }],
    };
    const pages = layOut(template, 3, 71, {
      storedSection: {
        name: 'main',
        header: { height: '0px', spacingToContent: '0px' },
        footer: { height: '0px', spacingToContent: '0px', inherit: true },
      },
    });
    expect(pages).toHaveLength(2);
    expect(pages.map(({ header, footer, available }) => [header, footer, available])).toEqual([
      [0, 10, 61],
      [0, 10, 61],
    ]);
  });

  beforeEach(() => {
    installFakeCanvas();
    // The test DOM lays nothing out: every region the view draws has some height.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 100, 1),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['header', 'footer'] as const)(
    'DOCE-PAGINATION-5.5 lays the body blocks out again when the %s grows or shrinks',
    (region) => {
      const template = templateWith({ [region]: [line(text('Report'))] });
      const content = ['one', 'two', 'three'].map((value) => line(text(value)));
      const { doc } = readDocumentFile(
        { formatVersion: 1, sections: [{ content }] },
        documentSchema,
      );
      const state = EditorState.create({ doc: setPageRegions(new Transform(doc), template).doc });
      const real = createPagesTextEngine({ template });
      let height = 10;
      const engine: PagesTextEngine = {
        ...real,
        measureRegion: (node) => ({
          height: node.type.name === `page_${region}` ? height : 0,
          gap: 0,
          children: [],
        }),
      };
      const memory = createLayoutMemory();
      const layout = (incremental: boolean) => {
        const pages: PageMetric[] = [];
        layoutDocument(state, {
          pageHeight: 78,
          rules: {},
          engine,
          memory: incremental ? memory : undefined,
          onPage: (page) => pages.push(page),
        });
        return pages;
      };
      // Two of the paragraphs fit on a page beside a 10px region, one beside a 35px region.
      expect(layout(true)).toHaveLength(2);
      height = 35;
      const grown = layout(true);
      expect(grown).toHaveLength(3);
      expect(grown).toEqual(layout(false));
      expect(grown.every(({ used, available }) => used <= available)).toBe(true);
      height = 10;
      const shrunk = layout(true);
      expect(shrunk).toHaveLength(2);
      expect(shrunk).toEqual(layout(false));
      real.destroy();
    },
  );

  it('DOCE-PAGINATION-11.10 reserves the same header room on pages 9 and 10', () => {
    const template = templateWith({ header: [line(report(92), variable('page.current'))] });
    const pages = layOut(template, 12 * 4, 4 * LINE + 36);
    expect(pages.length).toBeGreaterThanOrEqual(10);
    const rooms = pages.map((page) => page.header);
    expect(rooms[8]).toBe(rooms[9]);
    expect(new Set(rooms).size).toBe(1);
    for (const page of pages) {
      expect(page.used).toBeLessThanOrEqual(page.available);
      expect(page.available + page.header + page.footer).toBe(4 * LINE + 36);
    }
  });

  it('DOCE-PAGINATION-11.10 counts a sheet with no body blocks when measuring every header', () => {
    const template = templateWith({
      header: [line(variable('page.current'), text(' of '), variable('page.total'))],
    });
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [{ content: [line(text('Removed'))] }, { content: [line(text('Body'))] }],
      },
      documentSchema,
    );
    const emptied = new Transform(doc);
    doc.descendants((node, pos) => {
      if (node.type.name !== 'paragraph' || node.textContent !== 'Removed') return true;
      emptied.delete(pos, pos + node.nodeSize);
      return false;
    });
    const state = EditorState.create({
      doc: setPageRegions(emptied, template).doc,
      plugins: [createPageVariables()],
    });
    const real = createPagesTextEngine({ template });
    const engine: PagesTextEngine = {
      ...real,
      measureRegion: (node, scope, texts) =>
        node.type.name === 'page_header'
          ? {
              height: 10 * Number(texts?.get('page.current')) + Number(texts?.get('page.total')),
              gap: 0,
              children: [],
            }
          : real.measureRegion(node, scope, texts),
    };
    const memory = createLayoutMemory();
    const headers: number[] = [];
    const sections: SectionReport[] = [];
    const layout = () =>
      layoutDocument(state, {
        pageHeight: 100,
        engine,
        memory,
        onPage: (page) => headers.push(page.header),
        onSection: (section) => sections.push(section),
      });

    expect(
      layout().map((pages) => pages.map((page) => page.map((node) => node.textContent))),
    ).toEqual([[[]], [['Body']]]);
    expect(headers).toEqual([12, 22]);
    layout();
    expect(headers).toEqual([12, 22, 12, 22]);
    expect(sections.slice(2).map(({ pages, pagesLaidOut }) => [pages, pagesLaidOut])).toEqual([
      [1, 0],
      [1, 0],
    ]);
    real.destroy();
  });

  it('DOCE-PAGINATION-11.10 reserves the same footer room on pages 99 and 100', () => {
    const template = templateWith({ footer: [line(report(91), variable('page.current'))] });
    const pages = layOut(template, 102, LINE + 34);
    expect(pages.length).toBeGreaterThanOrEqual(100);
    const rooms = pages.map((page) => page.footer);
    expect(rooms[98]).toBe(rooms[99]);
    expect(new Set(rooms).size).toBe(1);
    expect(new Set(rooms.slice(0, 99)).size).toBe(1);
    for (const page of pages) expect(page.used).toBeLessThanOrEqual(page.available);
  });

  it('DOCE-PAGINATION-11.10 lays the pages out again with the page count they come to', () => {
    // Each footer reserves enough room for a four-digit counter even with fewer pages.
    const template = templateWith({ footer: [line(report(92), variable('page.total'))] });
    const pages = layOut(template, 9 * 2 + 1, 2 * LINE + 34);
    expect(pages.length).toBeGreaterThanOrEqual(10);
    const rooms = new Set(pages.map((page) => page.footer));
    expect(rooms.size).toBe(1);
    const [room] = rooms;
    const single = layOut(templateWith({ footer: [line(report(92), text('1'))] }), 1, 400);
    expect(room).toBeGreaterThan(single[0]?.footer ?? Infinity);
  });

  it('DOCE-PAGINATION-5.5 DOCE-PAGINATION-11.10 matches a cold layout after removing body text under a footer counter', () => {
    const template = templateWith({ footer: [line(report(92), variable('page.total'))] });
    const memory = createLayoutMemory();
    const height = 2 * LINE + 36;
    expect(layOut(template, 28, height, { memory })).toHaveLength(14);

    const cold = layOut(template, 27, height);
    expect(cold).toHaveLength(14);
    expect(layOut(template, 27, height, { memory })).toEqual(cold);
  });

  it('DOCE-PAGINATION-11.10 reuses every page of a layout that settled on its page count', () => {
    const template = templateWith({ footer: [line(report(92), variable('page.total'))] });
    const memory = createLayoutMemory();
    const sections: SectionReport[] = [];
    layOut(template, 9 * 2 + 1, 2 * LINE + 36, {
      memory,
      onSection: (section) => sections.push(section),
    });
    const [first, again] = sections;
    expect(first?.pagesLaidOut).toBeGreaterThan(0);
    expect(again).toMatchObject({ pagesLaidOut: 0, pages: first?.pages });
    expect(memory.pages).toEqual([first?.pages]);
  });

  it('DOCE-PAGINATION-11.10 leaves room for both counts when the page count flips between two', () => {
    const template = templateWith({ footer: [line(variable('page.total'))] });
    const memory = createLayoutMemory();
    const pages = layOut(template, 76, 280, { regionRoom, memory });
    expect(memory.pages).toEqual([9, 10]);
    // Every page takes the taller room, so the count drawn, whichever it is, fits its footer.
    for (const page of pages) expect(page.footer).toBe(2 * LINE);
    expect(pages.length).toBe(10);
  });

  it('DOCE-PAGINATION-11.10 says why when the page count still moves after its last pass', () => {
    const template = templateWith({ footer: [line(variable('page.total'))] });
    const reasons: string[] = [];
    layOut(template, 76, 276, {
      regionRoom: roomOfRegions,
      onUnsettled: (reason) => reasons.push(reason),
    });
    expect(reasons).toEqual([
      'the page count moved after 3 passes',
      'the page count moved after 3 passes',
    ]);
  });
});

describe('region rooms across passes', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-11.10 lays a "page X of Y" footer out once for each page and count', () => {
    const template = templateWith({
      footer: [line(text('Page '), variable('page.current'), text(' of '), variable('page.total'))],
    });
    let calls = 0;
    const pages = layOut(template, 30 * 4, 4 * LINE + 36, {
      regionRoom: () => {
        calls += 1;
        return { height: LINE, gap: 0, children: [] };
      },
    });
    expect(pages.length).toBe(40);
    // Two layouts of 40 pages, each footer laid out once for each page and page count a layout
    // tries, however often its passes read it: 246 times when every read laid it out again.
    expect(calls).toBe(166);
  });
});

describe('blocks the engine cannot lay out', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-11.1 lays out again only the page an edit reaches, between two blocks the engine refuses', () => {
    // A host draws quotes with a node view of its own and no rule sizes them: the engine refuses
    // them, and they take no room.
    const quote: StoredNode = { type: 'blockquote', content: [line(text('Quoted'))] };
    const lines = Array.from({ length: 60 }, (_, index) => line(text(`Line ${String(index)}`)));
    const content = [quote, ...lines, quote];
    const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE, hostViews: ['blockquote'] });
    const memory = createLayoutMemory();
    const layout = (state: EditorState) => {
      const sections: SectionReport[] = [];
      layoutDocument(state, {
        pageHeight: 4 * LINE,
        engine,
        memory,
        onSection: (section) => sections.push(section),
      });
      return sections[0];
    };
    const state = EditorState.create({ doc });
    const first = layout(state);
    expect(first?.pages).toBeGreaterThan(10);
    const before = engine.stats().refused;
    expect(before).toBe(2);
    // Typing on a page near the end: the refused quotes are the blocks they were.
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text === 'Line 50') at = pos + node.nodeSize;
      return at < 0;
    });
    const edited = layout(state.apply(state.tr.insertText(', typed', at)));
    expect(edited?.pages).toBe(first?.pages);
    expect(edited?.pagesLaidOut).toBeLessThanOrEqual(2);
    expect(engine.stats().refused).toBe(before);
    engine.destroy();
  });
});

// A small seeded generator, so a failing case can be run again.
function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1_103_515_245 + 12_345) % 2_147_483_648;
    return value / 2_147_483_648;
  };
}
const words = (count: number) => Array.from({ length: count }, () => 'word').join(' ');

describe('pages after an edit that adds a page', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-5.5 reuses the later pages once one starts where an old page did, whatever its index', () => {
    const lengths = random(5);
    // A page break after every fortieth paragraph, where the pages after an edit start again
    // where they did.
    const content = Array.from({ length: 400 }, (_, index): StoredNode[] => [
      line(text(words(10 + Math.floor(lengths() * 80)))),
      ...(index % 40 === 39 ? [{ type: 'pageBreak' }] : []),
    ]).flat();
    const { doc } = readDocumentFile({ formatVersion: 1, sections: [{ content }] }, documentSchema);
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const memory = createLayoutMemory();
    const layout = (state: EditorState) => {
      const sections: SectionReport[] = [];
      layoutDocument(state, {
        pageHeight: 12 * LINE,
        engine,
        memory,
        onSection: (section) => sections.push(section),
      });
      return sections[0];
    };
    const state = EditorState.create({ doc });
    const first = layout(state);
    let at = -1;
    let seen = 0;
    doc.descendants((node, pos) => {
      if (node.type.name === 'paragraph' && (seen += 1) === 10) at = pos + node.nodeSize - 1;
      return at < 0;
    });
    // A page's worth of words more in the tenth paragraph: the pages up to the next page break are
    // laid out again, and none after it.
    const edited = layout(state.apply(state.tr.insertText(` ${words(600)}`, at)));
    expect(edited?.pages).toBeGreaterThan(first?.pages ?? 0);
    expect(edited?.pagesLaidOut).toBeLessThanOrEqual(8);
    engine.destroy();
  });
});

const fill = (pages: readonly PageMetric[]) =>
  pages.map(({ used, footnotes }) => ({ used: Math.round(used), notes: footnotes > 0 }));

// The pages of one section, laid out with the real engine under the fake Canvas.
function pagesOf(
  content: StoredNode[],
  footnoteNumbering: 'document' | 'page' = 'document',
): PageMetric[] {
  const state = footnoteState(content);
  const paged = EditorState.create({
    doc: setPageRegions(new Transform(state.doc), BASE_TEMPLATE).doc,
    plugins: state.plugins,
  });
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
  const pages: PageMetric[] = [];
  layoutDocument(paged, {
    pageHeight: 300,
    engine,
    footnoteNumbering,
    onPage: (page) => pages.push(page),
  });
  engine.destroy();
  return pages;
}

const repeatedWords = (word: string, count: number) =>
  Array.from({ length: count }, () => word).join(' ');

describe('footnote room of a split paragraph', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it.each(['document', 'page'] as const)(
    'DOCE-PAGINATION-7.2 leaves the room of a footnote cited at a paragraph’s end only on its page, numbered by %s',
    (numbering) => {
      const plain = fill(pagesOf([stored(text(repeatedWords('word', 400)))], numbering));
      const noted = fill(
        pagesOf(
          [stored(text(repeatedWords('word', 400)), note('a', repeatedWords('note', 200)))],
          numbering,
        ),
      );
      expect(plain).toHaveLength(2);
      // The first page takes as much of the paragraph as it does without the footnote.
      expect(noted[0]).toEqual(plain[0]);
      expect(noted.at(-1)?.notes).toBe(true);
      expect(noted.slice(0, -1).every((page) => !page.notes)).toBe(true);
    },
  );

  it.each(['document', 'page'] as const)(
    'DOCE-PAGINATION-7.2 leaves the room on the page that holds a mid-paragraph marker, numbered by %s',
    (numbering) => {
      const plain = fill(
        pagesOf(
          [stored(text(repeatedWords('word', 600)), text(repeatedWords('more', 600)))],
          numbering,
        ),
      );
      const noted = fill(
        pagesOf(
          [
            stored(
              text(repeatedWords('word', 600)),
              note('a', repeatedWords('note', 40)),
              text(` ${repeatedWords('more', 600)}`),
            ),
          ],
          numbering,
        ),
      );
      const marked = noted.findIndex((page) => page.notes);
      expect(marked).toBeGreaterThan(0);
      // The pages before the marker's give up no room for it.
      expect(noted.slice(0, marked)).toEqual(plain.slice(0, marked));
      expect(noted.filter((page) => page.notes)).toHaveLength(1);
    },
  );
});

describe('code longer than a page', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-3.3 DOCE-PAGINATION-5.1 splits one code line longer than a page across pages that hold it', () => {
    const code = 'x'.repeat(8000);
    const { doc } = readDocumentFile(
      {
        formatVersion: 1,
        sections: [
          {
            content: [{ type: 'code_block', content: [text(code)] }, line(text('after'))],
          },
        ],
      },
      documentSchema,
    );
    const state = EditorState.create({
      doc: setPageRegions(new Transform(doc), BASE_TEMPLATE).doc,
    });
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const pages: PageMetric[] = [];
    const laid = layoutDocument(state, {
      pageHeight: 300,
      engine,
      onPage: (page) => pages.push(page),
    });
    engine.destroy();
    expect(pages.length).toBeGreaterThan(2);
    expect(pages.every(({ used, available }) => used <= available)).toBe(true);
    const parts = (laid[0] ?? []).flat().filter((node) => node.type.name === 'code_figure');
    const codes = parts.map((figure) => figure.lastChild);
    expect(codes.map((each) => each?.textContent).join('')).toBe(code);
    expect(codes.slice(1).every((each) => each?.attrs.codeLineContinued === true)).toBe(true);
    expect(codes.every((each) => each?.attrs.codeLineStart === 1)).toBe(true);
  });

  it('DOCE-PAGINATION-3.3 fits a blank line between code fragments without counting it twice', () => {
    const source = 'a\n\nb\nc';
    const node = documentSchema.node('code_block', null, [documentSchema.text(source)]);
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const block = engine.measureBlock(node, null);
    const row = engine.lines(node, { scope: null });
    if (!row?.lines[0]) throw new Error('Code has no measured row');
    const height = row.overhead + row.lines[0].height;
    const pages = layoutPages([block], { pageHeight: height });
    const parts = pages.flat().map((part) => ({
      text: part.node.textContent,
      number: part.node.attrs.codeLineStart,
      continuation: part.node.attrs.codeLineContinued,
      height: part.height,
      drawn: engine.measureBlock(part.node, null).height,
    }));
    engine.destroy();
    expect(parts).toEqual(
      ['a', '', 'b', 'c'].map((text, index) => ({
        text,
        number: index + 1,
        continuation: false,
        height,
        drawn: height,
      })),
    );
    expect(joinFragments(pages.flat().map((part) => part.node))[0]?.textContent).toBe(source);
  });

  it('DOCE-PAGINATION-3.3 numbers a wrapped code line that starts on the page after a blank line', () => {
    const source = `\n${'x'.repeat(512)}`;
    const node = documentSchema.node('code_block', null, [documentSchema.text(source)]);
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const block = engine.measureBlock(node, null);
    const row = engine.lines(node, { scope: null });
    if (!row?.lines[0]) throw new Error('Code has no measured row');
    const height = row.overhead + row.lines[0].height;
    const pages = layoutPages([block], { pageHeight: height });
    engine.destroy();
    const [blank, next, wrapped] = pages.flat().map((part) => part.node);
    expect(blank?.textContent).toBe('');
    expect(next?.attrs).toMatchObject({ codeLineStart: 2, codeLineContinued: false });
    expect(wrapped?.attrs).toMatchObject({ codeLineStart: 2, codeLineContinued: true });
    expect(joinFragments(pages.flat().map((part) => part.node))[0]?.textContent).toBe(source);
  });

  it('DOCE-PAGINATION-3.3 splits before a terminal newline and reserves its caret line', () => {
    const node = documentSchema.node('code_block', null, [documentSchema.text('a\nb\nc\n')]);
    const engine = createPagesTextEngine({ template: BASE_TEMPLATE });
    const block = engine.measureBlock(node, null);
    const row = engine.lines(node, { scope: null });
    if (!row?.lines[0]) throw new Error('Code has no measured row');
    // The text before the last newline fits, but its caret row makes the whole block too tall.
    const lineHeight = row.lines[0].height;
    const height = row.overhead + 2 * lineHeight;
    const pages = layoutPages([block], { pageHeight: height + lineHeight });
    const parts = pages.flat();
    const drawn = parts.map((part) => engine.measureBlock(part.node, null).height);
    engine.destroy();
    expect(parts.map((part) => part.node.textContent)).toEqual(['a\nb', 'c\n']);
    expect(parts.map((part) => part.height)).toEqual([height, height]);
    expect(drawn).toEqual([height, height]);
  });
});
const inserted = (node: StoredNode): StoredNode => ({
  ...node,
  marks: [{ type: 'insertion', attrs: { id: 's0000001', author: 'other' } }],
});

// The footnote room of each page, laid out in a markup, and the entries the pages hold.
function footnotesIn(markup: SuggestionMarkup) {
  const state = footnoteState([stored(text('Cited '), inserted(note('a', 'A suggested note.')))]);
  const paged = EditorState.create({
    doc: setPageRegions(new Transform(state.doc), BASE_TEMPLATE).doc,
    plugins: state.plugins,
  });
  const engine = createPagesTextEngine({ template: BASE_TEMPLATE, markup: () => markup });
  const pages: PageMetric[] = [];
  const sections = layoutDocument(paged, {
    pageHeight: 300,
    engine,
    onPage: (page) => pages.push(page),
  });
  const hidden = engine.hiddenSuggestion?.() ?? null;
  const projected = projectDocument(paged.doc, sections, { hidden });
  const entries: string[] = [];
  projected.descendants((node) => {
    if (node.type.name === 'footnote_entry') entries.push(String(node.attrs.footnoteId));
    return true;
  });
  engine.destroy();
  return { room: pages.map((page) => page.footnotes > 0), entries };
}

describe('footnotes a markup hides', () => {
  beforeEach(() => {
    installFakeCanvas();
  });

  it('DOCE-PAGINATION-11.12 leaves no room and no entry for a footnote cited only in a suggestion the markup hides', () => {
    expect(footnotesIn('all')).toEqual({ room: [true], entries: ['a'] });
    expect(footnotesIn('final')).toEqual({ room: [true], entries: ['a'] });
    expect(footnotesIn('original')).toEqual({ room: [false], entries: [] });
  });
});

describe('container footnotes', () => {
  it.each(['document', 'page'] as const)(
    'DOCE-PAGINATION-2.7 DOCE-PAGINATION-7.2 fits a list before its notes, numbered by %s',
    (footnoteNumbering) => {
      installFakeCanvas();
      const content = Array.from({ length: 8 }, (_, index) => ({
        type: 'listItem',
        content: [
          stored(
            text('Claim ' + String(index)),
            note('f' + String(1_000_000 + index), 'Long note'),
          ),
        ],
      }));
      const state = footnoteState([{ type: 'bulletList', content }]);
      const real = createPagesTextEngine({ template: BASE_TEMPLATE });
      // The 144px body fits the 930px page many times over. Each note takes a further 135px.
      const engine: PagesTextEngine = {
        ...real,
        measureRegion: (node) =>
          node.type.name === 'page_footnotes'
            ? {
                height: 1080,
                gap: 0,
                children: content.map((_, index) => ({
                  top: index * 135,
                  bottom: (index + 1) * 135,
                })),
              }
            : null,
      };
      const memory = createLayoutMemory();
      const run = () => {
        const metrics: PageMetric[] = [];
        const pages = layoutDocument(state, {
          engine,
          pageHeight: 930,
          footnoteNumbering,
          memory,
          onPage: (metric) => metrics.push(metric),
        });
        expect(pages.flat().map((page) => page[0]?.childCount)).toEqual([6, 2]);
        expect(metrics.map((page) => page.footnotes)).toEqual([810, 270]);
        expect(metrics.some((page) => page.overflow)).toBe(false);
        return pages;
      };
      expect(run()).toEqual(run());
      real.destroy();
    },
  );

  it('DOCE-PAGINATION-2.7 keeps an indivisible first note visible and flags just its own page', () => {
    installFakeCanvas();
    const state = footnoteState([
      {
        type: 'blockquote',
        content: [
          stored(text('First'), note('f1234567', 'Note')),
          stored(text('Second')),
          stored(text('Third')),
        ],
      },
    ]);
    const real = createPagesTextEngine({ template: BASE_TEMPLATE });
    const engine: PagesTextEngine = {
      ...real,
      measureRegion: (node) =>
        node.type.name === 'page_footnotes'
          ? { height: 150, gap: 0, children: [{ top: 0, bottom: 150 }] }
          : null,
    };
    const metrics: PageMetric[] = [];
    const pages = layoutDocument(state, {
      engine,
      pageHeight: 100,
      onPage: (metric) => metrics.push(metric),
    });
    expect(pages.flat().map((page) => page[0]?.nodeSize)).toHaveLength(2);
    expect(pages.flat().map((page) => page[0]?.textContent)).toEqual(['First', 'SecondThird']);
    expect(metrics.map((page) => [page.footnotes, Boolean(page.overflow)])).toEqual([
      [150, true],
      [0, false],
    ]);
    real.destroy();
  });
});
