import type { Page } from '@playwright/test';
import type { RegressionDocumentName } from '../labs/src/regression/regression-documents.js';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import { printSnapshot } from '../src/document/index.js';
import { mismatchedLines } from './drawn-lines.js';
import { expect, test, waitForLab } from './fixtures.js';
import { expectPrintEqualsEditor, pdfFontNames, pdfPageTexts } from './print-fidelity.js';
import { loadWrappedLinkedCode } from './wrapped-linked-code.js';

// Print on the layout engine's lines (specs/PAGINATION.md DOCE-PAGINATION-13): the editor's
// snapshot and the static render of its pages' layout, each printed to PDF, hold every page's
// computed lines on that page, the print draws each forced block on exactly those lines, with no
// line the browser wrapped by itself, the PDF embeds only the served faces the lines were broken in
// (DOCE-PAGINATION-13.8), and the static render prints as the editor shows its pages.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
  }
}

const ROOMY = { width: 1600, height: 1800 };

// Documents with split paragraphs, numbered headings, tables, captions, lists, rules, page breaks,
// footnotes, code and linked code with their gutters, and sections of other sizes, and none of what
// only a view draws (lists of contents, typeset math).
const NAMES: readonly RegressionDocumentName[] = [
  'heading-keep-with-next',
  'mixed-geometry-repeated-sections',
  'page-breaks-and-rules',
  'footnote-heavy',
  'blockquotes',
  'long-ordered-list',
  'code-blocks',
  'linked-code',
  'contents-lists',
];

async function open(page: Page, name: RegressionDocumentName) {
  await page.setViewportSize(ROOMY);
  await page.goto(`regression.html?document=${name}`);
  await waitForLab(page);
}

type Print = 'snapshot' | 'layoutPrint';

// The print the lab makes, styled by the reference stylesheet.
const printOf = (page: Page, kind: Print) =>
  page.evaluate(([how, href]) => window.regressionLab[how]({ stylesheets: [href] }) ?? '', [
    kind,
    new URL('build/reference.css', page.url()).href,
  ] as const);

const squash = (text: string) => text.replaceAll(/\s+/gu, ' ').trim();

// Poppler in stream order can omit inferred spaces beside a separately painted emoji.
const squashEmojiSpaces = (text: string) =>
  squash(text).replaceAll(/\s*(\p{Extended_Pictographic})\s*/gu, '$1');

/**
 * What a print of the pages draws against the computed lines: each page's computed lines missing
 * from that page of the PDF, in order, and each forced block whose lines the print document, laid
 * out for print, draws otherwise, read from its characters' line boxes as the editor's are
 * (DOCE-LABS-8.1), so a line the browser wrapped by itself is found though its text is all there.
 * `printStyles` applies before printing the PDF. `restyle` applies only before reading line boxes.
 */
async function printedLines(
  page: Page,
  kind: Print,
  {
    printStyles,
    restyle,
    streamOrder = false,
  }: { printStyles?: string; restyle?: string; streamOrder?: boolean } = {},
) {
  const computed = await page.evaluate(() => window.regressionLab.textLines());
  const pages = computed.map((each) =>
    each.blocks.flatMap((block) => block.lines?.map((line) => line.text) ?? []),
  );
  const printed = await page.context().newPage();
  await printed.setViewportSize(ROOMY);
  const html = await printOf(page, kind);
  const result = await printSnapshot(
    printed,
    printStyles ? html.replace('</head>', `<style>${printStyles}</style></head>`) : html,
  );
  if (!result.ok) throw new Error(`The print did not finish: ${result.error.kind}`);
  await printed.emulateMedia({ media: 'print' });
  if (restyle) await printed.addStyleTag({ content: restyle });
  const wrapped = await mismatchedLines(printed, computed, 'print');
  await printed.close();
  const pdf = Buffer.from(result.value.pdf);
  return { missing: missingFrom(pdf, pages, streamOrder), wrapped, fonts: pdfFontNames(pdf) };
}

// The faces the labs serve (labs/src/served-fonts.ts): Arimo, Cousine and Tinos for Arial, Courier
// New and Times New Roman, and Geist.
const SERVED = /^(?:Arimo|Cousine|Tinos|Geist)/u;
const unserved = (fonts: readonly string[]) => fonts.filter((font) => !SERVED.test(font));

// Each page's computed lines missing from that page of the PDF, in order.
function missingFromPages(
  pages: readonly (readonly string[])[],
  texts: readonly string[],
  normalize: (text: string) => string,
) {
  return pages.flatMap((lines, index) => {
    let from = 0;
    return lines.flatMap((line) => {
      const text = normalize(line);
      const at = (texts[index] ?? '').indexOf(text, from);
      if (at < 0) return [{ page: index + 1, line }];
      from = at + text.length;
      return [];
    });
  });
}

// The physical extraction may space words apart, but a computed line must fit within one row.
function containsRows(lines: readonly string[], physical: string): boolean {
  const rows = physical.split('\n').map(squash);
  let index = 0;
  let from = 0;
  for (const line of lines) {
    const text = squash(line);
    let at = (rows[index] ?? '').indexOf(text, from);
    while (at < 0 && index + 1 < rows.length) {
      index += 1;
      at = (rows[index] ?? '').indexOf(text);
    }
    if (at < 0) return false;
    from = at + text.length;
  }
  return true;
}

function missingFrom(pdf: Buffer, pages: readonly (readonly string[])[], streamOrder: boolean) {
  const normalize = streamOrder ? squashEmojiSpaces : squash;
  const texts = pdfPageTexts(pdf, pages.length, streamOrder ? 'stream' : 'reading').map(normalize);
  const missing = missingFromPages(pages, texts, normalize);
  if (!missing.length || streamOrder) return missing;
  // Reading-order extraction can divide a footer around the space reserved for its counters
  // and group its pieces with different columns. Its physical layout must then still show all
  // the page's lines together and in order. The browser's line-box check also verifies the wraps.
  const physical = pdfPageTexts(pdf, pages.length, 'layout');
  const failed = new Set(
    [...new Set(missing.map(({ page }) => page))].filter(
      (page) => !containsRows(pages[page - 1] ?? [], physical[page - 1] ?? ''),
    ),
  );
  return missing.filter(({ page }) => failed.has(page));
}

test.describe('print on the layout engine lines', () => {
  test('DOCE-PAGINATION-13.4 extracts an empty PDF sheet and checks the total sheet count', async ({
    page,
  }) => {
    await page.setContent(
      '<style>section + section { break-before: page; }</style>' +
        '<section>First</section><section style="height: 1px"></section>' +
        '<section>Last</section><section style="height: 1px"></section>',
    );
    const pdf = await page.pdf();
    expect(pdfPageTexts(pdf, 4).map((sheet) => sheet.trim())).toEqual(['First', '', 'Last', '']);
    expect(() => pdfPageTexts(pdf, 3)).toThrow('Expected 3 PDF pages, extracted 4.');
    expect(() => pdfPageTexts(pdf, 5)).toThrow('Expected 5 PDF pages, extracted 4.');
    expect(() => pdfPageTexts(Buffer.from('invalid PDF'), 1)).toThrow('Command failed: pdftotext');
  });

  for (const name of NAMES) {
    test(`DOCE-PAGINATION-13.5 DOCE-PAGINATION-13.8 prints the snapshot of ${name} on the computed lines in the served faces`, async ({
      page,
    }) => {
      await open(page, name);
      const { missing, wrapped, fonts } = await printedLines(page, 'snapshot');
      expect(missing, 'computed lines missing from the PDF').toEqual([]);
      expect(wrapped, 'forced blocks the print draws on other lines').toEqual([]);
      // DOCE-PAGINATION-13.8: the PDF embeds the served faces the lines were broken in, and no
      // local font.
      expect(fonts.length).toBeGreaterThan(0);
      expect(unserved(fonts), 'fonts in the PDF the host does not serve').toEqual([]);
    });

    test(`DOCE-PAGINATION-13.4 DOCE-PAGINATION-13.8 DOCE-PAGINATION-13.14 prints the layout of ${name} on the computed lines in the served faces, as the editor shows it`, async ({
      page,
      context,
    }) => {
      await open(page, name);
      const { missing, wrapped, fonts } = await printedLines(page, 'layoutPrint');
      expect(missing, 'computed lines missing from the PDF').toEqual([]);
      expect(wrapped, 'forced blocks the print draws on other lines').toEqual([]);
      expect(fonts.length).toBeGreaterThan(0);
      expect(unserved(fonts), 'fonts in the PDF the host does not serve').toEqual([]);
      await expectPrintEqualsEditor(page, context, () => printOf(page, 'layoutPrint'));
    });
  }

  test('DOCE-PAGINATION-13.4 prints linked code the engine wraps on the computed lines, as the editor shows it', async ({
    page,
    context,
  }) => {
    await open(page, 'linked-code');
    await loadWrappedLinkedCode(page);
    // The PDF paints each code line in order. Poppler's spatial reading can group its reserved
    // emoji separately from the rest of their lines on machines that use a Type 3 emoji font.
    const { missing, wrapped } = await printedLines(page, 'layoutPrint', { streamOrder: true });
    expect(missing, 'computed lines missing from the PDF').toEqual([]);
    expect(wrapped, 'forced blocks the print draws on other lines').toEqual([]);
    await expectPrintEqualsEditor(page, context, () => printOf(page, 'layoutPrint'));
  });

  test('DOCE-PAGINATION-13.5 a line the print wraps by itself fails the check, though its text is all there', async ({
    page,
  }) => {
    await open(page, 'heading-keep-with-next');
    // A column narrower than the one the engine fitted the lines to: print wraps them again.
    const { missing, wrapped } = await printedLines(page, 'snapshot', {
      restyle: 'p.de-forced-lines { inline-size: 60% !important; }',
    });
    expect(missing).toEqual([]);
    expect(wrapped.length).toBeGreaterThan(0);
    const [first] = wrapped;
    expect(first?.drawn?.length ?? 0).toBeGreaterThan(first?.computed.length ?? 0);
  });

  test('DOCE-PAGINATION-13.4 rejects a counter missing from the PDF', async ({ page }) => {
    await open(page, 'linked-code');
    const { missing } = await printedLines(page, 'layoutPrint', {
      printStyles: `.pm-page-footer [data-template-variable='page.total'] { visibility: hidden; }`,
    });
    expect(missing).toEqual([{ page: 1, line: 'Page 1 of 1' }]);
  });

  test('DOCE-PAGINATION-13.5 keeps the numbers headings were laid out with in print', async ({
    page,
  }) => {
    await open(page, 'heading-keep-with-next');
    const read = await page.evaluate(async () => {
      const shown = [...document.querySelectorAll('.pm-page-content > h2.de-forced-lines')]
        .map((heading) => heading.getAttribute('data-number'))
        .slice(0, 3);
      const options = {};
      const printed = [
        await window.regressionLab.snapshot(options),
        window.regressionLab.layoutPrint(options) ?? '',
      ].map((html) =>
        [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('h2[data-number]')]
          .map((heading) => heading.getAttribute('data-number'))
          .slice(0, 3),
      );
      return { shown, printed };
    });
    const [snapshot, layout] = read.printed;
    const numbers = { shown: read.shown, snapshot, layout };
    expect(numbers.shown[0]).toMatch(/ $/u);
    expect(numbers.snapshot).toEqual(numbers.shown);
    expect(numbers.layout).toEqual(numbers.shown);
  });
});

// The root's language, and its direction (DOCE-PAGINATION-9.12), the document's left to right.
const rootOf = (html: string) =>
  /^<!doctype html><html(?: lang="([^"]*)")?(?: dir="([^"]*)")?>/u.exec(html)?.slice(1) ?? null;

test('DOCE-PAGINATION-13.10 DOCE-PAGINATION-9.16 prints and views the layout in the document language', async ({
  page,
}) => {
  await open(page, 'page-breaks-and-rules');
  // The document in Turkish, on a template in English.
  await page.evaluate(() => {
    const file = window.regressionLab.stored();
    if (!file) throw new Error('The regression lab holds no document');
    window.regressionLab.load({ ...file, language: 'tr' });
  });
  await waitForLab(page);
  // The page around the editor names another language, which the layout never takes.
  await page
    .locator('.lab-document-editor')
    .evaluate((editor) => editor.setAttribute('lang', 'de'));
  await page.evaluate(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    return window.stressLab.whenSettled();
  });
  expect(await page.evaluate(() => window.regressionLab.layout()?.language)).toBe('tr');
  expect(rootOf(await printOf(page, 'snapshot'))).toEqual(['tr', 'ltr']);
  expect(rootOf(await printOf(page, 'layoutPrint'))).toEqual(['tr', 'ltr']);
  expect(await page.evaluate(() => window.regressionLab.showViewer())).toBe(true);
  const viewer = page.getByRole('document', { name: 'Viewed document' });
  await expect(viewer).toHaveAttribute('lang', 'tr');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
});
