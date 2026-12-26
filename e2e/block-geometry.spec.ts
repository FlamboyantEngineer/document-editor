import type { Page } from '@playwright/test';
import {
  REGRESSION_DOCUMENT_NAMES,
  type RegressionDocumentName,
} from '../labs/src/regression/regression-documents.js';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import type { DocumentFile, StoredNode, TemplateFile } from '../src/model/index.js';
import { type GeometryMismatch, readBlockGeometry } from './block-geometry.js';
import { expect, test, waitForLab } from './fixtures.js';

// Planned block geometry is the drawn one (specs/LABS.md DOCE-LABS-8.10): for every document of the
// regression set, laid out with the DOM's measuring and with the layout engine, each top-level
// block of each page is drawn as tall as the layout planned it, as far below the block before it,
// and no page's content reaches past its room. Every place that differs today is listed below with
// the thread that owns its fix: a new difference fails, and so does a listed one that no longer
// happens, so a fix removes its entry in the same pull request.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

const NAMES = REGRESSION_DOCUMENT_NAMES;
// Under the text layout engine only: it becomes the only mode.
const MODES = ['pretext'] as const;
type Mode = (typeof MODES)[number];

/**
 * Known differences by place, each one block's fragment and kind (`figure 3#0 height`, numbered
 * as `GeometryMismatch.block`) or a page's overflow (`page 4 overflow`, from 0), with the thread
 * that owns its fix. A second block or fragment with the same fault is a new difference.
 */
type Known = Readonly<Record<string, string>>;

const placeOf = (found: GeometryMismatch) =>
  found.kind === 'overflow'
    ? `page ${String(found.page)} overflow`
    : `${found.block} ${found.kind}`;

// What differs today, by document and text layout. The check fails when a listed place no longer
// differs, so a fix removes its entry.
const KNOWN: Readonly<Partial<Record<`${RegressionDocumentName} ${Mode}`, Known>>> = {};

// Differences that depend on timing, which the check allows but does not ask for. The fixtures'
// figures hold an image that never loads (a cut GIF): the plan gives each no height, or the
// height of its drawn alt box, or of two, by whether the image's error came before the layout; an
// equation's plan likewise by whether it was drawn first. That the plan depends on timing is the
// fault, and its owner's. A figure's allowance holds only for a figure whose image did not load.
const NO_IMAGE =
  'Q2 atoms: a figure whose image never loads planned by whether its error came before the layout';
const TIMING = 'Q2 atoms (P1): display math planned by whether KaTeX drew it before the layout';
const CUT_IMAGES: ReadonlySet<RegressionDocumentName> = new Set([
  'caption-numbering',
  'columns',
  'contents-lists',
  'cross-references',
  'figures',
  'inline-images',
  'long-mixed',
  'roman-numbering-coverage',
]);
// The equations of the caption-numbering document, each its own place.
const CAPTION_EQUATIONS = Object.fromEntries(
  Array.from({ length: 8 }, (_, at) => [`math_display ${String(at + 1)}#0 height`, TIMING]),
);
const SOMETIMES: Readonly<Partial<Record<`${RegressionDocumentName} ${Mode}`, Known>>> = {
  'caption-numbering pretext': CAPTION_EQUATIONS,
};

// The fault a difference that depends on timing is allowed as: a figure whose image never loaded,
// in a document with cut images, or a listed place; none for any other difference.
function timingFault(name: RegressionDocumentName, mode: Mode, found: GeometryMismatch) {
  const figure = found.block.startsWith('figure ') && found.brokenImage === true;
  if (figure && CUT_IMAGES.has(name) && found.kind === 'height') return NO_IMAGE;
  return SOMETIMES[`${name} ${mode}`]?.[placeOf(found)];
}

async function open(page: Page, name: RegressionDocumentName, zoom = 100) {
  await page.goto(`regression.html?document=${name}&debug&zoom=${String(zoom)}`);
  await waitForLab(page);
  // Every page on forced lines, not only those near the screen (DOCE-PAGINATION-11.6).
  await page.evaluate(async () => {
    window.regressionLab.drawAllLines(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    await document.fonts.ready;
    // Each image settled, loaded or failed: a lazy one on a far page starts only once it is near
    // the screen, and the pages measured nothing before the layout engine loaded.
    const images = document.querySelectorAll<HTMLImageElement>('.de-document-editor__content img');
    for (const image of images) {
      if (image.complete) continue;
      image.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => {
        image.addEventListener('load', resolve, { once: true });
        image.addEventListener('error', resolve, { once: true });
      });
    }
    return window.stressLab.whenSettled();
  });
}

// The documents whose lines the zoom draws in other widths, and the zooms the lines invariant runs
// at a device pixel ratio of 1 besides 100 percent (DOCE-LABS-8.1).
const ZOOM_DOCUMENTS: readonly RegressionDocumentName[] = [
  'block-numbers',
  'code-blocks',
  'columns',
  'table-long-headerless',
  'table-merged-cells',
];
const ZOOMS = [50, 67, 75, 90, 110, 125, 150, 200] as const;

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

const fractionalPage: TemplateFile = {
  formatVersion: 1,
  id: 'fractional-page',
  page: { size: 'A5', margins: { left: '18mm', right: '19mm' } },
  styles: {
    paragraph: { size: '16px', lineHeight: 1.5 },
    table: { border: { width: '2px' }, cellPadding: '4px' },
  },
};

const tallTable: StoredNode = {
  type: 'table',
  content: [
    { type: 'caption', content: [{ type: 'text', text: 'Tall row' }] },
    {
      type: 'tableRow',
      content: [
        {
          type: 'tableCell',
          attrs: { rowHeight: 3200 },
          content: [paragraph('In the table')],
        },
      ],
    },
  ],
};

const fractionalPageFile: DocumentFile = {
  formatVersion: 1,
  sections: [{ content: [paragraph('Before'), tallTable, paragraph('After')] }],
};

const kindOf = (found: GeometryMismatch) =>
  found.kind === 'overflow' ? 'page overflow' : `${found.block.split(' ')[0] ?? ''} ${found.kind}`;

test.describe('DOCE-LABS-8.10 planned block geometry is the drawn one', () => {
  for (const name of NAMES) {
    for (const mode of MODES) {
      test(`DOCE-LABS-8.10 DOCE-LABS-4.1 DOCE-PAGINATION-2.2 DOCE-PAGINATION-4.1 DOCE-PAGINATION-10.9 ${name} with ${mode} text layout`, async ({
        page,
      }, testInfo) => {
        test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
        await open(page, name);
        const found = await readBlockGeometry(page);
        const known = KNOWN[`${name} ${mode}`] ?? {};
        const unknown = found.filter(
          (each) => !(placeOf(each) in known || timingFault(name, mode, each)),
        );
        expect(unknown, 'blocks drawn otherwise than planned, not known').toEqual([]);
        const places = new Set(found.map(placeOf));
        const gone = Object.entries(known).filter(([place]) => !places.has(place));
        expect(gone, 'known differences that no longer happen: remove them').toEqual([]);
      });
    }
  }

  for (const zoom of [50, 100, 200]) {
    test(`DOCE-LABS-8.10 measures a tall table and normal text on a fractional page at ${String(zoom)}%`, async ({
      page,
    }) => {
      await open(page, 'minimal-paragraph', zoom);
      await page.evaluate(([file, template]) => window.regressionLab.load(file, template), [
        fractionalPageFile,
        fractionalPage,
      ] as const);
      const content = page.locator('.pm-page-content');
      await expect(content.locator('> p[data-debug-height]')).toHaveCount(2);
      await expect(content.locator('> [data-debug-type="table_figure"]')).toHaveCount(1);
      await page.evaluate(() => window.stressLab.whenSettled());
      expect(await readBlockGeometry(page)).toEqual([]);
    });
  }

  // Lines are drawn in whole device pixels, so a zoom draws them otherwise than at 100 percent;
  // the documents of tables, rules, code and columns at every zoom the lines invariant runs
  // (DOCE-PAGINATION-10.10).
  for (const name of ZOOM_DOCUMENTS) {
    for (const zoom of ZOOMS) {
      test(`DOCE-LABS-8.10 ${name} at ${String(zoom)}%`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'chromium', 'checked at a device pixel ratio of 1');
        await open(page, name, zoom);
        const found = await readBlockGeometry(page);
        const unknown = found.filter((each) => !timingFault(name, 'pretext', each));
        expect(unknown, 'blocks drawn otherwise than planned').toEqual([]);
      });
    }
  }

  test('DOCE-LABS-8.10 detects a continued table whose cells outgrow the plan at 50%', async ({
    page,
  }) => {
    await open(page, 'block-numbers', 50);
    await page.addStyleTag({
      content: '.lab-document-editor .pm-page { content-visibility: visible !important; }',
    });
    const sheets = page.locator('.lab-document-editor .pm-page');
    const figure = sheets.nth(7).locator('.doc-table-figure');
    await expect(figure.locator('tbody > tr')).toHaveCount(30);
    expect(await readBlockGeometry(page)).toEqual([]);

    await page.addStyleTag({
      content: '.pm-page-content .doc-table-figure :is(td, th) { padding-block-end: 40px; }',
    });
    const found = await readBlockGeometry(page);
    expect(found).toContainEqual(
      expect.objectContaining({ block: 'table_figure 6#1', kind: 'height' }),
    );
    // The continuation is alone on its page, where an oversized block is allowed to overflow.
    expect(found).toContainEqual(expect.objectContaining({ page: 0, kind: 'overflow' }));
  });

  test('DOCE-PAGINATION-3.6 draws each part of a paragraph split after its hard breaks as planned', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    // Lines of text, each followed by two hard breaks, so splits fall both after a line's text
    // and after the empty line between the breaks.
    await page.evaluate(() => {
      const file = window.regressionLab.stored();
      const section = file?.sections[0];
      if (!file || !section) throw new Error('The regression lab holds no document');
      const content = Array.from({ length: 80 }, (_, line) => [
        { type: 'text', text: `   Line ${String(line + 1)}` },
        { type: 'lineBreak' },
        { type: 'lineBreak' },
      ]).flat();
      window.regressionLab.load({
        ...file,
        sections: [
          { ...section, content: [{ type: 'paragraph', attrs: { id: 'breaks' }, content }] },
        ],
      });
    });
    await waitForLab(page);
    await page.evaluate(async () => {
      window.regressionLab.drawAllLines(true);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      return window.stressLab.whenSettled();
    });
    const parts = page.locator('.pm-page-content > p[data-debug-height]');
    expect(await parts.count()).toBeGreaterThan(3);
    expect(await readBlockGeometry(page)).toEqual([]);
  });

  test('DOCE-LABS-8.10 a block drawn taller or lower than planned fails the check', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    expect(await readBlockGeometry(page)).not.toContainEqual(
      expect.objectContaining({ kind: 'overflow' }),
    );
    // A padding the plan does not know of on every paragraph, and every heading drawn lower.
    await page.addStyleTag({
      content: `.pm-page-content > p { padding-block-end: 12px; }
        .pm-page-content > :is(h1, h2, h3) { translate: 0 4px; }`,
    });
    const found = await readBlockGeometry(page);
    const kinds = new Set(found.map(kindOf));
    expect(kinds).toContain('paragraph height');
    expect(kinds).toContain('heading gap');
    expect(kinds).toContain('page overflow');
  });

  test('DOCE-LABS-8.10 image failures in geometry checks exclude editor separators', async ({
    page,
  }) => {
    await page.setContent(`
      <style>
        p, figure { height: 30px; margin: 0; }
      </style>
      <div class="de-document-editor__content">
        <div class="pm-page" data-debug-used="90" data-debug-free="250">
          <div class="pm-page-content">
            <p data-debug-type="paragraph" data-debug-height="20" data-debug-top="0">
              A trailing atom <img class="ProseMirror-separator" alt="">
            </p>
            <figure data-debug-type="figure" data-debug-height="20" data-debug-top="30">
              <img src="data:image/png;base64,Y3V0" alt="Broken image">
            </figure>
            <figure data-debug-type="figure" data-debug-height="20" data-debug-top="60">
              <img alt="Image without a source">
            </figure>
          </div>
        </div>
      </div>
    `);
    const heights = (await readBlockGeometry(page)).filter(({ kind }) => kind === 'height');
    expect(heights).toMatchObject([
      { block: 'paragraph 1#0', brokenImage: false },
      { block: 'figure 1#0', brokenImage: true },
      { block: 'figure 2#0', brokenImage: true },
    ]);
  });
});
