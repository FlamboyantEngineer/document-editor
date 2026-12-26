import type { Locator, Page } from '@playwright/test';
import {
  REGRESSION_DOCUMENT_NAMES,
  type RegressionDocumentName,
} from '../labs/src/regression/regression-documents.js';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import { printSnapshot } from '../src/document/index.js';
import type { DocumentFile, TemplateFile } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';
import { pdfPageTexts } from './print-fidelity.js';
import { readRegionGeometry, type RegionMismatch } from './region-geometry.js';

// Planned region rooms are the drawn ones (specs/LABS.md DOCE-LABS-8.13): for every document of the
// regression set, laid out with the layout engine, each page's header, footer and footnote area is
// drawn in the room the layout planned for it. The documents whose regions hold more than plain
// paragraphs, or footnotes in their own sizes, are read at every zoom the one-result invariant
// runs. Every place that differs today is listed below with what owns its fix: a new difference
// fails, and so does a listed one that no longer happens.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

const NAMES = REGRESSION_DOCUMENT_NAMES;

// The zooms of the one-result invariant (DOCE-LABS-8.1) other than 100 percent.
const ZOOMS = [50, 67, 75, 90, 110, 125, 133, 150, 175, 200] as const;
// The documents read at every zoom: styled headers and footers, and footnote areas whose numbers
// and text differ in size.
const ZOOMED: readonly RegressionDocumentName[] = [
  'regions-and-footnotes',
  'footnote-heavy',
  'section-settings',
  'inline-code-lines',
];

/** Known differences by place, `<region> <page>` (pages from 0), with what owns the fix. */
type Known = Readonly<Record<string, string>>;

const placeOf = (found: RegionMismatch) => `${found.region} ${String(found.page)}`;

// What differs today at every zoom, by document. The check fails when a listed place no longer
// differs, so a fix removes its entry.
const KNOWN: Readonly<Partial<Record<RegressionDocumentName, Known>>> = {};

// What differs today at some of the other zooms only, by document: a place listed here has to
// differ at one of them at least.
const KNOWN_AT_ZOOM: Readonly<Partial<Record<RegressionDocumentName, Known>>> = {};

async function open(page: Page, name: RegressionDocumentName, zoom: number) {
  await page.goto(`regression.html?document=${name}&debug&zoom=${String(zoom)}`);
  await waitForLab(page);
  // The check reads rendered geometry on every sheet, so Chromium must lay out offscreen sheets.
  await page.addStyleTag({
    content: '.lab-document-editor .pm-page { content-visibility: visible !important; }',
  });
  await page.evaluate(async () => {
    window.regressionLab.drawAllLines(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    await document.fonts.ready;
    return window.stressLab.whenSettled();
  });
}

/** The places that differ, after failing on any that is not known. */
async function expectPlannedRooms(page: Page, known: Known) {
  const places = new Set((await readRegionGeometry(page)).map(placeOf));
  const unknown = [...places].filter((place) => !(place in known));
  expect(unknown, 'regions drawn in another room than planned, not known').toEqual([]);
  return places;
}

function expectAllHappen(known: Known, places: ReadonlySet<string>) {
  const gone = Object.keys(known).filter((place) => !places.has(place));
  expect(gone, 'known differences that no longer happen: remove them').toEqual([]);
}

// Page geometry reads no font-relative length: the section's header takes no space below it, in
// the plan and on the page, and not the document header's 8pt.
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

function emptyRegionsOf(sheets: Locator) {
  return sheets.evaluateAll((pages) =>
    pages.map((sheet) => {
      const header = sheet.querySelector('.pm-page-header');
      const footer = sheet.querySelector('.pm-page-footer');
      if (!header || !footer) throw new Error('The sheet does not have both regions.');
      return [
        header.textContent,
        footer.textContent,
        header.getBoundingClientRect().height,
        footer.getBoundingClientRect().height,
        Number.parseFloat(getComputedStyle(header).marginBottom),
        Number.parseFloat(getComputedStyle(footer).marginTop),
      ];
    }),
  );
}

test('DOCE-PAGINATION-11.10 DOCE-TEMPLATES-6.2 DOCE-PAGINATION-10.6 keeps configured empty region space in the editor, viewer and PDF', async ({
  page,
  context,
}) => {
  await open(page, 'minimal-paragraph', 100);
  const template: TemplateFile = {
    formatVersion: 1,
    id: 'empty-regions',
    page: { size: 'A6', margins: { top: '220px', bottom: '220px' } },
    header: { content: [], height: '22px', spacingToContent: '8px' },
    footer: { content: [], spacingToContent: '15px' },
    sections: [
      { name: 'main', header: { inherit: true } },
      {
        name: 'plain',
        header: { height: '0px', spacingToContent: '0px' },
        footer: { spacingToContent: '0px' },
      },
    ],
  };
  const body = ['First', 'Second', 'Third', 'Fourth'].map(paragraph);
  const file: DocumentFile = {
    formatVersion: 1,
    sections: [
      { name: 'main', content: body },
      {
        name: 'main',
        header: { height: '0px', spacingToContent: '0px' },
        footer: { spacingToContent: '3px' },
        content: [paragraph('Override')],
      },
      { name: 'plain', content: [paragraph('Last')] },
    ],
  };
  await page.evaluate(([doc, settings]) => window.regressionLab.load(doc, settings), [
    file,
    template,
  ] as const);
  const editor = page.locator('.lab-document-editor');
  await expect(editor).toHaveAttribute('data-layout-state', 'settled');
  const editorPages = editor.locator('.pm-page');
  await expect(editorPages).toHaveCount(4);
  expect(await readRegionGeometry(page)).toEqual([]);
  const configured = ['', '', 22, 0, 8, 15];
  const rooms = [configured, configured, ['', '', 0, 0, 0, 3], ['', '', 0, 0, 0, 0]];
  expect(await emptyRegionsOf(editorPages)).toEqual(rooms);
  await page.evaluate(() => window.regressionLab.showViewer());
  const viewerPages = page.locator('.de-document-viewer .pm-page[data-drawn="true"]');
  await expect(viewerPages).toHaveCount(4);
  expect(await emptyRegionsOf(viewerPages)).toEqual(rooms);

  const stylesheet = new URL('build/reference.css', page.url()).href;
  const html = await page.evaluate(
    async (href) => [
      await window.regressionLab.snapshot({ stylesheets: [href] }),
      window.regressionLab.layoutPrint({ stylesheets: [href] }) ?? '',
    ],
    stylesheet,
  );
  for (const printedHtml of html) {
    const printed = await context.newPage();
    const result = await printSnapshot(printed, printedHtml);
    if (!result.ok) throw new Error(`Printing failed: ${result.error.kind}`);
    expect(
      pdfPageTexts(Buffer.from(result.value.pdf), 4).map((text) => text.trim().split(/\s+/u)),
    ).toEqual([['First', 'Second', 'Third'], ['Fourth'], ['Override'], ['Last']]);
    await printed.emulateMedia({ media: 'print' });
    expect(await emptyRegionsOf(printed.locator('.pm-page'))).toEqual(rooms);
    await printed.close();
  }
});

test.describe('DOCE-LABS-8.13 planned region rooms are the drawn ones', () => {
  for (const name of NAMES) {
    test(`DOCE-LABS-8.13 DOCE-PAGINATION-10.6 ${name}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
      await open(page, name, 100);
      const known = KNOWN[name] ?? {};
      expectAllHappen(known, await expectPlannedRooms(page, known));
    });
  }

  for (const name of ZOOMED) {
    test(`DOCE-LABS-8.13 ${name} at every zoom`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
      test.setTimeout(120_000);
      const known = { ...KNOWN[name], ...KNOWN_AT_ZOOM[name] };
      const places = new Set<string>();
      for (const zoom of ZOOMS) {
        await test.step(`${String(zoom)}%`, async () => {
          await open(page, name, zoom);
          for (const place of await expectPlannedRooms(page, known)) places.add(place);
        });
      }
      expectAllHappen(known, places);
    });
  }

  test('DOCE-LABS-8.13 a region drawn taller than planned fails the check', async ({ page }) => {
    await open(page, 'footnote-heavy', 100);
    expect(await readRegionGeometry(page)).toEqual([]);
    await page.addStyleTag({
      content: `.pm-page-header { padding-block-end: 6px; }
        .pm-footnote-entry { padding-block-end: 2px; }`,
    });
    const regions = new Set((await readRegionGeometry(page)).map((each) => each.region));
    expect(regions).toEqual(new Set(['header', 'footnotes']));
  });

  test("DOCE-TEMPLATES-2.6 a section's header spacing in em is drawn as planned, not as the document's", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
    await open(page, 'minimal-paragraph', 100);
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'section-em-gap',
      parent: 'regression-base',
      header: { spacingToContent: '8pt' },
      sections: [
        {
          name: 'part_1',
          header: { content: [paragraph('Section header')], spacingToContent: '0.5em' },
        },
        { name: 'part_2' },
      ],
    };
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'section-em-gap' },
      sections: [
        { name: 'part_1', content: [paragraph('One short paragraph.')] },
        { name: 'part_2', content: [paragraph('One short paragraph.')] },
      ],
    };
    await page.evaluate(
      async ([doc, tpl]) => {
        window.regressionLab.load(doc, tpl);
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
        window.regressionLab.drawAllLines(true);
        await document.fonts.ready;
        return window.stressLab.whenSettled();
      },
      [file, template] as const,
    );
    await expect(page.locator('.pm-page-header')).toHaveCount(2);
    expect(await readRegionGeometry(page)).toEqual([]);
  });

  test("DOCE-PAGINATION-7.2 an entry numbered on its page takes no depth from its number's box at line height 1", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
    await open(page, 'minimal-paragraph', 100);
    // Numbered on each page, the entry's number is drawn in a one-digit box in its own font, which
    // stood below the baseline of an entry set tighter than that font and deepened its line.
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'tight-page-numbered-notes',
      parent: 'regression-base',
      footnotes: {
        numbering: 'page',
        text: { font: 'Lab Geist', size: '7pt', lineHeight: 1 },
      },
    };
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'tight-page-numbered-notes' },
      sections: [
        {
          name: 'main',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'A paragraph with a note.' },
                {
                  type: 'footnote',
                  attrs: { id: 'fn-tight', elementId: 'note-tight' },
                  content: [{ type: 'text', text: 'A note on one line.' }],
                },
              ],
            },
          ],
        },
      ],
    };
    await page.evaluate(
      async ([doc, tpl]) => {
        window.regressionLab.load(doc, tpl);
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
        window.regressionLab.drawAllLines(true);
        await document.fonts.ready;
        return window.stressLab.whenSettled();
      },
      [file, template] as const,
    );
    await expect(page.locator('.pm-footnote-entry-number .de-forced-lines__digits')).toHaveCount(1);
    expect(await readRegionGeometry(page)).toEqual([]);
  });

  test('DOCE-PAGINATION-11.9 a caption in a header or footer draws no number, as the engine lays it out', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
    await open(page, 'regions-and-footnotes', 100);
    const labels = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          ':is(.pm-page-header, .pm-page-footer) :is(.doc-table-caption-line, .doc-code-caption-line)',
        ),
      ].map((caption) => getComputedStyle(caption, '::before').content),
    );
    expect(labels.length).toBeGreaterThan(0);
    expect(new Set(labels)).toEqual(new Set(['none']));
  });
});
