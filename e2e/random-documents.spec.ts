import type { Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import { keysOf } from '../src/components/keys-of.js';
import type { StoredNode, TemplateFile, TextSettings } from '../src/model/index.js';
import { readBlockGeometry } from './block-geometry.js';
import { mismatchedLines, readDrawnLines, readDrawnPages } from './drawn-lines.js';
import { expect, test, waitForLab } from './fixtures.js';
import { readPageEnds } from './page-ends.js';
import {
  type ProfileName,
  PROFILES,
  type RandomDocument,
  randomDocument,
  type TemplateKind,
} from './random-documents.js';
import { readRegionGeometry } from './region-geometry.js';

// Random documents are drawn as planned (specs/LABS.md DOCE-LABS-8.14): each listed seed of each
// profile makes a document of sixty random blocks, on the regression set's base template or on a
// template of random pages, styles, headers, footers and footnotes, and every page of it holds the
// one-result invariant (DOCE-LABS-8.1), its blocks' planned geometry (8.10), its regions' planned
// rooms (8.13), and ends inside its bottom margin. A seed is listed only once it passes: a seed
// that fails is a fault to reduce and fix, never a reason to widen what the checks allow.
//
// The pull request checks run the listed seeds at 100 percent. The weekly run
// (`.github/workflows/random-documents.yml`) runs them at the other zooms too, and sweeps a range
// of seeds that are not listed, so a fault none of the listed seeds reaches shows up there.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

const KINDS: readonly TemplateKind[] = ['base', 'random', 'sections'];

/**
 * The seeds that pass, by profile and template: at most two of each, as a table's document takes
 * some fifteen seconds; the weekly sweep runs the others.
 */
const LISTED: Readonly<Record<ProfileName, Readonly<Record<TemplateKind, readonly number[]>>>> = {
  text: { base: [1, 2], random: [1, 2], sections: [1, 2] },
  marks: { base: [2, 8], random: [3, 7], sections: [4, 7] },
  notes: { base: [1, 2], random: [3, 4], sections: [6, 8] },
  tables: { base: [1, 2], random: [4, 12], sections: [6, 9] },
  lists: { base: [1, 2], random: [1, 3], sections: [4, 6] },
  objects: { base: [1, 2], random: [2, 5], sections: [1, 2] },
  all: { base: [1, 2], random: [8, 10], sections: [7, 16] },
};

// The zooms to run, and the range of seeds to sweep beside the listed ones, for the weekly run:
// `RANDOM_DOCUMENT_ZOOMS=50,100,200` and `RANDOM_DOCUMENT_SWEEP=1-40`.
const ZOOMS = (process.env.RANDOM_DOCUMENT_ZOOMS ?? '100').split(',').map(Number);
const SWEEP = /^(\d+)-(\d+)$/.exec(process.env.RANDOM_DOCUMENT_SWEEP ?? '');

function seedsOf(profile: ProfileName, kind: TemplateKind): number[] {
  const listed = LISTED[profile][kind];
  if (!SWEEP) return [...listed];
  const first = Number(SWEEP[1]);
  const swept = Array.from({ length: Number(SWEEP[2]) - first + 1 }, (_, at) => first + at);
  return [...new Set([...listed, ...swept])];
}

/** Opens a random document in the regression lab, every page on the engine's lines, settled. */
async function open(page: Page, made: RandomDocument, zoom: number) {
  await page.goto(`regression.html?document=minimal-paragraph&debug&zoom=${String(zoom)}`);
  await waitForLab(page);
  await page.evaluate(([file, template]) => window.regressionLab.load(file, template), [
    made.file,
    made.template,
  ] as const);
  await expect.poll(() => page.evaluate(() => window.regressionLab.layout() !== null)).toBe(true);
  await page.evaluate(async () => {
    // Every page on forced lines, not only those near the screen (DOCE-PAGINATION-11.6).
    window.regressionLab.drawAllLines(true);
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    await document.fonts.ready;
    await window.stressLab.whenSettled();
    // Each image loaded: a lazy one on a far page starts only once it is near the screen.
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
  // The layout the pages end on, not one laid out before the fonts and images settled.
  await expect
    .poll(() => page.evaluate(() => window.regressionLab.layout()?.provisional), {
      timeout: 30_000,
    })
    .toBe(false);
  await page.evaluate(() => window.stressLab.whenSettled());
}

const FORCED = '.de-forced-lines';

/** Every difference between the pages drawn and their plan, by check; all empty when none. */
async function differences(page: Page) {
  const computed = await page.evaluate(() => window.regressionLab.textLines());
  const drawn = await readDrawnPages(page, FORCED);
  const forced = computed.map(({ blocks }) =>
    blocks
      .filter((block) => block.lines !== null)
      .map((block) => `${block.elementId}#${String(block.part)}`),
  );
  return {
    pages: drawn.pages - computed.length,
    forced: drawn.forced.flatMap((blocks, at) =>
      blocks.join() === forced[at]?.join()
        ? []
        : [{ page: at, drawn: blocks, planned: forced[at] }],
    ),
    lines: await mismatchedLines(page, computed),
    wrapped: await page.evaluate(() => window.regressionLab.wrappedLines()),
    geometry: await readBlockGeometry(page),
    regions: await readRegionGeometry(page),
    ends: await readPageEnds(page),
  };
}

const NONE = { pages: 0, forced: [], lines: [], wrapped: [], geometry: [], regions: [], ends: [] };

// A document of the given blocks in one section, on the base template with this paragraph style:
// the minimal documents the seeds of issue 803's block heights were reduced to.
function minimalDocument(
  content: StoredNode[],
  paragraph: TextSettings,
  footnotes?: TemplateFile['footnotes'],
): RandomDocument {
  const { file, template } = randomDocument(1, 'text', 'base', 0);
  return {
    file: { ...file, sections: [{ name: 'body', content }] },
    template: {
      ...template,
      styles: { ...template.styles, paragraph },
      ...(footnotes && { footnotes }),
    },
  };
}

const text = (words: string): StoredNode => ({ type: 'text', text: words });
const words = (count: number) =>
  Array.from({ length: count }, (_, at) => `word${String(at % 7)}`).join(' ');
const paragraph = (id: string, count: number): StoredNode => ({
  type: 'paragraph',
  attrs: { id },
  content: [text(words(count))],
});
const column = (id: string, content: StoredNode[]): StoredNode => ({
  type: 'column',
  attrs: { id },
  content,
});

test.describe('DOCE-LABS-8.14 random documents are drawn as planned', () => {
  for (const profile of keysOf(PROFILES)) {
    for (const kind of KINDS) {
      for (const seed of seedsOf(profile, kind)) {
        for (const zoom of ZOOMS) {
          test(`DOCE-LABS-8.14 DOCE-PAGINATION-10.4 ${profile} document ${String(seed)} on the ${kind} template at ${String(zoom)}%`, async ({
            page,
          }) => {
            // The largest documents hold some three hundred pages, each drawn on its lines.
            test.setTimeout(120_000);
            await open(page, randomDocument(seed, profile, kind), zoom);
            expect(await differences(page), 'pages drawn otherwise than planned').toEqual(NONE);
          });
        }
      }
    }
  }

  test('DOCE-LABS-8.14 a seed makes the same document every time, and another seed another', () => {
    expect(randomDocument(3, 'all', 'random')).toEqual(randomDocument(3, 'all', 'random'));
    expect(randomDocument(3, 'all', 'random')).not.toEqual(randomDocument(4, 'all', 'random'));
    expect(randomDocument(3, 'all', 'base').template).not.toEqual(
      randomDocument(3, 'all', 'random').template,
    );
  });

  test('DOCE-LABS-8.1 DOCE-LABS-8.14 reads emoji clusters on the same drawn line as raised text', async ({
    page,
  }) => {
    await page.setContent(`
      <div class="de-document-editor__content">
        <div class="pm-page">
          <p data-id="82b10004" style="font: 20px/28px Arial"><sup style="position:relative;top:-8px;vertical-align:baseline">x</sup> 😀 👨‍👩‍👧‍👦</p>
        </div>
      </div>
    `);
    expect(await readDrawnLines(page, [{ page: 0, elementId: '82b10004', part: 0 }])).toEqual([
      ['x 😀 👨‍👩‍👧‍👦'],
    ]);
  });

  test('DOCE-LABS-8.1 DOCE-LABS-8.14 reads tightly spaced rows that start at the same edge', async ({
    page,
  }) => {
    await page.setContent(`
      <style>.line-end::after { content: '\\A'; white-space: pre; }</style>
      <div class="de-document-editor__content">
        <div class="pm-page">
          <p data-id="82b10004" style="font: 20px/18px monospace"><span class="line-end">?</span>query=1</p>
        </div>
      </div>
    `);
    expect(await readDrawnLines(page, [{ page: 0, elementId: '82b10004', part: 0 }])).toEqual([
      ['?', 'query=1'],
    ]);
  });

  test('DOCE-LABS-8.1 DOCE-LABS-8.14 counts a line holding a wide atom before indented text', async ({
    page,
  }) => {
    await page.setContent(`
      <style>.line-end::after { content: '\\A'; white-space: pre; }</style>
      <div class="de-document-editor__content">
        <div class="pm-page">
          <p data-id="82b10004" style="font: 20px/18px monospace">Before<span class="line-end"></span><span contenteditable="false">Wide mention</span><span class="line-end"></span><span style="margin-inline-start: 2ch">After</span></p>
        </div>
      </div>
    `);
    expect(await readDrawnLines(page, [{ page: 0, elementId: '82b10004', part: 0 }])).toEqual([
      ['Before', '', 'After'],
    ]);
  });

  test('DOCE-LABS-8.14 DOCE-PAGINATION-7.2 a footnote number adds no height to a tight line', async ({
    page,
  }) => {
    const footnote = (id: string): StoredNode => ({
      type: 'footnote',
      attrs: { id: `fn-${id}`, elementId: id },
      content: [text('A note.')],
    });
    const cited: StoredNode[] = [text(words(6)), footnote('a0000002'), text(words(30))];
    cited.push(footnote('a0000003'), text(words(20)));
    await open(
      page,
      minimalDocument(
        [{ type: 'paragraph', attrs: { id: 'a0000001' }, content: cited }],
        { font: 'Georgia', size: '9pt', lineHeight: 1 },
        // Numbered on each page, a marker's number is drawn in its one-digit box.
        { numbering: 'page' },
      ),
      100,
    );
    expect(await differences(page)).toEqual(NONE);
  });

  test('DOCE-LABS-8.14 DOCE-PAGINATION-9.5 a line of 8pt text holding math is as tall as planned', async ({
    page,
  }) => {
    const math: StoredNode = { type: 'math', attrs: { source: String.raw`\sum_{i=1}^{n} i` } };
    await open(
      page,
      minimalDocument(
        [{ type: 'paragraph', attrs: { id: 'a0000001' }, content: [text('x '), math, text(' y')] }],
        { font: 'Serif', size: '8pt', lineHeight: 1.15 },
      ),
      100,
    );
    expect(await differences(page)).toEqual(NONE);
  });

  test('DOCE-LABS-8.14 DOCE-PAGINATION-4.7 a column with nothing on a page takes only its padding', async ({
    page,
  }) => {
    // The section splits after the fourth paragraph of its last column, so the next page holds
    // only that column's last, small paragraph, shorter than a line of the empty paragraphs the
    // other columns hold there.
    const filler = Array.from({ length: 18 }, (_, at) => paragraph(`b00000${String(10 + at)}`, 40));
    const long = Array.from({ length: 4 }, (_, at) => paragraph(`c00000${String(10 + at)}`, 12));
    long.push({
      type: 'paragraph',
      attrs: { id: 'a0000008', style: 'small' },
      content: [text('word0')],
    });
    const columns: StoredNode = {
      type: 'columns',
      attrs: { id: 'a0000002', preset: 'thirds' },
      content: [
        column('a0000003', [paragraph('a0000004', 4)]),
        column('a0000005', [paragraph('a0000006', 4)]),
        column('a0000007', long),
      ],
    };
    await open(page, minimalDocument([...filler, columns], { size: '12pt', lineHeight: 1.5 }), 100);
    const placeholders = page.locator(
      '.pm-page .doc-layout-column > p[data-continuation-placeholder]',
    );
    await expect(placeholders).not.toHaveCount(0);
    expect(await differences(page)).toEqual(NONE);
  });

  test('DOCE-LABS-8.14 a page drawn taller or wider than planned fails the check', async ({
    page,
  }) => {
    await open(page, randomDocument(1, 'text', 'base'), 100);
    expect(await differences(page)).toEqual(NONE);
    // Paragraphs drawn narrower and lower than planned, and a header taller.
    await page.addStyleTag({
      content: `.pm-page-content > p { padding-inline-end: 40px; padding-block-start: 6px; }
        .pm-page-header { padding-block-end: 9px; }`,
    });
    const found = await differences(page);
    expect(found.lines.length, 'lines drawn otherwise').toBeGreaterThan(0);
    expect(found.wrapped.length, 'lines wrapped by the browser').toBeGreaterThan(0);
    expect(found.geometry.length, 'blocks drawn otherwise').toBeGreaterThan(0);
    expect(found.regions, 'headers drawn otherwise').toContainEqual(
      expect.objectContaining({ region: 'header' }),
    );
    expect(found.ends, 'pages drawn past their bottom margin').toContainEqual(
      expect.objectContaining({ kind: 'past' }),
    );
  });

  test('DOCE-LABS-8.14 DOCE-PAGINATION-10.10 lines drawn taller than planned fail the check, though their block keeps its height', async ({
    page,
  }) => {
    await open(page, randomDocument(1, 'text', 'base'), 110);
    expect(await differences(page)).toEqual(NONE);
    await page.addStyleTag({ content: '.pm-page-content > p { line-height: 3 !important; }' });
    const found = await differences(page);
    expect(found.geometry, 'blocks drawn at their planned height').not.toContainEqual(
      expect.objectContaining({ kind: 'height' }),
    );
    expect(found.geometry, 'lines drawn taller').toContainEqual(
      expect.objectContaining({ kind: 'lines' }),
    );
  });
});
