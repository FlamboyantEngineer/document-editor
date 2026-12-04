import type { Page } from '@playwright/test';
import type { RegressionDocumentName } from '../labs/src/regression/regression-documents.js';
import type { FragmentEdge, RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import type { DocumentFile, StoredNode } from '../src/model/index.js';
import { openScale, SIZE } from './budgets.js';
import { expect, test, waitForLab } from './fixtures.js';

// The pagination regression scenarios (specs/LABS.md DOCE-LABS-4): the regression set's documents
// laid out in the regression lab, read from the pages it draws and edited at their fragment
// boundaries. A scenario the editor does not pass yet is an expected failure naming its gap in the
// port plan (`test.fail`, with the gap as an annotation); when the gap's work lands, the scenario
// passes, Playwright reports the expected failure as passing unexpectedly, and its mark comes off.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

async function openDocument(
  page: Page,
  name: RegressionDocumentName,
  { layout = 'page' }: { layout?: string } = {},
) {
  await page.goto(`regression.html?document=${name}&layout=${layout}`);
  await waitForLab(page);
}

// Waits for the pages to settle after a change: a moment for the change to reach the editor, then
// its layout state.
const settle = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    return window.stressLab.whenSettled();
  });

// ---------------------------------------------------------------------------------------------
// Reading the pages

/** A heading on a page, its number as the reference stylesheet draws it before its text. */
interface HeadingRead {
  readonly level: number;
  readonly label: string;
  readonly text: string;
}

/** A block at the top level of a page's content. */
interface BlockRead {
  readonly tag: string;
  readonly id: string | null;
  readonly part: number | null;
  /** How many lines the block's fragment shows on the page, for a paragraph. */
  readonly lines: number;
}

/** A page as the reader sees it. */
interface PageRead {
  readonly section: string | null;
  readonly width: number;
  readonly height: number;
  /** Whether the page's content runs past its bottom. */
  readonly overflows: boolean;
  readonly blocks: readonly BlockRead[];
  readonly headings: readonly HeadingRead[];
  /** The numbers of each ordered list fragment's items, as the stylesheet's counters draw them. */
  readonly lists: readonly { id: string | null; part: number; numbers: number[] }[];
  readonly tables: readonly {
    id: string | null;
    part: number;
    headerRows: number;
    bodyRows: string[];
    caption: string | null;
    /** Whether the stylesheet shows the caption on this part. */
    captionShown: boolean;
  }[];
  readonly code: readonly { id: string | null; part: number; lineStart: number; lines: string[] }[];
  /** The footnote marks in the page's text and its footnote entries, with their numbers. */
  readonly footnoteMarks: readonly { id: string; number: string }[];
  readonly footnoteEntries: readonly { id: string; number: string }[];
  readonly header: string;
  readonly footer: string;
}

// Reads every page of the document editor. It runs in the page, so it holds everything it uses.
// Counters are followed in document order without nested scopes, which is how the reference
// stylesheet uses them; an ordered list's own counter is followed inside the list.
function readPages(): PageRead[] {
  const counters = new Map<string, number>();
  const pairs = (value: string, initial: number) => {
    const out: [string, number][] = [];
    const words = value === 'none' ? [] : value.trim().split(/\s+/);
    for (let index = 0; index < words.length; index += 1) {
      const name = words[index] ?? '';
      const next = Number(words[index + 1]);
      if (Number.isFinite(next) && words[index + 1] !== undefined && name !== '') {
        out.push([name, next]);
        index += 1;
      } else if (name !== '') out.push([name, initial]);
    }
    return out;
  };
  const apply = (style: CSSStyleDeclaration, into: Map<string, number>) => {
    for (const [name, value] of pairs(style.counterReset, 0)) into.set(name, value);
    for (const [name, value] of pairs(style.counterIncrement, 1))
      into.set(name, (into.get(name) ?? 0) + value);
    for (const [name, value] of pairs(style.counterSet, 0)) into.set(name, value);
  };
  const roman = (value: number) => {
    const numerals: [number, string][] = [
      [1000, 'm'],
      [900, 'cm'],
      [500, 'd'],
      [400, 'cd'],
      [100, 'c'],
      [90, 'xc'],
      [50, 'l'],
      [40, 'xl'],
      [10, 'x'],
      [9, 'ix'],
      [5, 'v'],
      [4, 'iv'],
      [1, 'i'],
    ];
    let rest = value;
    let out = '';
    for (const [amount, numeral] of numerals) {
      while (rest >= amount) {
        out += numeral;
        rest -= amount;
      }
    }
    return out;
  };
  const alpha = (value: number) => {
    let rest = value;
    let out = '';
    while (rest > 0) {
      rest -= 1;
      out = String.fromCharCode(97 + (rest % 26)) + out;
      rest = Math.floor(rest / 26);
    }
    return out;
  };
  const formatted = (value: number, style: string) => {
    // The reference stylesheet names its own counter styles after the built-in ones (`de-lower-roman`).
    if (style.endsWith('lower-roman')) return roman(value);
    if (style.endsWith('upper-roman')) return roman(value).toUpperCase();
    if (/lower-(alpha|latin)$/.test(style)) return alpha(value);
    if (/upper-(alpha|latin)$/.test(style)) return alpha(value).toUpperCase();
    return String(value);
  };
  const label = (content: string) => {
    if (content === 'none' || content === 'normal') return '';
    const tokens = content.matchAll(
      /"((?:[^"\\]|\\.)*)"|counter\(\s*([\w-]+)\s*(?:,\s*([\w-]+)\s*)?\)/g,
    );
    return [...tokens]
      .map(([, text, name, style]) =>
        name ? formatted(counters.get(name) ?? 0, style ?? 'decimal') : (text ?? ''),
      )
      .join('');
  };
  const content = document.querySelector('.de-document-editor__content');
  const headings = new Map<Element, string>();
  for (const element of content?.querySelectorAll('*') ?? []) {
    apply(getComputedStyle(element), counters);
    if (/^H[1-6]$/.test(element.tagName)) {
      apply(getComputedStyle(element, '::before'), counters);
      headings.set(element, label(getComputedStyle(element, '::before').content));
    }
  }
  const part = (element: Element) => Number(element.getAttribute('data-split-part-index') ?? 0);
  const listNumbers = (list: Element) => {
    const own = new Map<string, number>();
    apply(getComputedStyle(list), own);
    return [...list.children].map((item) => {
      apply(getComputedStyle(item), own);
      return own.get('ordered-list') ?? 0;
    });
  };
  const isHeaderRow = (row: Element) =>
    row.children.length > 0 && [...row.children].every((cell) => cell.tagName === 'TH');
  const text = (element: Element | null) => element?.textContent?.trim() ?? '';
  return [...(content?.querySelectorAll('.pm-page') ?? [])].map((page) => {
    const body = page.querySelector<HTMLElement>('.pm-page-content');
    const box = page.getBoundingClientRect();
    return {
      section: page.closest('.pm-section')?.getAttribute('data-section-name') ?? null,
      width: Math.round(box.width),
      height: Math.round(box.height),
      overflows: body ? body.scrollHeight > body.clientHeight + 1 : false,
      blocks: [...(body?.children ?? [])].map((block) => {
        const lineHeight = Number.parseFloat(getComputedStyle(block).lineHeight);
        return {
          tag: block.tagName.toLowerCase(),
          id: block.getAttribute('data-id'),
          part: block.hasAttribute('data-split-part-index') ? part(block) : null,
          lines:
            block.tagName === 'P' && lineHeight > 0
              ? Math.round(block.getBoundingClientRect().height / lineHeight)
              : 0,
        };
      }),
      headings: [...(body?.querySelectorAll('h1, h2, h3, h4, h5, h6') ?? [])].map((heading) => ({
        level: Number(heading.tagName.slice(1)),
        label: headings.get(heading) ?? '',
        text: text(heading),
      })),
      lists: [...(body?.querySelectorAll(':scope > ol') ?? [])].map((list) => ({
        id: list.getAttribute('data-id'),
        part: part(list),
        numbers: listNumbers(list),
      })),
      tables: [...(body?.querySelectorAll(':scope > .doc-table-figure > table') ?? [])].map(
        (table) => {
          const rows = [...table.querySelectorAll(':scope > tbody > tr, :scope > thead > tr')];
          // The caption before the table, a later part's showing the caption's text it repeats.
          const line = table.parentElement?.querySelector(':scope > .doc-caption-line') ?? null;
          const repeated = line?.querySelector('[data-continued-text]') ?? null;
          return {
            id: table.getAttribute('data-id'),
            part: part(table),
            headerRows: rows.filter(isHeaderRow).length,
            bodyRows: rows
              .filter((row) => !isHeaderRow(row))
              .map((row) => row.getAttribute('data-id') ?? ''),
            caption: repeated
              ? repeated.getAttribute('data-continued-text')
              : line
                ? text(line)
                : null,
            captionShown: line !== null && getComputedStyle(line).display !== 'none',
          };
        },
      ),
      code: [...(body?.querySelectorAll('pre') ?? [])].map((code) => ({
        id: code.getAttribute('data-id'),
        part: part(code),
        lineStart: Number(code.getAttribute('data-code-line-start') ?? 1),
        lines: (code.querySelector('code')?.textContent ?? code.textContent ?? '').split('\n'),
      })),
      footnoteMarks: [...(body?.querySelectorAll('sup[data-footnote-id]') ?? [])].map((mark) => ({
        id: mark.getAttribute('data-footnote-id') ?? '',
        number: text(mark),
      })),
      footnoteEntries: [...page.querySelectorAll('.pm-footnote-entry[data-footnote-id]')].map(
        (entry) => ({
          id: entry.getAttribute('data-footnote-id') ?? '',
          number: text(entry.querySelector('.pm-footnote-entry-number')),
        }),
      ),
      header: text(page.querySelector('.pm-page-header')),
      footer: text(page.querySelector('.pm-page-footer')),
    };
  });
}

const pagesOf = (page: Page) => page.evaluate(readPages);

/** A number in lower-case Roman numerals, up to 89. */
function roman(value: number): string {
  const numerals = [
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ] as const;
  let rest = value;
  let out = '';
  for (const [amount, numeral] of numerals) {
    while (rest >= amount) {
      out += numeral;
      rest -= amount;
    }
  }
  return out;
}

/** Every page holds its content: none runs past its bottom. */
function expectPagesHoldContent(pages: readonly PageRead[]) {
  const overflowing = pages.flatMap((each, index) => (each.overflows ? [index + 1] : []));
  expect(overflowing, 'pages whose content runs past their bottom').toEqual([]);
}

// ---------------------------------------------------------------------------------------------
// Reading the stored document

const storedOf = (page: Page) =>
  page.evaluate(() => window.regressionLab.stored()) as Promise<DocumentFile>;

// The stored document without element ids, which a new element takes at random.
function withoutIds(file: DocumentFile): unknown {
  return JSON.parse(
    JSON.stringify(file, (key, value: unknown) =>
      key === 'id' || key === 'elementId' ? undefined : value,
    ),
  );
}

function storedNodes(file: DocumentFile, type: string): StoredNode[] {
  const found: StoredNode[] = [];
  const walk = (nodes: readonly StoredNode[]) => {
    for (const node of nodes) {
      if (node.type === type) found.push(node);
      walk(node.content ?? []);
    }
  };
  for (const section of file.sections) walk(section.content);
  return found;
}

// ---------------------------------------------------------------------------------------------
// Scenarios

const ALL_DOCUMENTS: readonly { name: RegressionDocumentName; pages: number }[] = [
  { name: 'blockquotes', pages: 2 },
  { name: 'caption-numbering', pages: 5 },
  { name: 'code-block-stress', pages: 4 },
  { name: 'code-blocks', pages: 3 },
  { name: 'empty-sections', pages: 3 },
  { name: 'footnote-heavy', pages: 4 },
  { name: 'footnote-numbers-per-page', pages: 1 },
  { name: 'footnotes-in-structures', pages: 1 },
  { name: 'heading-keep-with-next', pages: 4 },
  { name: 'inline-code-lines', pages: 1 },
  { name: 'list-split-stress', pages: 12 },
  { name: 'long-bullet-list-with-nesting', pages: 2 },
  { name: 'long-mixed', pages: 20 },
  { name: 'long-ordered-list', pages: 2 },
  { name: 'mixed-geometry', pages: 6 },
  { name: 'mixed-geometry-repeated-sections', pages: 5 },
  { name: 'nested-lists', pages: 1 },
  { name: 'oversized-blocks', pages: 12 },
  { name: 'page-breaks-and-rules', pages: 4 },
  { name: 'regions-and-footnotes', pages: 6 },
  { name: 'roman-and-alpha-numbering', pages: 6 },
  { name: 'roman-numbering-coverage', pages: 16 },
  { name: 'roman-numbering-stress', pages: 4 },
  { name: 'table-both-header-modes', pages: 8 },
  { name: 'table-long-headerless', pages: 8 },
  { name: 'table-long-repeated-header', pages: 10 },
  { name: 'table-long-single-header', pages: 10 },
  { name: 'table-merged-cells', pages: 1 },
  { name: 'table-rich-cells', pages: 1 },
];

test.describe('regression lab', () => {
  for (const { name, pages: least } of ALL_DOCUMENTS) {
    test(`DOCE-LABS-4.1 DOCE-PAGINATION-2.1 lays ${name} out on pages that hold their content`, async ({
      lab,
      page,
    }) => {
      await openDocument(page, name);
      const pages = await pagesOf(page);
      expect(pages.length).toBeGreaterThanOrEqual(least);
      expectPagesHoldContent(pages);
      await expect(page.getByRole('group', { name: 'Document status' })).toContainText(
        `of ${String(pages.length)}`,
      );
      expect(lab.errors).toEqual([]);
    });
  }

  test('DOCE-LABS-4.1 shows the document the Document picker names', async ({ lab, page }) => {
    await lab.open('regression');
    await page.getByRole('combobox', { name: 'Document' }).selectOption('long-ordered-list');
    await expect(page).toHaveURL(/document=long-ordered-list/);
    await expect(page.locator('.de-document-editor__content')).toContainText('Check 80:');
  });
});

// The edit matrix: the same key at the same place gives the same stored document whether the
// block is split across pages or shown whole in the web layout.
interface MatrixCell {
  readonly document: RegressionDocumentName;
  readonly type: string;
  readonly edge: FragmentEdge;
  readonly key: 'type' | 'Enter' | 'Backspace' | 'Delete';
  /** The gap and why, while the cell fails. */
  readonly fails?: string;
}

const BLOCKS: readonly { document: RegressionDocumentName; type: string; name: string }[] = [
  { document: 'oversized-blocks', type: 'paragraph', name: 'a paragraph' },
  { document: 'oversized-blocks', type: 'list_item', name: 'a list item' },
  { document: 'long-ordered-list', type: 'ordered_list', name: 'an ordered list' },
  { document: 'long-bullet-list-with-nesting', type: 'bullet_list', name: 'a nested list' },
  { document: 'table-long-repeated-header', type: 'table', name: 'a table with a repeated header' },
  { document: 'table-long-single-header', type: 'table', name: 'a table with one header' },
  { document: 'table-long-headerless', type: 'table', name: 'a table without a header' },
  { document: 'code-blocks', type: 'code_block', name: 'a code block' },
  { document: 'blockquotes', type: 'blockquote', name: 'a quote' },
];

const EDITS: readonly Pick<MatrixCell, 'edge' | 'key'>[] = [
  { edge: 'head-end', key: 'type' },
  { edge: 'continuation-start', key: 'type' },
  { edge: 'head-end', key: 'Enter' },
  { edge: 'continuation-start', key: 'Enter' },
  { edge: 'head-end', key: 'Delete' },
  { edge: 'continuation-start', key: 'Backspace' },
];

async function press(page: Page, key: MatrixCell['key']) {
  if (key === 'type') await page.keyboard.type('ZQ');
  else await page.keyboard.press(key);
  await settle(page);
}

// Presses the same key at a fragment boundary on the pages, then at the same place in the whole
// block, and expects both to give the same document.
async function expectEditAcross(
  page: Page,
  { block, edit }: { block: (typeof BLOCKS)[number]; edit: (typeof EDITS)[number] },
) {
  await openDocument(page, block.document);
  const caret = await page.evaluate(
    ([type, edge]) => window.regressionLab.caretAtFragment(type, edge),
    [block.type, edit.edge] as const,
  );
  expect(caret, `a split ${block.type}`).not.toBeNull();
  await press(page, edit.key);
  const paged = await storedOf(page);
  expectPagesHoldContent(await pagesOf(page));

  await openDocument(page, block.document, { layout: 'web' });
  const inText = await page.evaluate(
    (at) => window.regressionLab.caretAtJoined(at),
    caret?.joined ?? 0,
  );
  expect(inText, 'the caret is in a text block of the whole document').toBe(true);
  await press(page, edit.key);
  expect(withoutIds(paged)).toEqual(withoutIds(await storedOf(page)));
}

const titleOf = (block: (typeof BLOCKS)[number], edit: (typeof EDITS)[number]) => {
  const where = edit.edge === 'head-end' ? "a head fragment's end" : "a continuation's start";
  return `${edit.key === 'type' ? 'types' : `presses ${edit.key}`} at ${where} of ${block.name} as in the whole block`;
};

test.describe('split-paragraph repagination matrix', () => {
  for (const block of BLOCKS) {
    for (const edit of EDITS) {
      test(`DOCE-LABS-4.2 DOCE-EDITING-2.4 DOCE-PAGINATION-3.5 DOCE-PAGINATION-7.17 ${titleOf(block, edit)}`, async ({
        page,
      }) => {
        await expectEditAcross(page, { block, edit });
      });
    }
  }
});

test.describe('caret across a re-layout', () => {
  // The page holding the browser's caret, and the text before it in its text node.
  const caretOf = (page: Page) =>
    page.evaluate(() => {
      const selection = getSelection();
      const node = selection?.anchorNode ?? null;
      const shown = node instanceof Element ? node : (node?.parentElement ?? null);
      const pages = [...document.querySelectorAll('.pm-page')];
      const on = shown?.closest('.pm-page') ?? null;
      const before = node?.textContent?.slice(0, selection?.anchorOffset ?? 0) ?? '';
      return { page: on ? pages.indexOf(on) : -1, before };
    });

  test("DOCE-PAGINATION-7.17 DOCE-EDITOR-1.4 keeps the caret in a continuation's text as the pages are laid out again", async ({
    page,
  }) => {
    await openDocument(page, 'oversized-blocks');
    const caret = await page.evaluate(() =>
      window.regressionLab.caretAtFragment('paragraph', 'continuation-start'),
    );
    expect(caret, 'a split paragraph').not.toBeNull();
    // Typed at the continuation's start, the text goes there, and the caret after it.
    await page.keyboard.type('ZQ');
    await settle(page);
    const typed = await caretOf(page);
    expect(typed.before).toBe('ZQ');
    expect(typed.page).toBeGreaterThan(0);
    // Each layout after the next keys keeps it on that page, after what was typed.
    for (const key of ['X', 'Y']) {
      await page.keyboard.type(key);
      await settle(page);
      typed.before += key;
      expect(await caretOf(page)).toEqual(typed);
    }
  });
});

// Each top-level quote's planned height on the pages, in order, its split parts summed.
const quoteHeights = (page: Page) =>
  page.evaluate(() => {
    const heights: number[] = [];
    const quotes = document.querySelectorAll<HTMLElement>(
      '.de-document-editor__content .pm-page-content > [data-debug-type="blockquote"]',
    );
    for (const quote of quotes) {
      const height = Number(quote.dataset.debugHeight);
      const part = Number(quote.dataset.splitPartIndex ?? 0);
      if (part > 0) heights.push((heights.pop() ?? 0) + height);
      else heights.push(height);
    }
    return heights;
  });

test.describe('host views on the projection', () => {
  test('DOCE-LABS-4.2 DOCE-PAGINATION-7.17 DOCE-PAGINATION-14.1 sizes blocks a host view draws by its layout rule', async ({
    page,
  }) => {
    await page.goto('regression.html?document=blockquotes&layout=page&debug');
    await waitForLab(page);
    const plain = await quoteHeights(page);
    await page.goto('regression.html?document=blockquotes&layout=page&debug&hostViews');
    await waitForLab(page);
    await expect(page.locator('.pm-page blockquote[data-host-view]').first()).toBeVisible();
    // Under the editor's own providers, and drawn only on the pages: nothing renders the document
    // a second time to measure it.
    await expect(page.locator('.pm-page blockquote[data-in-editor="false"]')).toHaveCount(0);
    await expect(page.locator('.de-document-editor .ProseMirror')).toHaveCount(1);
    // Each quote takes the box the host's rule gives it, its view's padding above and below its
    // text, moved whole, and every page holds what it shows.
    const hosted = await quoteHeights(page);
    expect(hosted).toHaveLength(plain.length);
    for (const [index, height] of hosted.entries()) {
      expect(height, `quote ${String(index + 1)}`).toBeGreaterThan(plain[index] ?? 0);
    }
    expectPagesHoldContent(await pagesOf(page));
  });
});

test.describe('cell colours', () => {
  test("DOCE-SCHEMA-3.5 colours a cell's paragraphs with the cell's text colour, on the pages and in print", async ({
    page,
  }) => {
    await openDocument(page, 'minimal-paragraph');
    const cell = (value: string, attrs: Record<string, unknown> = {}) => ({
      type: 'tableCell',
      attrs,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: value }] }],
    });
    const file = {
      formatVersion: 1,
      sections: [
        {
          content: [
            {
              type: 'table',
              content: [
                { type: 'caption', content: [] },
                {
                  type: 'tableRow',
                  content: [cell('red', { color: '#cc0000' }), cell('plain')],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as DocumentFile;
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await waitForLab(page);
    await settle(page);
    const read = () =>
      [...document.querySelectorAll('.pm-page-content td > p')].map(
        (paragraph) => getComputedStyle(paragraph).color,
      );
    const [red, plain] = await page.evaluate(read);
    expect(red).toBe('rgb(204, 0, 0)');
    expect(plain).not.toBe(red);
    const html = await page.evaluate(
      (href) => window.regressionLab.snapshot({ stylesheets: [href] }) ?? '',
      new URL('build/reference.css', page.url()).href,
    );
    const printed = await page.context().newPage();
    await printed.setContent(html);
    await printed.emulateMedia({ media: 'print' });
    expect(await printed.evaluate(read)).toEqual([red, plain]);
    await printed.close();
  });
});

test.describe('figures taller than the page', () => {
  test('DOCE-PAGINATION-10.4 draws a figure taller than the page within its page, caption and footer included, on the pages and in both prints', async ({
    page,
  }) => {
    await openDocument(page, 'minimal-paragraph');
    const pixel =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const paragraph = (text: string) => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    });
    const file = {
      formatVersion: 1,
      sections: [
        {
          content: [
            paragraph('Before the figure.'),
            {
              type: 'figure',
              attrs: { src: pixel, alt: 'Tall', width: 500, height: 9000 },
              content: [{ type: 'caption', content: [{ type: 'text', text: 'Tall' }] }],
            },
            paragraph('After the figure.'),
          ],
        },
      ],
    } as unknown as DocumentFile;
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await waitForLab(page);
    await settle(page);
    // Where the figure's page ends its content, and where the figure, its image and caption and
    // the page's footer end, from the page's top.
    const read = () => {
      const figure = document.querySelector('.pm-page-content figure');
      const sheet = figure?.closest('.pm-page');
      if (!figure || !sheet) return null;
      const top = sheet.getBoundingClientRect().top;
      const bottom = (element: Element | null | undefined) =>
        element ? element.getBoundingClientRect().bottom - top : 0;
      const style = getComputedStyle(sheet);
      return {
        contentEnd: sheet.getBoundingClientRect().height - Number.parseFloat(style.paddingBottom),
        figure: bottom(figure),
        image: figure.querySelector('.doc-figure-image')?.getBoundingClientRect().height ?? 0,
        caption: bottom(figure.querySelector('.doc-figure-caption-slot')),
        footer: bottom(sheet.querySelector('.pm-page-footer')),
      };
    };
    const drawn = await page.evaluate(read);
    expect(drawn).not.toBeNull();
    if (!drawn) return;
    expect(drawn.image).toBeGreaterThan(100);
    expect(drawn.image).toBeLessThan(9000);
    for (const end of [drawn.figure, drawn.caption, drawn.footer]) {
      expect(end).toBeLessThanOrEqual(drawn.contentEnd + 0.5);
    }
    const href = new URL('build/reference.css', page.url()).href;
    const prints = await page.evaluate(
      (stylesheet) => [
        window.regressionLab.snapshot({ stylesheets: [stylesheet] }) ?? '',
        window.regressionLab.layoutPrint({ stylesheets: [stylesheet] }) ?? '',
      ],
      href,
    );
    for (const html of prints) {
      expect(html).not.toBe('');
      const printed = await page.context().newPage();
      await printed.setContent(html);
      await printed.emulateMedia({ media: 'print' });
      const shown = await printed.evaluate(read);
      expect(shown?.image).toBeCloseTo(drawn.image, 1);
      expect(shown?.caption).toBeLessThanOrEqual((shown?.contentEnd ?? 0) + 0.5);
      expect(shown?.footer).toBeLessThanOrEqual((shown?.contentEnd ?? 0) + 0.5);
      await printed.close();
    }
  });
});

test.describe('unserved characters', () => {
  test('DOCE-HOST-1.14.3 tells the host the characters no served face draws, with their script, and nothing for text it serves', async ({
    page,
  }) => {
    await openDocument(page, 'minimal-paragraph');
    expect(await page.evaluate(() => window.regressionLab.unserved())).toEqual([]);
    const file = {
      formatVersion: 1,
      sections: [
        {
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Latin text, then مرحبا' }] },
          ],
        },
      ],
    } as unknown as DocumentFile;
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await waitForLab(page);
    await settle(page);
    await expect
      .poll(() => page.evaluate(() => window.regressionLab.unserved()))
      .toContainEqual({ characters: expect.stringContaining('م'), scripts: ['Arabic'] });
    const told = await page.evaluate(() => window.regressionLab.unserved());
    expect(told.map(({ characters }) => characters).join('')).not.toMatch(/[A-Za-z]/);
  });
});

test.describe('list split stress', () => {
  test('DOCE-LABS-4.3 DOCE-PAGINATION-4.1 splits a long ordered list between items, each item once', async ({
    page,
  }) => {
    await openDocument(page, 'long-ordered-list');
    const pages = await pagesOf(page);
    const fragments = pages.flatMap((each) => each.lists);
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.map(({ part }) => part)).toEqual(fragments.map((_, index) => index));
    expect(fragments.reduce((sum, { numbers }) => sum + numbers.length, 0)).toBe(80);
    expectPagesHoldContent(pages);
  });

  test('DOCE-LABS-4.3 DOCE-PAGINATION-4.1 numbers a split ordered list on from page to page on the projection (DOCE-PAGINATION-7.17)', async ({
    page,
  }) => {
    await openDocument(page, 'long-ordered-list');
    const numbers = (await pagesOf(page)).flatMap((each) =>
      each.lists.flatMap((list) => list.numbers),
    );
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });

  test('DOCE-PAGINATION-4.1 numbers a list nested in a continuation or a list starting past 1 from its own start, on the pages and in print', async ({
    page,
  }) => {
    await openDocument(page, 'minimal-paragraph');
    const text = (value: string) => ({ type: 'text', text: value });
    const item = (value: string, ...nested: StoredNode[]) => ({
      type: 'listItem',
      content: [{ type: 'paragraph', content: [text(value)] }, ...nested],
    });
    const nested = { type: 'orderedList', content: [item('nested first'), item('nested second')] };
    const file = {
      formatVersion: 1,
      sections: [
        {
          content: [
            {
              type: 'orderedList',
              attrs: { start: 3 },
              content: [item('three', nested), item('four')],
            },
            {
              type: 'orderedList',
              content: Array.from({ length: 70 }, (_, index) =>
                index === 60
                  ? item(`item ${String(index + 1)}`, nested)
                  : item(`item ${String(index + 1)}`),
              ),
            },
          ],
        },
      ],
    } as unknown as DocumentFile;
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await waitForLab(page);
    await settle(page);
    // Each nested list's first number, as its own counter starts it, and the long list's parts.
    const read = () =>
      [...document.querySelectorAll('ol ol')].map(
        (list) =>
          Number(/ordered-list (-?\d+)/u.exec(getComputedStyle(list).counterReset)?.[1] ?? 0) + 1,
      );
    const parts = await page.evaluate(
      () => document.querySelectorAll('.pm-page-content > ol[data-split-part-index]').length,
    );
    expect(parts).toBeGreaterThan(1);
    expect(await page.evaluate(read)).toEqual([1, 1]);
    const html = await page.evaluate(
      (href) => window.regressionLab.snapshot({ stylesheets: [href] }) ?? '',
      new URL('build/reference.css', page.url()).href,
    );
    const printed = await page.context().newPage();
    await printed.setContent(html);
    await printed.emulateMedia({ media: 'print' });
    expect(await printed.evaluate(read)).toEqual([1, 1]);
    await printed.close();
  });

  for (const name of [
    'long-bullet-list-with-nesting',
    'oversized-blocks',
    'list-split-stress',
  ] as const) {
    test(`DOCE-LABS-4.3 DOCE-PAGINATION-4.2 splits the lists of ${name} and shows every item`, async ({
      page,
    }) => {
      await openDocument(page, name);
      expectPagesHoldContent(await pagesOf(page));
      const stored = storedNodes(await storedOf(page), 'listItem').map((item) => item.attrs?.id);
      const shown = await page
        .locator('.de-document-editor__content li[data-id]')
        .evaluateAll((all) => all.map((item) => item.getAttribute('data-id')));
      expect(new Set(shown)).toEqual(new Set(stored));
      expect(
        await page.locator('.de-document-editor__content li[data-split-part-index]').count(),
      ).toBeGreaterThan(0);
    });
  }

  test('DOCE-LABS-4.3 DOCE-PAGINATION-4.3 draws no empty line where a split item continues', async ({
    page,
  }) => {
    await openDocument(page, 'long-bullet-list-with-nesting');
    const empty = await page
      .locator('.de-document-editor__content li[data-orphaned-list-continuation] > p:first-child')
      .evaluateAll(
        (all) =>
          all.filter((each) => !each.textContent && each.getBoundingClientRect().height > 0).length,
      );
    expect(empty).toBe(0);
  });
});

// Every page of the editor: how far what it holds reaches past its content box, and each list part
// on it, with its direct items, whether it ends the page, the room left below it then, and how
// far each item's first line sits below the item's top. It runs in the page.
function readListPages() {
  const content = document.querySelector('.de-document-editor__content');
  return [...(content?.querySelectorAll('.pm-page') ?? [])].map((page) => {
    const style = getComputedStyle(page);
    const bottom =
      page.getBoundingClientRect().bottom -
      Number.parseFloat(style.paddingBottom) -
      Number.parseFloat(style.borderBottomWidth);
    const body = page.querySelector('.pm-page-content');
    const reach = Math.max(
      ...[...page.children, body?.lastElementChild ?? page]
        .filter((each) => each.getClientRects().length > 0)
        .map((each) => each.getBoundingClientRect().bottom),
    );
    const lists = [...(body?.querySelectorAll(':scope > :is(ol, ul)') ?? [])].map((list) => {
      const items = [...list.children];
      return {
        id: list.getAttribute('data-id') ?? '',
        part: Number(list.getAttribute('data-split-part-index') ?? -1),
        items: items.length,
        last: list === body?.lastElementChild,
        spare: bottom - list.getBoundingClientRect().bottom,
        firstItem: items[0]?.getBoundingClientRect().height ?? 0,
        // Measured from the item's first child drawn with a box, past hidden markers.
        firstLines: items.map((item) => {
          const first = [...item.children].find((each) => each.getClientRects().length > 0);
          return Math.abs(
            (first?.getBoundingClientRect().top ?? 0) - item.getBoundingClientRect().top,
          );
        }),
      };
    });
    return { over: reach - bottom, lists };
  });
}

test.describe('short lists at scale', () => {
  test('DOCE-LABS-2.4 DOCE-PAGINATION-2.2 DOCE-PAGINATION-4.1 DOCE-PAGINATION-4.2 lays out 100 pages of short lists, packed, once, and edits them locally', async ({
    lab,
    page,
  }) => {
    // A 100-page document takes longer than the usual test time to open under load.
    test.setTimeout(120_000);
    await openScale(lab, page, SIZE.shortLists100);
    const pages = await page.evaluate(readListPages);
    expect(pages.length).toBeGreaterThanOrEqual(100);
    // Nothing reaches past a page's content box, and each list holds eight items or fewer.
    expect(pages.flatMap((each, index) => (each.over > 1 ? [index + 1] : []))).toEqual([]);
    const parts = pages.flatMap((each) => each.lists);
    expect(Math.max(...parts.map(({ items }) => items))).toBeLessThanOrEqual(8);
    // Split lists go on in order, and a page a list continues from has no room for its next item.
    const split = parts.filter(({ part }) => part >= 0);
    expect(split.length).toBeGreaterThan(50);
    for (const [index, each] of pages.entries()) {
      const end = each.lists.at(-1);
      const next = pages[index + 1]?.lists[0];
      if (!end?.last || end.part < 0 || next?.id !== end.id) continue;
      expect(next.part, `part after page ${String(index + 1)}`).toBe(end.part + 1);
      expect(end.spare, `room left on page ${String(index + 1)}`).toBeLessThan(next.firstItem);
    }
    // Each item's marker sits on its first line: no item starts with an empty line.
    expect(parts.flatMap(({ firstLines }) => firstLines).filter((gap) => gap > 1)).toEqual([]);
    // The pages lay out once: nothing more after they settle.
    const settled = await page.evaluate(() => window.stressLab.layoutStats());
    expect(settled?.overflowPages).toBe(0);
    await page.waitForTimeout(1000);
    expect(await page.evaluate(() => window.stressLab.layoutStats())).toEqual(settled);
    // A click in an item of a later part edits that item, and measures that block alone.
    const item = page
      .locator('.de-document-editor__content :is(ol, ul)[data-split-part-index="1"] > li > p')
      .nth(5);
    await item.scrollIntoViewIfNeeded();
    const before = (await item.textContent()) ?? '';
    const end = await item.evaluate((paragraph) => {
      const text = paragraph.lastChild as Text;
      const range = document.createRange();
      range.setStart(text, text.length - 1);
      range.setEnd(text, text.length);
      const box = range.getBoundingClientRect();
      return { x: box.right - 1, y: box.top + box.height / 2 };
    });
    await page.mouse.click(end.x, end.y);
    await page.keyboard.type('Q');
    await expect(item).toContainText(`${before}Q`);
    await page.evaluate(() => window.stressLab.whenSettled());
    await page.waitForTimeout(300);
    const after = await page.evaluate(() => window.stressLab.layoutStats());
    expect((after?.blocksMeasured ?? 0) - (settled?.blocksMeasured ?? 0)).toBeLessThanOrEqual(1);
    expect(after?.pagesRebuilt).toBe(settled?.pagesRebuilt);
  });
});

test.describe('table fragment stress', () => {
  const tableFragments = async (page: Page, name: RegressionDocumentName) => {
    await openDocument(page, name);
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    return pages.flatMap((each) => each.tables).filter(({ bodyRows }) => bodyRows.length > 0);
  };

  for (const { name, rows, header } of [
    { name: 'table-long-repeated-header', rows: 150, header: 'every' },
    { name: 'table-long-single-header', rows: 150, header: 'first' },
    { name: 'table-long-headerless', rows: 120, header: 'none' },
  ] as const) {
    test(`DOCE-LABS-4.4 DOCE-PAGINATION-4.5 splits ${name} between rows, each row once, the header on ${header === 'every' ? 'every page' : header === 'first' ? 'the first page' : 'no page'}`, async ({
      page,
    }) => {
      const fragments = await tableFragments(page, name);
      expect(fragments.length).toBeGreaterThan(3);
      const ids = fragments.flatMap(({ bodyRows }) => bodyRows);
      expect(ids.length).toBe(new Set(ids).size);
      expect(ids.length).toBeGreaterThanOrEqual(rows);
      expect(fragments.map(({ headerRows }) => headerRows)).toEqual(
        fragments.map((_, index) =>
          header === 'every' || (header === 'first' && index === 0) ? 1 : 0,
        ),
      );
    });
  }

  test('DOCE-LABS-4.4 DOCE-PAGINATION-4.5 repeats the caption only with a repeated header', async ({
    page,
  }) => {
    const single = await tableFragments(page, 'table-long-single-header');
    expect(single.length).toBeGreaterThan(1);
    expect(single.map(({ captionShown }) => captionShown)).toEqual(
      single.map((_, index) => index === 0),
    );
    const repeated = await tableFragments(page, 'table-long-repeated-header');
    expect(repeated.length).toBeGreaterThan(1);
    expect(repeated.every(({ captionShown, caption }) => captionShown && caption)).toBe(true);
  });

  test('DOCE-PAGINATION-7.9 keeps typing in the repeated table header on the later page', async ({
    page,
  }) => {
    await openDocument(page, 'table-long-repeated-header');
    const content = page.locator('.de-document-editor__content');
    const cell = '> tbody > tr:first-child > th:nth-child(2)';
    const headers = content.locator(`table[data-id] ${cell}`);
    const later = content.locator(`table[data-split-part-index="1"] ${cell}`);
    const copies = await headers.count();
    expect(copies).toBeGreaterThan(1);
    await expect(later).toHaveText('Reading');
    await later.scrollIntoViewIfNeeded();
    await later.click();
    await page.keyboard.press('End');
    const caretInLater = () =>
      later.evaluate((cell) => {
        const selection = cell.ownerDocument.getSelection();
        return selection?.isCollapsed === true && cell.contains(selection.anchorNode);
      });
    const expectHeader = async (text: string) => {
      await expect(headers).toHaveText(Array.from({ length: copies }, () => text));
      await expect
        .poll(
          async () =>
            storedNodes(await storedOf(page), 'text').filter((node) => node.text === text).length,
        )
        .toBe(1);
    };
    await expect.poll(caretInLater).toBe(true);
    await page.keyboard.type('X');
    await expectHeader('ReadingX');
    await expect.poll(caretInLater).toBe(true);

    const layouts = () => page.evaluate(() => window.stressLab.layoutStats()?.layouts ?? 0);
    const before = await layouts();
    await page.evaluate(() => {
      window.regressionLab.snapshot({ markup: 'final' });
    });
    await settle(page);
    expect(await layouts()).toBeGreaterThan(before);
    await expect.poll(caretInLater).toBe(true);
    await page.keyboard.type('Y');
    await expectHeader('ReadingXY');
    await expect.poll(caretInLater).toBe(true);
  });

  test('DOCE-LABS-4.4 DOCE-TABLES-2.4 previews a dragged column on every part of a split table', async ({
    page,
  }) => {
    await openDocument(page, 'table-long-single-header');
    const parts = page.locator('.de-document-editor__content table[data-id]');
    const id = await parts.first().getAttribute('data-id');
    if (!id) throw new Error('The table has no id');
    const ownParts = page.locator(`.de-document-editor__content table[data-id="${id}"]`);
    const originalCount = await ownParts.count();
    expect(originalCount).toBeGreaterThan(3);
    const storedRows = async () => {
      const table = storedNodes(await storedOf(page), 'table').find(
        (node) => node.attrs?.id === id,
      );
      return table?.content?.filter((node) => node.type === 'tableRow') ?? [];
    };
    const originalRows = (await storedRows()).map((row) => row.attrs?.id);
    expect(originalRows.length).toBeGreaterThan(3);
    // The width of each part's first body cell.
    const widths = () =>
      ownParts.evaluateAll((all) =>
        all.map((table) =>
          Math.round(table.querySelector('tbody td')?.getBoundingClientRect().width ?? 0),
        ),
      );
    const cell = ownParts.first().locator('tbody td').first();
    await cell.scrollIntoViewIfNeeded();
    const box = await cell.boundingBox();
    if (!box) throw new Error('The table is not drawn');
    const border = { x: box.x + box.width - 1, y: box.y + box.height / 2 };
    await page.mouse.move(border.x - 10, border.y);
    await page.mouse.move(border.x, border.y, { steps: 3 });
    await page.mouse.down();
    await page.mouse.move(border.x + 40, border.y, { steps: 6 });
    // Halfway through the drag, every part shows the new width.
    const during = await widths();
    const previewWidth = during[0];
    expect(previewWidth).toBeGreaterThan(Math.round(box.width) + 30);
    expect(during).toHaveLength(originalCount);
    expect([...new Set(during)]).toEqual([previewWidth]);
    await page.mouse.up();
    expect(await settle(page)).toBe('settled');
    // The committed widths can rewrap cells and change the number of parts.
    const committed = await widths();
    expect(committed.length).toBeGreaterThan(3);
    expect([...new Set(committed)]).toEqual([previewWidth]);

    const rows = await storedRows();
    expect(rows.map((row) => row.attrs?.id)).toEqual(originalRows);
    expect(rows.map((row) => row.content?.[0]?.attrs?.colwidth)).toEqual(
      rows.map(() => [previewWidth]),
    );
  });

  test('DOCE-LABS-4.4 lays out both header modes, merged cells and rich cells', async ({
    page,
  }) => {
    const both = await tableFragments(page, 'table-both-header-modes');
    expect(new Set(both.map(({ id }) => id)).size).toBe(2);
    for (const name of ['table-merged-cells', 'table-rich-cells'] as const) {
      expect((await tableFragments(page, name)).length).toBeGreaterThan(0);
    }
  });
});

test.describe('footnote areas', () => {
  test("DOCE-PAGINATION-11.10 draws a footnote area at its template's numbers", async ({
    page,
  }) => {
    await page.goto('regression.html?document=footnote-heavy&layout=page');
    await waitForLab(page);
    const areas = await page
      .locator('.de-document-editor__content .pm-page-footnotes')
      .evaluateAll((all) =>
        all
          .filter((area) => area.children.length > 1)
          .map((area) => {
            const style = getComputedStyle(area);
            // A length the area's custom properties give, in pixels, as the area resolves it.
            const pixels = (length: string) => {
              const probe = document.createElement('div');
              probe.style.cssText = `position: absolute; height: ${length}`;
              area.append(probe);
              const height = probe.getBoundingClientRect().height;
              probe.remove();
              return height;
            };
            const boxes = [...area.children].map((entry) => entry.getBoundingClientRect());
            const box = area.getBoundingClientRect();
            const gaps = boxes
              .slice(1)
              .map((entry, index) => entry.top - (boxes[index]?.bottom ?? 0));
            return {
              border: Number.parseFloat(style.borderTopWidth) || 0,
              spacing: pixels('var(--doc-footnote-entry-spacing)'),
              above: (boxes[0]?.top ?? 0) - box.top,
              below: box.bottom - (boxes.at(-1)?.bottom ?? 0),
              room: pixels(
                'calc(var(--doc-footnote-separator-thickness) + var(--doc-footnote-spacing-to-content))',
              ),
              gaps,
            };
          }),
      );
    expect(areas.length).toBeGreaterThan(0);
    for (const area of areas) {
      // No border to round per screen: the separator is painted in the area's padding.
      expect(area.border).toBe(0);
      expect(area.above).toBeCloseTo(area.room, 1);
      expect(area.below).toBeCloseTo(0, 1);
      for (const gap of area.gaps) expect(gap).toBeCloseTo(area.spacing, 1);
    }
  });
});

test.describe('code block stress', () => {
  test('DOCE-LABS-4.5 DOCE-PAGINATION-3.3 splits a long listing at line breaks, each line once and numbered on', async ({
    page,
  }) => {
    await openDocument(page, 'code-blocks');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const fragments = pages.flatMap((each) => each.code).filter(({ lines }) => lines.length > 40);
    expect(fragments.length).toBeGreaterThan(1);
    let next = 1;
    const lines: string[] = [];
    for (const fragment of fragments) {
      expect(fragment.lineStart).toBe(next);
      next += fragment.lines.length;
      lines.push(...fragment.lines);
    }
    expect(lines.filter((line) => line.includes('reading = sensor.read'))).toHaveLength(150);
  });

  test('DOCE-LABS-4.5 DOCE-PAGINATION-3.3 splits long linked and authored code over pages', async ({
    page,
  }) => {
    await openDocument(page, 'code-block-stress');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    // The pages each linked block shows on, by the order the document stores them in.
    const linked = storedNodes(await storedOf(page), 'linkedCode').map((node) => node.attrs?.id);
    const shownOn = await page
      .locator('.de-document-editor__content .pm-page')
      .evaluateAll((all) =>
        all.map((each) =>
          [...each.querySelectorAll('[data-id].linked-code-block')].map((block) =>
            block.getAttribute('data-id'),
          ),
        ),
      );
    const pageCountOf = (id: unknown) => shownOn.filter((ids) => ids.includes(String(id))).length;
    // One page; the whole file, the range from line 120 and the block after prose split.
    expect(linked.map(pageCountOf).map((count) => count > 1)).toEqual([false, true, true, true]);
    // The block after prose starts on a page that holds other content before it.
    const mid = shownOn.findIndex((ids) => ids.includes(String(linked[3])));
    expect(pages[mid]?.blocks.length ?? 0).toBeGreaterThan(1);
    // The long authored blocks split, each fragment numbering its lines on from the last.
    const authored = new Map<string, { lineStart: number; lines: string[] }[]>();
    for (const fragment of pages.flatMap((each) => each.code)) {
      if (fragment.id) authored.set(fragment.id, [...(authored.get(fragment.id) ?? []), fragment]);
    }
    const split = [...authored.values()].filter((fragments) => fragments.length > 1);
    expect(split.length).toBe(2);
    for (const fragments of split) {
      let next = 1;
      for (const fragment of fragments) {
        expect(fragment.lineStart).toBe(next);
        next += fragment.lines.length;
      }
    }
  });

  test('DOCE-LABS-4.5 DOCE-PAGINATION-4.4 splits a quoted code block longer than a page', async ({
    page,
  }) => {
    await openDocument(page, 'oversized-blocks');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const quoted = await page
      .locator('.de-document-editor__content blockquote pre[data-split-part-index]')
      .count();
    expect(quoted).toBeGreaterThan(1);
  });
});

test.describe('blockquote split', () => {
  test('DOCE-LABS-4.6 DOCE-PAGINATION-4.4 splits a quote of twelve paragraphs and keeps each paragraph once', async ({
    page,
  }) => {
    await openDocument(page, 'blockquotes');
    expectPagesHoldContent(await pagesOf(page));
    const parts = await page
      .locator('.de-document-editor__content .pm-page-content > blockquote[data-split-part-index]')
      .evaluateAll((all) =>
        all.map((quote) => ({
          id: quote.getAttribute('data-id'),
          paragraphs: [...quote.querySelectorAll(':scope > p')].map(
            (paragraph) =>
              `${paragraph.getAttribute('data-id') ?? ''} ${paragraph.getAttribute('data-split-part-index') ?? '0'}`,
          ),
        })),
      );
    expect(parts.length).toBeGreaterThan(1);
    expect(new Set(parts.map(({ id }) => id)).size).toBe(1);
    const shown = parts.flatMap(({ paragraphs }) => paragraphs);
    expect(shown.length).toBe(new Set(shown).size);
    const stored = storedNodes(await storedOf(page), 'blockquote').find(
      (quote) => (quote.content?.length ?? 0) >= 12,
    );
    expect(stored?.content?.length).toBe(12);
  });
});

test.describe('heading keep-with-next', () => {
  test('DOCE-LABS-4.7 DOCE-PAGINATION-2.5 ends no page with a heading', async ({ page }) => {
    await openDocument(page, 'heading-keep-with-next');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const ending = pages.flatMap((each, index) =>
      /^h[1-6]$/.test(each.blocks.at(-1)?.tag ?? '') ? [index + 1] : [],
    );
    expect(ending).toEqual([]);
  });

  test('DOCE-LABS-4.7 DOCE-PAGINATION-2.5 keeps two lines of the paragraph a heading leads', async ({
    page,
  }) => {
    await openDocument(page, 'heading-keep-with-next');
    const pages = await pagesOf(page);
    const short = pages.flatMap((each, index) =>
      each.blocks.flatMap((block, at) => {
        const next = each.blocks[at + 1];
        const led = /^h[1-6]$/.test(block.tag) && next?.tag === 'p' && next.part === 0;
        return led && next.lines < 2 ? [`page ${String(index + 1)}`] : [];
      }),
    );
    expect(short).toEqual([]);
  });

  test('DOCE-LABS-4.7 DOCE-PAGINATION-2.5 keeps a heading with the first rows of the table it leads', async ({
    page,
  }) => {
    await openDocument(page, 'heading-keep-with-next');
    const pages = await pagesOf(page);
    const alone = pages.flatMap((each, index) => {
      const last = each.blocks.at(-1);
      const before = each.blocks.at(-2);
      return last?.tag === 'table' &&
        /^h[1-6]$/.test(before?.tag ?? '') &&
        each.tables.at(-1)?.bodyRows.length === 0
        ? [index + 1]
        : [];
    });
    expect(alone).toEqual([]);
  });
});

test.describe('pagination corner cases', () => {
  test('DOCE-LABS-4.8 DOCE-PAGINATION-2.4 starts a new page at every page break, two in a row included', async ({
    page,
  }) => {
    await openDocument(page, 'page-breaks-and-rules');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const breaks = await page.locator('.de-document-editor__content hr[data-page-break]').count();
    expect(pages.length).toBeGreaterThanOrEqual(breaks + 1);
  });

  test('DOCE-LABS-4.8 DOCE-PAGINATION-3.1 fills every page an oversized paragraph runs over', async ({
    page,
  }) => {
    await openDocument(page, 'oversized-blocks');
    const pages = await pagesOf(page);
    const parts = pages.filter((each) =>
      each.blocks.some((block) => block.tag === 'p' && (block.part ?? 0) > 0),
    );
    expect(parts.length).toBeGreaterThan(1);
    expectPagesHoldContent(pages);
  });

  test('DOCE-LABS-4.8 gives every empty section one page of its own size', async ({ page }) => {
    await openDocument(page, 'empty-sections');
    const pages = await pagesOf(page);
    expect(pages.map(({ section }) => section)).toEqual(['cover', 'body', 'appendix']);
  });

  test('DOCE-LABS-4.8 DOCE-PAGINATION-8.2 fills the page number and count into each footer on the projection (DOCE-PAGINATION-7.17)', async ({
    page,
  }) => {
    await openDocument(page, 'long-mixed');
    const pages = await pagesOf(page);
    expect(pages.map(({ footer }) => footer)).toEqual(
      pages.map((_, index) => `Page ${String(index + 1)} of ${String(pages.length)}`),
    );
  });

  test('DOCE-LABS-4.8 DOCE-PAGINATION-6.6 lays a long mixed document out again after an edit and its undo', async ({
    page,
  }) => {
    await openDocument(page, 'long-mixed');
    const before = await pagesOf(page);
    await page.evaluate(() => window.regressionLab.caretAtFragment('paragraph', 'head-end'));
    await page.keyboard.type(' More notes were taken here, and kept with the others.'.repeat(8));
    await settle(page);
    expectPagesHoldContent(await pagesOf(page));
    await page.keyboard.press('ControlOrMeta+z');
    await settle(page);
    const after = await pagesOf(page);
    expectPagesHoldContent(after);
    expect(after.length).toBe(before.length);
  });
});

test.describe('footnote stress', () => {
  for (const name of ['footnote-heavy', 'footnotes-in-structures'] as const) {
    test(`DOCE-LABS-4.9 DOCE-PAGINATION-7.2 puts each footnote of ${name} on the page that marks it`, async ({
      page,
    }) => {
      await openDocument(page, name);
      const pages = await pagesOf(page);
      expectPagesHoldContent(pages);
      const misplaced = pages.flatMap((each, index) => {
        const marks = each.footnoteMarks.map(({ id }) => id).sort();
        const entries = each.footnoteEntries.map(({ id }) => id).sort();
        return JSON.stringify(marks) === JSON.stringify(entries) ? [] : [index + 1];
      });
      expect(misplaced).toEqual([]);
      expect(pages.flatMap((each) => each.footnoteMarks).length).toBeGreaterThan(0);
    });
  }

  test('DOCE-LABS-4.9 DOCE-PAGINATION-8.1 DOCE-PAGINATION-8.6 stacks header, content, footnotes and footer with no gap', async ({
    page,
  }) => {
    await openDocument(page, 'footnote-heavy');
    const regions = await page
      .locator('.de-document-editor__content .pm-page')
      .evaluateAll((pages) =>
        pages.map((each) => {
          const box = (name: string) => each.querySelector(`:scope > .pm-page-${name}`);
          const [header, content, footnotes, footer] = ['header', 'content', 'footnotes', 'footer']
            .map(box)
            .map((element) => (element ? element.getBoundingClientRect() : null));
          const style = box('content') ? getComputedStyle(box('content') as Element) : null;
          const shown = footnotes && footnotes.height > 0 ? footnotes : null;
          return {
            headerToContent: (content?.top ?? 0) - (header?.bottom ?? 0),
            contentToFootnotes: shown ? shown.top - (content?.bottom ?? 0) : 0,
            toFooter: (footer?.top ?? 0) - ((shown ?? content)?.bottom ?? 0),
            margins: `${style?.marginTop ?? ''} ${style?.marginBottom ?? ''}`,
            footnotes: Boolean(shown),
          };
        }),
      );
    expect(regions.filter(({ footnotes }) => footnotes).length).toBeGreaterThan(0);
    for (const each of regions) {
      expect(each.margins).toBe('0px 0px');
      expect(Math.abs(each.contentToFootnotes)).toBeLessThanOrEqual(0.5);
      expect(each.headerToContent).toBeGreaterThanOrEqual(-0.5);
      expect(each.toFooter).toBeGreaterThanOrEqual(-0.5);
    }
  });

  test('DOCE-LABS-4.9 numbers footnotes per page when the template says so, mark and entry alike', async ({
    page,
  }) => {
    await openDocument(page, 'footnote-heavy');
    const pages = await pagesOf(page);
    for (const each of pages) {
      expect(each.footnoteMarks.map(({ number }) => number)).toEqual(
        each.footnoteMarks.map((_, index) => String(index + 1)),
      );
      expect(each.footnoteEntries.map(({ number }) => number.replaceAll(/\D/g, ''))).toEqual(
        each.footnoteMarks.map(({ number }) => number),
      );
    }
  });
  test('DOCE-FOOTNOTES-2.1 lists the entries after the section in the web layout, numbered through it', async ({
    page,
  }) => {
    await openDocument(page, 'footnote-heavy', { layout: 'web' });
    const shown = await page.locator('.de-document-editor__content').evaluate((root) => {
      const areas = [...root.querySelectorAll('.pm-page-footnotes')];
      const marks = [...root.querySelectorAll('sup[data-footnote-id]')];
      const area = areas[0];
      const blocks = area?.parentElement?.querySelector('.pm-page-content');
      return {
        areas: areas.length,
        marks: marks.map((mark) => mark.getAttribute('data-footnote-number')),
        entries: [...(area?.querySelectorAll('.pm-footnote-entry') ?? [])].map((entry) =>
          entry.getAttribute('data-footnote-number'),
        ),
        below:
          (area?.getBoundingClientRect().top ?? 0) >=
          (blocks?.getBoundingClientRect().bottom ?? Infinity) - 1,
      };
    });
    expect(shown.areas).toBe(1);
    expect(shown.marks.length).toBeGreaterThan(1);
    expect(shown.marks).toEqual(shown.marks.map((_, index) => String(index + 1)));
    expect(shown.entries).toEqual(shown.marks);
    expect(shown.below).toBe(true);
  });

  test('DOCE-FOOTNOTES-3.1 keeps the pages and the entry number as typing in a footnote leaves its height', async ({
    page,
  }) => {
    await openDocument(page, 'footnote-heavy');
    const before = await pagesOf(page);
    const placed = (pages: typeof before) =>
      pages.map((each) => each.footnoteEntries.map(({ id }) => id));
    // The shortest entry, so two more characters keep it on its line.
    const entries = page.locator('.de-document-editor__content .pm-footnote-entry');
    const lengths = await entries.evaluateAll((all) =>
      all.map((one) => one.textContent?.length ?? 0),
    );
    const entry = entries.nth(lengths.indexOf(Math.min(...lengths)));
    const height = (await entry.boundingBox())?.height;
    await entry.locator('.pm-footnote-entry-content').click();
    await page.keyboard.press('End');
    await page.keyboard.type('ab');
    await expect(entry).toContainText('ab');
    await settle(page);
    expect((await entry.boundingBox())?.height).toBe(height);
    const after = await pagesOf(page);
    expect(placed(after)).toEqual(placed(before));
    const number = entry.locator('.pm-footnote-entry-number');
    await expect(number).toBeVisible();
    await expect(number).not.toHaveText('');
  });
});

test.describe('mixed geometry', () => {
  // A5 portrait, US Legal portrait and A4 landscape at 96 pixels to the inch.
  const SIZES = { cover: [559, 794], body: [816, 1344], appendix: [1123, 794] } as const;

  test('DOCE-LABS-4.10 lays each section out on pages of its own size, in order', async ({
    page,
  }) => {
    await openDocument(page, 'mixed-geometry');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const sections = pages.map(({ section }) => section);
    expect([...new Set(sections)]).toEqual(['cover', 'body', 'appendix']);
    for (const each of pages) {
      expect([each.width, each.height]).toEqual(SIZES[each.section as keyof typeof SIZES]);
    }
  });

  test('DOCE-LABS-4.10 restarts the appendix numbering as A. and A.1, each time it repeats', async ({
    page,
  }) => {
    await openDocument(page, 'mixed-geometry-repeated-sections');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const appendices = pages.filter(({ section }) => section === 'appendix');
    expect(appendices.length).toBeGreaterThanOrEqual(3);
    const firsts = appendices
      .map((each) => each.headings.find(({ level }) => level === 1)?.label ?? null)
      .filter((label) => label !== null);
    expect(firsts.length).toBeGreaterThanOrEqual(3);
    for (const label of firsts) expect(label).toMatch(/A\. $/);
  });

  test('DOCE-LABS-4.10 numbers headings in Roman and alphabetic numerals across pages', async ({
    page,
  }) => {
    await openDocument(page, 'roman-numbering-stress');
    const headings = (await pagesOf(page))
      .filter(({ section }) => section === 'front_matter')
      .flatMap((each) => each.headings);
    expect(headings.length).toBe(60);
    let chapter = 0;
    let part = 0;
    const expected = headings.map(({ level }) => {
      if (level === 1) {
        chapter += 1;
        part = 0;
        return `${roman(chapter)}. `;
      }
      part += 1;
      return `${roman(chapter)}.${String.fromCharCode(96 + part)} `;
    });
    expect(headings.map(({ label }) => label)).toEqual(expected);
  });

  test('DOCE-LABS-4.12 numbers Roman headings of three levels in lower- and upper-case sections', async ({
    page,
  }) => {
    await openDocument(page, 'roman-numbering-coverage');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const headingsOf = (section: string) =>
      pages.filter((each) => each.section === section).flatMap((each) => each.headings);
    // Each level's counter, the levels below it starting again under a new heading.
    const numbered = (
      headings: readonly HeadingRead[],
      label: (counts: readonly number[], level: number) => string,
    ) => {
      const counts = [0, 0, 0];
      return headings.map(({ level }) => {
        counts[level - 1] = (counts[level - 1] ?? 0) + 1;
        counts.fill(0, level);
        return label(counts, level);
      });
    };
    const front = headingsOf('front_matter');
    expect(front.map(({ label }) => label)).toEqual(
      numbered(front, ([chapter = 0, part = 0], level) =>
        level === 1 ? `${roman(chapter)}. ` : `${roman(chapter)}.${roman(part)} `,
      ),
    );
    const body = headingsOf('body');
    expect(body.map(({ level }) => level)).toContain(3);
    expect(body.map(({ label }) => label)).toEqual(
      numbered(
        body,
        ([chapter = 0, part = 0, detail = 0], level) =>
          [
            `${roman(chapter).toUpperCase()}.`,
            `${roman(chapter).toUpperCase()}.${String(part)}`,
            `${roman(chapter).toUpperCase()}.${String(part)}.${roman(detail)}`,
          ][level - 1] + ' ',
      ),
    );
    const annex = headingsOf('annex');
    expect(annex.map(({ label }) => label)).toEqual(['I- ', 'II- ', 'III- ']);
  });

  test('DOCE-LABS-4.12 numbers Roman lists on from their starts, past 3,999 and over pages', async ({
    page,
  }) => {
    await openDocument(page, 'roman-numbering-coverage');
    const pages = await pagesOf(page);
    const numbersOf = new Map<string, number[]>();
    const pagesOfList = new Map<string, number>();
    for (const list of pages.flatMap((each) => each.lists)) {
      const id = list.id ?? '';
      const before = numbersOf.get(id) ?? [];
      // An item split over pages shows its number again where it continues.
      const continued = before.length > 0 && before.at(-1) === list.numbers[0];
      numbersOf.set(id, [...before, ...list.numbers.slice(continued ? 1 : 0)]);
      pagesOfList.set(id, (pagesOfList.get(id) ?? 0) + 1);
    }
    const stored = (await storedOf(page)).sections.flatMap((section) =>
      section.content.filter((node) => node.type === 'orderedList'),
    );
    for (const list of stored) {
      const start = Number(list.attrs?.start ?? 1);
      const count = list.content?.length ?? 0;
      expect(numbersOf.get(String(list.attrs?.id)), `list from ${String(start)}`).toEqual(
        Array.from({ length: count }, (_, index) => start + index),
      );
    }
    const starts = stored.map((list) => Number(list.attrs?.start ?? 1));
    expect(starts).toEqual(expect.arrayContaining([4 - 1, 9 - 1, 3998, 3999, 7998, 12_000]));
    const long = stored.find((list) => (list.content?.length ?? 0) > 200);
    expect(pagesOfList.get(String(long?.attrs?.id))).toBeGreaterThan(1);
    // Lists number in their section's style: lower-case Roman in the body, upper-case in the annex.
    const markers = await page.evaluate(() =>
      [...document.querySelectorAll('.pm-section')].map((section) => [
        section.getAttribute('data-section-name'),
        [
          ...new Set(
            [...section.querySelectorAll('ol > li')].map(
              (item) => getComputedStyle(item, '::marker').content,
            ),
          ),
        ],
      ]),
    );
    expect(Object.fromEntries(markers)).toMatchObject({
      body: ['counter(ordered-list, de-lower-roman) ") "'],
      annex: ['counter(ordered-list, de-upper-roman) ". "'],
    });
  });

  test('DOCE-LABS-4.12 DOCE-LABS-4.13 lists each object kind with its number in its section', async ({
    page,
  }) => {
    const numbers = async (name: RegressionDocumentName) => {
      await openDocument(page, name);
      return page.evaluate(() =>
        Object.fromEntries(
          [
            ...document.querySelectorAll(
              '.de-document-editor__content .de-contents[data-contents-type]',
            ),
          ]
            .map((list) => [
              list.getAttribute('data-contents-type'),
              [...list.querySelectorAll('.de-contents__entry .de-contents__number')].map(
                (number) => number.textContent,
              ),
            ])
            .filter(([, entries]) => (entries?.length ?? 0) > 0),
        ),
      );
    };
    const each = (kind: string, labels: readonly string[]) =>
      labels.map((label) => (kind === 'Eq.' ? `(Eq. ${label})` : `${kind} ${label}`));
    const roman = ['I-1', 'I-2', 'II-1', 'II-2', 'III-1', 'III-2', 'I.i'];
    expect(await numbers('roman-numbering-coverage')).toMatchObject({
      figures: each('Figure', roman),
      tables: each('Table', roman),
      codeBlocks: each('Code Block', roman),
      equations: each('Eq.', roman),
    });
    const sections = ['1.1', '1.2', '2.1', '2.2', '3.1', '3.2', 'A-1'];
    expect(await numbers('caption-numbering')).toEqual({
      figures: each('Figure', ['i', ...sections]),
      tables: each('Table', sections),
      codeBlocks: each('Code Block', sections),
      equations: each('Eq.', ['i', ...sections]),
    });
  });

  test('DOCE-LABS-4.10 numbers the Roman body and the alphabetic annex of one document', async ({
    page,
  }) => {
    await openDocument(page, 'roman-and-alpha-numbering');
    const pages = await pagesOf(page);
    expectPagesHoldContent(pages);
    const bySection = new Map<string, string[]>();
    for (const each of pages) {
      const labels = each.headings
        .filter(({ level }) => level === 1)
        .map(({ label }) => label.trim());
      bySection.set(each.section ?? '', [...(bySection.get(each.section ?? '') ?? []), ...labels]);
    }
    const body = [...bySection.entries()].find(([, labels]) => labels.includes('XXV.'));
    expect(body?.[1].slice(0, 3)).toEqual(['I.', 'II.', 'III.']);
    const annex = [...bySection.values()].find((labels) => labels[0]?.startsWith('A'));
    expect(annex?.[0]).toMatch(/^A/);
  });

  test('DOCE-CONTENTS-2.2 continues a long list that follows other blocks on the pages after it', async ({
    page,
  }) => {
    await openDocument(page, 'roman-and-alpha-numbering');
    const parts = await page
      .locator('.de-document-editor__content .de-contents')
      .evaluateAll((lists) =>
        lists.map((list) => {
          const content = list.closest('.pm-page-content')?.getBoundingClientRect();
          return {
            rows: list.querySelectorAll('.de-contents__entry').length,
            overflow: content ? list.getBoundingClientRect().bottom - content.bottom : 0,
          };
        }),
      );
    // The whole list, as the web layout shows it on one page.
    await openDocument(page, 'roman-and-alpha-numbering', { layout: 'web' });
    const whole = await page
      .locator('.de-document-editor__content .de-contents .de-contents__entry')
      .count();
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every(({ rows }) => rows > 0)).toBe(true);
    expect(parts.reduce((sum, { rows }) => sum + rows, 0)).toBe(whole);
    for (const { overflow } of parts) expect(overflow).toBeLessThanOrEqual(1);
  });

  test('DOCE-LABS-4.11 draws row stripes, caption styles and footnote markers from the template', async ({
    page,
  }) => {
    await openDocument(page, 'long-mixed');
    const content = page.locator('.de-document-editor__content');
    const styles = await content.evaluate((root) => {
      const read = (selector: string, pseudo?: string) => {
        const element = root.querySelector(selector);
        if (!element) return null;
        const style = getComputedStyle(element, pseudo);
        return {
          background: style.backgroundColor,
          content: style.content,
          weight: style.fontWeight,
          family: style.fontFamily,
          odd: getComputedStyle(element).getPropertyValue('--doc-table-row-odd-background').trim(),
          even: getComputedStyle(element)
            .getPropertyValue('--doc-table-row-even-background')
            .trim(),
          marker: getComputedStyle(element)
            .getPropertyValue('--doc-footnote-marker-font-weight')
            .trim(),
        };
      };
      return {
        odd: read('.pm-page-content tr:nth-child(odd) > td'),
        even: read('.pm-page-content tr:nth-child(even) > td'),
        number: read('.pm-footnote-entry-number'),
        suffix: read('.pm-footnote-entry-number', '::after'),
        label: read('.doc-figure-caption-line', '::before'),
        text: read('.doc-figure-caption-line > .doc-caption-text'),
      };
    });
    expect(styles.odd?.odd || styles.odd?.even).toBeTruthy();
    expect(styles.odd?.background).not.toBe(styles.even?.background);
    expect(styles.number?.weight).toBe(styles.number?.marker || styles.number?.weight);
    expect(styles.suffix?.content).not.toBe('none');
    expect(styles.label?.family).toBe(styles.text?.family);
  });

  test('DOCE-LABS-4.14 aligns figure captions, labels linked code and draws one pixel tables', async ({
    page,
  }) => {
    const content = page.locator('.de-document-editor__content');
    await openDocument(page, 'figures');
    const captions = await content
      .locator("figure[data-object-layout]:not([data-caption-enabled='false'])")
      .evaluateAll((figures) =>
        figures.map((figure) => {
          // Where the caption's text is drawn in the figure, which spans the content width: the
          // room left of it, which holds its label too, and right of it.
          const text = document.createRange();
          text.selectNodeContents(figure.querySelector('.doc-caption-text') as Element);
          const shown = text.getBoundingClientRect();
          const box = figure.getBoundingClientRect();
          return {
            layout: figure.getAttribute('data-object-layout'),
            left: shown.left - box.left,
            right: box.right - shown.right,
            room: box.width - shown.width,
          };
        }),
      );
    // The regression document's left figure has its caption turned off; the right one's is empty.
    // A centred caption's line, its label before its text, leaves as much room on either side.
    const centred = captions.find(({ layout }) => layout === 'center');
    expect(centred?.right).toBeGreaterThan(0);
    expect(centred?.right).toBeLessThan((centred?.room ?? 0) / 2 + 1);
    expect(centred?.left).toBeGreaterThan(centred?.right ?? 0);
    expect(Math.round(captions.find(({ layout }) => layout === 'right')?.right ?? -1)).toBe(0);
    await openDocument(page, 'linked-code');
    const label = await content
      .locator('.doc-linked-code-caption-line')
      .first()
      .evaluate((line) => getComputedStyle(line, '::before').content);
    // The label shows the engine's number (DOCE-PAGINATION-11.9), not a counter.
    expect(label).toMatch(/^"Code Block \d+(\.\d+)* - "$/);
    await openDocument(page, 'table-merged-cells');
    // The line is painted over the cell's edge, not drawn as its border (DOCE-PAGINATION-10.10).
    const widths = await content
      .locator('table.table-border-1px td')
      .first()
      .evaluate((cell) => [
        getComputedStyle(cell).borderTopWidth,
        getComputedStyle(cell, '::before').borderTopWidth,
      ]);
    expect(widths).toEqual(['0px', '1px']);
  });
});

test('DOCE-PAGINATION-1.8 selects, edits and undoes in both columns on a continuation page', async ({
  page,
}) => {
  await openDocument(page, 'minimal-paragraph');
  await page.evaluate(() => {
    const column = (side: string) => ({
      type: 'column',
      content: Array.from({ length: 52 }, (_, index) => ({
        type: 'paragraph',
        content: [{ type: 'text', text: `${side} column paragraph ${String(index + 1)}.` }],
      })),
    });
    window.regressionLab.load({
      formatVersion: 1,
      sections: [
        {
          name: null,
          content: [
            {
              type: 'columns',
              attrs: { preset: 'halves' },
              content: [column('Left'), column('Right')],
            },
          ],
        },
      ],
    });
  });
  const continuation = page.locator(
    '.de-document-editor__content .doc-layout-section[data-split-part-index="1"]',
  );
  const stored = () => page.evaluate(() => JSON.stringify(window.regressionLab.stored()));
  await expect(continuation.locator('.doc-layout-column')).toHaveCount(2);
  await expect.poll(stored).toContain('Left column paragraph 1.');
  const before = await stored();
  for (const side of ['Left', 'Right']) {
    const line = continuation
      .getByText(new RegExp(String.raw`^${side} column paragraph \d+\.$`))
      .first();
    await line.scrollIntoViewIfNeeded();
    await line.click({ position: { x: 8, y: 8 } });
    await page.keyboard.press('Home');
    await page.keyboard.press('Shift+ArrowRight');
    await expect
      .poll(() => line.evaluate((node) => node.ownerDocument.getSelection()?.toString()))
      .toBe(side[0]);
    await page.keyboard.insertText('X');
    await expect.poll(stored).toContain(`X${side.slice(1)} column paragraph`);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(stored).toBe(before);
  }
});
