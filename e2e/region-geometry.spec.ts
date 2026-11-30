import type { Page } from '@playwright/test';
import {
  REGRESSION_DOCUMENTS,
  type RegressionDocumentName,
} from '../labs/src/regression/regression-documents.js';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import { expect, test, waitForLab } from './fixtures.js';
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

const NAMES = Object.keys(REGRESSION_DOCUMENTS) as RegressionDocumentName[];

// The zooms of the one-result invariant (DOCE-LABS-8.1) other than 100 percent.
const ZOOMS = [50, 67, 75, 90, 110, 125, 133, 150, 175, 200] as const;
// The documents read at every zoom: styled headers and footers, and footnote areas whose numbers
// and text differ in size.
const ZOOMED: readonly RegressionDocumentName[] = [
  'regions-and-footnotes',
  'footnote-heavy',
  'section-settings',
];

/** Known differences by place, `<region> <page>` (pages from 0), with what owns the fix. */
type Known = Readonly<Record<string, string>>;

const placeOf = (found: RegionMismatch) => `${found.region} ${String(found.page)}`;

// A custom style's margins and a quote's margin passed to the region's edge, in a header or a
// footer: the page-edge and custom-style rules of the margins fix (pagination review 5, thread A).
const EDGE_MARGINS = 'thread A, region margins';
// Inline code taller than its line's text, whose line grows by what the browser rounds at the zoom
// (pagination review 5, W5).
const CODE_AT_ZOOM = 'W5, inline code at a zoom';

// What differs today at every zoom, by document. The check fails when a listed place no longer
// differs, so a fix removes its entry.
const KNOWN: Readonly<Partial<Record<RegressionDocumentName, Known>>> = {
  'regions-and-footnotes': {
    'header 0': EDGE_MARGINS,
    'header 1': EDGE_MARGINS,
    'header 2': EDGE_MARGINS,
    'header 3': EDGE_MARGINS,
    'header 4': EDGE_MARGINS,
    'header 5': EDGE_MARGINS,
    'footer 0': EDGE_MARGINS,
    'footer 1': EDGE_MARGINS,
    'footer 2': EDGE_MARGINS,
    'footer 3': EDGE_MARGINS,
  },
};

// What differs today at some of the other zooms only, by document: a place listed here has to
// differ at one of them at least.
const KNOWN_AT_ZOOM: Readonly<Partial<Record<RegressionDocumentName, Known>>> = {
  'regions-and-footnotes': {
    'footnotes 0': CODE_AT_ZOOM,
    'footnotes 1': CODE_AT_ZOOM,
    'footnotes 2': CODE_AT_ZOOM,
    'footnotes 3': CODE_AT_ZOOM,
    'footnotes 4': CODE_AT_ZOOM,
    'footnotes 5': CODE_AT_ZOOM,
  },
};

async function open(page: Page, name: RegressionDocumentName, zoom: number) {
  await page.goto(`regression.html?document=${name}&debug&zoom=${String(zoom)}`);
  await waitForLab(page);
  // Every page on forced lines, not only those near the screen (DOCE-PAGINATION-11.6).
  await page.evaluate(async () => {
    window.regressionLab.drawAllLines(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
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

test.describe('DOCE-LABS-8.13 planned region rooms are the drawn ones', () => {
  for (const name of NAMES) {
    test(`DOCE-LABS-8.13 ${name}`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
      await open(page, name, 100);
      const known = KNOWN[name] ?? {};
      expectAllHappen(known, await expectPlannedRooms(page, known));
    });
  }

  for (const name of ZOOMED) {
    test(`DOCE-LABS-8.13 ${name} at every zoom`, async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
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
    // Page geometry reads no font-relative length: the section's header takes no space below it, in
    // the plan and on the page, and not the document header's 8pt.
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const template = {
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
    const file = {
      formatVersion: 1,
      template: { id: 'section-em-gap' },
      sections: [
        { name: 'part_1', content: [paragraph('One short paragraph.')] },
        { name: 'part_2', content: [paragraph('One short paragraph.')] },
      ],
    };
    await page.evaluate(
      async ([doc, tpl]) => {
        window.regressionLab.load(doc as never, tpl as never);
        await new Promise((resolve) => setTimeout(resolve, 100));
        window.regressionLab.drawAllLines(true);
        await document.fonts.ready;
        return window.stressLab.whenSettled();
      },
      [file, template] as const,
    );
    await expect(page.locator('.pm-page-header')).toHaveCount(2);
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
