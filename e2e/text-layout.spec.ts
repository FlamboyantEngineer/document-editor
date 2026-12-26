import type { Page } from '@playwright/test';
import {
  REGRESSION_DOCUMENT_NAMES,
  type RegressionDocumentName,
} from '../labs/src/regression/regression-documents.js';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { StressProbe } from '../labs/src/stress/stress-probe.js';
import { drawnNumbers } from './drawn-numbers.js';
import { expect, test, waitForLab } from './fixtures.js';

// The pages laid out and drawn with the text layout engine (specs/PAGINATION.md
// DOCE-PAGINATION-11): each regression document's forced blocks drawn on exactly the lines the
// engine computed.

declare global {
  interface Window {
    regressionLab: RegressionProbe;
    stressLab: StressProbe;
  }
}

const NAMES = REGRESSION_DOCUMENT_NAMES;

// With the layout debugging, whose page room the overflow check reads (DOCE-LABS-8.10), unless
// `plain`: its height labels take the place of generated numbers.
async function open(page: Page, name: RegressionDocumentName, plain = false) {
  await page.goto(`regression.html?document=${name}${plain ? '' : '&debug'}`);
  await waitForLab(page);
}

// What the pages drew: the forced blocks' computed lines, the guard's faults and the engine's
// lines. A header's, footer's or footnote area's block has no element id: it is named by its page,
// its region and its index in it.
const lineKey = (id: string, part: number) => `${id}#${String(part)}`;
const regionKey = (page: number, region: string, index: number) =>
  `${String(page)}:${region}:${String(index)}`;

async function readLines(page: Page) {
  const read = await page.evaluate(() => {
    const pages = [...document.querySelectorAll('.de-document-editor__content .pm-page')];
    const regions = ['header', 'footer', 'footnotes'];
    // Only the pages near the screen are drawn on forced lines (DOCE-PAGINATION-11.6).
    const forced = [...document.querySelectorAll<HTMLElement>('.de-forced-lines')].map((block) => {
      const region = regions.find((name) => block.closest(`.pm-page-${name}`)) ?? null;
      const at = pages.findIndex((each) => each.contains(block));
      const area = region ? pages[at]?.querySelector(`.pm-page-${region}`) : null;
      // A table's or code's caption line is one of a region's blocks, as the line reader takes it.
      const blocks = area?.querySelectorAll(
        ':is(p, h1, h2, h3, h4, h5, h6, pre, .doc-caption-line)',
      );
      return {
        id: block.dataset.id ?? '',
        part: Number(block.dataset.splitPartIndex ?? 0),
        region,
        page: at,
        index: [...(blocks ?? [])].indexOf(block),
        drawn: Number(block.dataset.lines),
      };
    });
    return {
      lines: window.regressionLab.textLines(),
      forced,
      wrapped: window.regressionLab.wrappedLines(),
    };
  });
  const computed = new Map(
    read.lines.flatMap((each, at) => {
      const inRegion = new Map<string, number>();
      return each.blocks.map((block) => {
        const lines = block.lines?.length ?? null;
        if (!block.region) return [lineKey(block.elementId, block.part), lines] as const;
        const index = inRegion.get(block.region) ?? 0;
        inRegion.set(block.region, index + 1);
        return [regionKey(at, block.region, index), lines] as const;
      });
    }),
  );
  const forced = read.forced.map(({ id, part, region, page: at, index, drawn }) => {
    const key = region ? regionKey(at, region, index) : lineKey(id, part);
    return { id: key, drawn, computed: computed.get(key) };
  });
  return {
    forced,
    mismatched: forced.filter((block) => block.drawn !== block.computed),
    wrapped: read.wrapped,
  };
}

// A table split over two pages draws its caption's number again on its later part, with the
// continued suffix and without counting (DOCE-OBJECTS-2.2): the third chapter's first table,
// "Sowing dates, seeds", which the fixture's 1 by 1 figures leave at a page end. The entry
// follows that page break; a change that moves caption-numbering's pages may move it.
const numbers = (chapter: string, at: string, splitTable = false) => [
  `${chapter}.`,
  `Figure ${chapter}${at}1 -`,
  `Table ${chapter}${at}1 -`,
  ...(splitTable ? [`Table ${chapter}${at}1 -`] : []),
  `Code Block ${chapter}${at}1 -`,
  `(Eq. ${chapter}${at}1)`,
  ...(at === '.'
    ? [
        `${chapter}.1`,
        `Figure ${chapter}.2 -`,
        `Table ${chapter}.2 -`,
        `Code Block ${chapter}.2 -`,
        `(Eq. ${chapter}.2)`,
      ]
    : []),
];

test.describe('the layout engine on the pages', () => {
  for (const name of NAMES) {
    test(`DOCE-LABS-6.1 DOCE-PAGINATION-11.2 DOCE-PAGINATION-11.4 DOCE-LABS-4.1 draws ${name} on the engine's lines`, async ({
      page,
    }) => {
      await open(page, name);
      const laid = await readLines(page);
      expect(laid.wrapped).toEqual([]);
      expect(laid.mismatched).toEqual([]);
    });
  }

  test('DOCE-PAGINATION-11.1 DOCE-PAGINATION-11.2 keeps a typed paragraph on the engine lines', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const before = await page.evaluate(() => {
      const block = window.regressionLab
        .textLines()[0]
        ?.blocks.find((each) => each.lines && !each.region);
      return block ? { id: block.elementId, lines: block.lines?.length ?? 0 } : null;
    });
    if (!before) throw new Error('no paragraph on the first page');
    const paragraph = page.locator(`.de-forced-lines[data-id="${before.id}"]`).first();
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' and some more words to lay out on the lines of this paragraph');
    await page.evaluate(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      return window.stressLab.whenSettled();
    });
    const after = await readLines(page);
    expect(after.wrapped).toEqual([]);
    expect(after.mismatched).toEqual([]);
    await expect(paragraph).toContainText('lines of this paragraph');
  });

  test('DOCE-PAGINATION-9.12 draws a right-to-left document from the right, and Hebrew in a left-to-right one from the left, on the engine lines', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const id = await page.evaluate(
      () =>
        window.regressionLab
          .textLines()[0]
          ?.blocks.find((each) => (each.lines?.length ?? 0) > 2 && each.part === 0)?.elementId,
    );
    if (!id) throw new Error('no paragraph of three lines on the first page');
    const paragraph = page.locator(`.de-forced-lines[data-id="${id}"]`).first();
    await expect(paragraph).toHaveAttribute('dir', 'ltr');
    // Its first strong letter becomes Hebrew: the paragraph stays in the document's direction.
    await paragraph.click({ position: { x: 1, y: 4 } });
    await page.keyboard.type('שלום עולם ');
    const settle = () =>
      page.evaluate(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 100);
        });
        return window.stressLab.whenSettled();
      });
    await settle();
    await expect(paragraph).toHaveAttribute('dir', 'ltr');
    // The same document set right to left: every paragraph runs from the right.
    await page.evaluate(() => {
      const stored = window.regressionLab.stored();
      if (stored) window.regressionLab.load({ ...stored, direction: 'rtl' });
    });
    await settle();
    await expect(page.locator('.de-document-editor__content').first()).toHaveAttribute(
      'dir',
      'rtl',
    );
    await expect(paragraph).toHaveAttribute('dir', 'rtl');
    const after = await readLines(page);
    expect(after.wrapped).toEqual([]);
    expect(after.mismatched).toEqual([]);
    // Every line starts at the right edge: the rightmost box of each drawn line meets it.
    const gaps = await paragraph.evaluate((element) => {
      const right = element.getBoundingClientRect().right;
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines = new Map<number, number>();
      for (const rect of range.getClientRects()) {
        if (rect.width === 0) continue;
        const top = Math.round(rect.top + rect.height / 2);
        lines.set(top, Math.max(lines.get(top) ?? -Infinity, rect.right));
      }
      return [...lines.values()].map((edge) => Math.round(right - edge));
    });
    expect(gaps.length).toBeGreaterThan(2);
    expect(gaps.every((gap) => Math.abs(gap) <= 1)).toBe(true);
  });

  test('DOCE-PAGINATION-11.6 draws on forced lines only the pages near the screen', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const pages = page.locator('.de-document-editor__content .pm-page');
    // The pages holding forced blocks, by index.
    const forcedPages = () =>
      pages.evaluateAll((all) =>
        all.flatMap((each, index) => (each.querySelector('.de-forced-lines') ? [index] : [])),
      );
    // The last page with a block the engine draws.
    const last = await page.evaluate(() =>
      window.regressionLab
        .textLines()
        .findLastIndex((each) => each.blocks.some((block) => block.lines !== null)),
    );
    expect(last).toBeGreaterThan(10);
    expect(await forcedPages()).not.toContain(last);
    await pages.nth(last).scrollIntoViewIfNeeded();
    await expect.poll(forcedPages).toContain(last);
    // Beside the pages near the end, only the first stays drawn: it holds the caret.
    const far = (await forcedPages()).filter((index) => index > 0 && index < last - 4);
    expect(far).toEqual([]);
    const after = await readLines(page);
    expect(after.wrapped).toEqual([]);
    expect(after.mismatched).toEqual([]);
  });

  test('DOCE-PAGINATION-11.6 draws a page on forced lines before it scrolls into view', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    // Scrolls the document so a page starts a quarter of a screen below the visible area, and
    // tells whether that page is drawn on forced lines.
    const justBelow = (index: number) =>
      page.evaluate((at) => {
        const scroller = document.querySelector('.ui-scroll-region__viewport');
        const target = document.querySelectorAll('.de-document-editor__content .pm-page')[at];
        if (!scroller || !target) throw new Error('no scroll region or page');
        const below = target.getBoundingClientRect().top - scroller.getBoundingClientRect().bottom;
        scroller.scrollTop += below - scroller.clientHeight / 4;
      }, index);
    const forced = (index: number) =>
      page
        .locator('.de-document-editor__content .pm-page')
        .nth(index)
        .evaluate((each) => Boolean(each.querySelector('.de-forced-lines')));
    // The pages with a block the engine draws, one far down and one back up.
    const engine = await page.evaluate(() =>
      window.regressionLab
        .textLines()
        .flatMap((each, index) => (each.blocks.some((block) => block.lines) ? [index] : [])),
    );
    const far = engine[Math.floor(engine.length * 0.6)] ?? 0;
    const back = engine[Math.floor(engine.length * 0.3)] ?? 0;
    expect(back).toBeGreaterThan(1);
    for (const index of [far, back]) {
      await justBelow(index);
      await expect.poll(() => forced(index), { message: `page ${String(index)}` }).toBe(true);
    }
  });

  test('DOCE-PAGINATION-11.6 snapshots every page on the engine lines', async ({ page }) => {
    await open(page, 'long-mixed');
    const counts = await page.evaluate(async () => {
      const html = await window.regressionLab.snapshot();
      const snapshot = new DOMParser().parseFromString(html, 'text/html');
      const computed = window.regressionLab
        .textLines()
        .flatMap((each) => each.blocks)
        .filter((block) => block.lines !== null).length;
      return {
        computed,
        printed: snapshot.querySelectorAll('.de-forced-lines').length,
        shown: document.querySelectorAll('.de-forced-lines').length,
      };
    });
    expect(counts.printed).toBe(counts.computed);
    expect(counts.shown).toBeLessThan(counts.computed);
  });

  test('DOCE-HOST-1.14.2 draws the pages without a synthesised bold or italic', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const synthesis = await page.evaluate(() => {
      const sheet = document.querySelector<HTMLElement>('.de-document-editor__content .pm-page');
      return sheet ? getComputedStyle(sheet).fontSynthesis : null;
    });
    expect(synthesis).toBe('none');
  });

  test('DOCE-PAGINATION-11.6 keeps every page on the engine lines through a snapshot when the host asked', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const forced = () => page.evaluate(() => document.querySelectorAll('.de-forced-lines').length);
    const computed = await page.evaluate(
      () =>
        window.regressionLab
          .textLines()
          .flatMap((each) => each.blocks)
          .filter((block) => block.lines !== null).length,
    );
    await page.evaluate(() => window.regressionLab.drawAllLines(true));
    await expect.poll(forced).toBe(computed);
    await page.evaluate(() => window.regressionLab.snapshot());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await forced()).toBe(computed);
    await page.evaluate(() => window.regressionLab.drawAllLines(false));
    await expect.poll(forced).toBeLessThan(computed);
  });

  test('DOCE-PAGINATION-11.9 draws every heading, caption and equation number the template gives', async ({
    page,
  }) => {
    await open(page, 'caption-numbering', true);
    const drawn = (await drawnNumbers(page)).flat();
    expect(drawn).toEqual([
      'i.',
      'Figure i -',
      '(Eq. i)',
      ...numbers('1', '.'),
      ...numbers('2', '.'),
      ...numbers('3', '.', true),
      ...numbers('A', '-'),
    ]);
  });

  test('DOCE-PAGINATION-11.2 draws a footnote entry on forced lines as every other forced block', async ({
    page,
  }) => {
    await open(page, 'footnotes-in-structures', true);
    const [body, entry] = await page.evaluate(
      (selectors) =>
        selectors.map((selector) => {
          const block = document.querySelector<HTMLElement>(selector);
          if (!block) return null;
          const style = getComputedStyle(block);
          return {
            align: style.textAlign,
            overhang: style.marginInlineEnd,
            indent: style.textIndent,
          };
        }),
      [
        '.pm-page-content > p.de-forced-lines[data-lines]',
        '.pm-page-footnotes .de-forced-lines[data-lines]',
      ],
    );
    const styles = { body, entry };
    expect(styles.body, 'a forced body paragraph').not.toBeNull();
    // Aligned to its start, its end overhanging, its first line indented by the engine's indent.
    expect(styles.entry).toEqual({ align: 'start', overhang: '-8px', indent: '0px' });
    expect(styles.entry).toEqual(styles.body);
  });

  test("DOCE-PAGINATION-11.2 draws a numbered paragraph on the engine's lines, its text after its number's gutter", async ({
    page,
  }) => {
    await page.goto('sections.html');
    await waitForLab(page);
    const numbered = page.locator(
      '.de-document-editor__content .pm-page-content > p[data-paragraph-number]',
    );
    // Only pages near the screen are drawn on forced lines (DOCE-PAGINATION-11.6).
    await numbered.first().scrollIntoViewIfNeeded();
    await expect(numbered.first()).toHaveClass(/de-forced-lines/);
    const drawn = await numbered.evaluateAll((paragraphs) =>
      paragraphs
        .filter((paragraph) => paragraph.classList.contains('de-forced-lines'))
        .map((paragraph) => {
          const box = paragraph.getBoundingClientRect();
          // Each line's first character, by the line it is drawn on.
          const starts = new Map<number, number>();
          const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            for (let at = 0; at < (text.textContent ?? '').length; at += 1) {
              const range = document.createRange();
              range.setStart(text, at);
              range.setEnd(text, at + 1);
              const rect = range.getBoundingClientRect();
              if (rect.width === 0) continue;
              const top = Math.round(rect.top);
              if (!starts.has(top)) starts.set(top, rect.left - box.left);
            }
          }
          return { lines: Number(paragraph.dataset.lines), starts: [...starts.values()] };
        }),
    );
    expect(drawn.length, 'numbered paragraphs on forced lines').toBeGreaterThan(1);
    for (const { lines, starts } of drawn) {
      // The browser breaks no line of its own.
      expect(starts).toHaveLength(lines);
      // The label fits the gutter it reserves: the first line's text starts where the others do.
      const [first = 0, ...rest] = starts;
      expect(first, 'the text starts past the number').toBeGreaterThan(0);
      for (const start of rest) expect(Math.abs(start - first)).toBeLessThan(1);
    }
  });

  test("DOCE-PAGINATION-11.2 DOCE-PAGINATION-11.9 DOCE-NUMBERING-6.1 draws a numbered paragraph's later part with no number, its lines at the text position", async ({
    page,
  }) => {
    await page.goto('sections.html');
    await waitForLab(page);
    const appendix = page.locator('.de-document-editor__content .pm-section').nth(1);
    await appendix.locator('.pm-page-content > p[data-paragraph-number]').first().click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' The rows along the wall were planted in spring.'.repeat(120));
    const later = appendix.locator('.pm-page-content > p[data-split-part-index="1"]');
    await expect(later).toHaveCount(1);
    await later.scrollIntoViewIfNeeded();
    await expect(later).toHaveClass(/de-forced-lines/);
    await expect(later).toHaveAttribute('data-paragraph-continued', 'true');
    await expect(async () => {
      const drawn = await later.evaluate((paragraph) => {
        const box = paragraph.getBoundingClientRect();
        const starts = new Map<number, number>();
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode()) {
          for (let at = 0; at < (text.textContent ?? '').length; at += 1) {
            const range = document.createRange();
            range.setStart(text, at);
            range.setEnd(text, at + 1);
            const rect = range.getBoundingClientRect();
            if (rect.width === 0) continue;
            const top = Math.round(rect.top);
            if (!starts.has(top)) starts.set(top, rect.left - box.left);
          }
        }
        const number = getComputedStyle(paragraph, '::before').content;
        return { lines: Number(paragraph.dataset.lines), starts: [...starts.values()], number };
      });
      expect(drawn.number, 'no number drawn').toBe('none');
      expect(drawn.starts).toHaveLength(drawn.lines);
      // Every line starts at the text position, past the number's gutter, as the first part's
      // later lines do.
      const [first = 0, ...rest] = drawn.starts;
      expect(first).toBeGreaterThan(0);
      for (const start of rest) expect(Math.abs(start - first)).toBeLessThan(1);
    }).toPass();
  });

  test('DOCE-PAGINATION-11.3 gives no computed lines in the web layout', async ({ page }) => {
    await page.goto('regression.html?document=long-mixed&layout=web');
    await waitForLab(page);
    expect(await page.evaluate(() => window.regressionLab.textLines())).toEqual([]);
  });
});

test.describe('served fonts', () => {
  test('DOCE-HOST-1.14.1 DOCE-PAGINATION-12.5 DOCE-EDITOR-7.3 shows the document without pages and says why when the host serves no shaper', async ({
    page,
  }) => {
    await page.goto('regression.html?document=long-mixed&fonts=none');
    await waitForLab(page);
    const root = page.locator('.de-document-editor').first();
    await expect(root).toHaveAttribute('data-text-layout-reason', 'no-shaper');
    await expect(root).toHaveAttribute('data-layout', 'web');
    await expect(page.getByText('The pages cannot be laid out')).toBeVisible();
    await expect(page.locator('.de-forced-lines')).toHaveCount(0);
  });

  test('DOCE-HOST-1.14.2 DOCE-PAGINATION-12.5 draws the pages from the served faces only, never synthesised', async ({
    page,
  }) => {
    await open(page, 'long-mixed');
    const root = page.locator('.de-document-editor').first();
    await expect(root).toHaveAttribute('data-text-layout', 'pretext');
    await expect(root).not.toHaveAttribute('data-text-layout-reason');
    const drawn = await page.evaluate(() => ({
      faces: [...document.fonts]
        .flatMap((face) =>
          face.family === 'Arial' && face.status === 'loaded'
            ? [`${face.weight} ${face.style}`]
            : [],
        )
        .sort(),
      synthesis: getComputedStyle(
        document.querySelector('.de-document-editor__content .pm-page-content') ?? document.body,
      ).fontSynthesis,
    }));
    expect(drawn.faces).toEqual(['400 italic', '400 normal', '700 italic', '700 normal']);
    expect(drawn.synthesis).toBe('none');
  });

  test('DOCE-PAGINATION-12.5 draws a generic family the template names as the served family it is measured in', async ({
    page,
  }) => {
    // The regression base template's paragraphs are in `Serif`, its code in the default monospace.
    await open(page, 'long-mixed');
    const family = (selector: string) =>
      page
        .locator(`.de-document-editor__content .pm-page-content ${selector}`)
        .first()
        .evaluate((element) => getComputedStyle(element).fontFamily);
    expect(await family('p')).toBe('"Times New Roman"');
    expect(await family('pre')).toBe('"Courier New"');
  });

  const documents: readonly RegressionDocumentName[] = [
    'long-mixed',
    'code-blocks',
    'table-rich-cells',
    'footnotes-in-structures',
    'math',
  ];
  for (const name of documents) {
    test(`DOCE-PAGINATION-12.5 draws every text of ${name}'s pages in a family the host serves`, async ({
      page,
    }) => {
      await open(page, name);
      await page.evaluate(() => window.regressionLab.drawAllLines(true));
      // Each element that holds text and its first family, where that family has no served face.
      // Not yet MathML, which the browser draws in its own `math` family and the engine measures as
      // drawn (DOCE-PAGINATION-10.8); serving its font is the math atoms' open item (Q2).
      const unserved = await page.evaluate(() => {
        const served = new Set(
          [...document.fonts].map((face) => face.family.replaceAll(/^"|"$/gu, '')),
        );
        const found = new Set<string>();
        const root = document.querySelector('.de-document-editor__content');
        const walker = document.createTreeWalker(root ?? document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const element = node.parentElement;
          if (!element || !node.textContent?.trim() || element.closest('math')) continue;
          if (!element.closest('.pm-page')) continue;
          const first = getComputedStyle(element).fontFamily.split(',')[0]?.trim() ?? '';
          const family = first.replaceAll(/^"|"$/gu, '');
          if (!served.has(family)) found.add(`${element.localName}: ${first}`);
        }
        return [...found].sort();
      });
      expect(unserved).toEqual([]);
    });
  }
});

// Each drawn line of a block, but its last unless `last`: how far its first and last characters
// stand in from the block's text column, spaces left out. The column is the block's box less its
// end overhang.
const lineInsets = (page: Page, selector: string, last = false) =>
  page
    .locator(selector)
    .first()
    .evaluate((element, keepLast) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const left = box.left + Number.parseFloat(style.paddingLeft);
      const right = box.right - Number.parseFloat(style.paddingRight) - 8;
      const lines = new Map<number, { left: number; right: number }>();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.nodeValue ?? '';
        for (let at = 0; at < text.length; at += 1) {
          if (/\s/u.test(text[at] ?? '')) continue;
          range.setStart(node, at);
          range.setEnd(node, at + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width === 0) continue;
          const top = Math.round(rect.top + rect.height / 2);
          const line = lines.get(top) ?? { left: Infinity, right: -Infinity };
          lines.set(top, {
            left: Math.min(line.left, rect.left),
            right: Math.max(line.right, rect.right),
          });
        }
      }
      return [...lines.entries()]
        .sort(([a], [b]) => a - b)
        .slice(0, keepLast ? undefined : -1)
        .map(([, line]) => ({ before: line.left - left, after: right - line.right }));
    }, last);

const settle = (page: Page) =>
  page.evaluate(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    return window.stressLab.whenSettled();
  });

// Editing on the engine's lines: what the forced-lines spike showed on its own lab (DOCE-LABS-6.1,
// withdrawn), shown on the editor's pages.
async function expectOnLines(page: Page) {
  await settle(page);
  const laid = await readLines(page);
  expect(laid.wrapped).toEqual([]);
  expect(laid.mismatched).toEqual([]);
}

test.describe('editing on the engine lines', () => {
  test('DOCE-PAGINATION-11.2 draws the caret of an empty centred block and line where their text will start', async ({
    page,
  }) => {
    await open(page, 'inline-geometry', true);
    await page.evaluate(() => {
      const file = window.regressionLab.stored();
      const section = file?.sections[0];
      if (!file || !section) throw new Error('The regression lab holds no document');
      const empty = { type: 'heading', attrs: { title: true } };
      const broken = {
        type: 'heading',
        attrs: { title: true },
        content: [{ type: 'text', text: 'Centred' }, { type: 'hard_break' }],
      };
      window.regressionLab.load({ ...file, sections: [{ ...section, content: [empty, broken] }] });
    });
    await waitForLab(page);
    await settle(page);
    // Where each title's trailing break, at which the caret of its empty line is drawn, stands
    // from the middle of its column.
    const offsets = await page
      .locator('.de-document-editor__content .pm-page-content > h1.de-forced-lines')
      .evaluateAll((titles) =>
        titles.map((title) => {
          const box = title.getBoundingClientRect();
          const style = getComputedStyle(title);
          const left = box.left + Number.parseFloat(style.paddingLeft);
          const right = box.right - Number.parseFloat(style.paddingRight) - 8;
          const br = [...title.querySelectorAll('br')].at(-1);
          const at = br?.getBoundingClientRect().left ?? left;
          return at - (left + right) / 2;
        }),
      );
    expect(offsets).toHaveLength(2);
    for (const offset of offsets)
      expect(Math.abs(offset), 'the caret sits mid column').toBeLessThan(2);
  });

  test('DOCE-PAGINATION-11.2 stretches only the text spaces of a justified line, not those inside an atom', async ({
    page,
  }) => {
    await open(page, 'inline-geometry', true);
    await page.evaluate(() => {
      const file = window.regressionLab.stored();
      const section = file?.sections[0];
      if (!file || !section) throw new Error('The regression lab holds no document');
      const mention = { type: 'mention', attrs: { person: 'person-01', label: 'Alex Van Doe' } };
      const words = {
        type: 'text',
        text: ' wrote the notes on the rows of beans by the wall, then ',
      };
      const content = Array.from({ length: 12 }, () => [mention, words]).flat();
      const justified = { type: 'paragraph', attrs: { style: 'justified' }, content };
      window.regressionLab.load({ ...file, sections: [{ ...section, content: [justified] }] });
    });
    await waitForLab(page);
    await settle(page);
    const lines = await lineInsets(
      page,
      '.de-document-editor__content .pm-page-content > p.justified.de-forced-lines',
    );
    expect(lines.length, 'wrapped justified lines').toBeGreaterThan(2);
    for (const line of lines) {
      expect(Math.abs(line.before), 'a justified line starts at the edge').toBeLessThan(1);
      expect(Math.abs(line.after), 'a justified line ends at the edge').toBeLessThan(1);
    }
  });

  test('DOCE-PAGINATION-11.2 fills the column with the last line of a justified part another part continues', async ({
    page,
  }) => {
    await open(page, 'inline-geometry', true);
    await page.evaluate(() => {
      const file = window.regressionLab.stored();
      const section = file?.sections[0];
      if (!file || !section) throw new Error('The regression lab holds no document');
      const text = 'Rows of beans, paths and benches by the north wall of the garden. '.repeat(120);
      const long = {
        type: 'paragraph',
        attrs: { style: 'justified' },
        content: [{ type: 'text', text }],
      };
      window.regressionLab.load({ ...file, sections: [{ ...section, content: [long] }] });
    });
    await waitForLab(page);
    await settle(page);
    // Its parts; a page far from the screen is not drawn on forced lines (DOCE-PAGINATION-11.6).
    const ids = await page
      .locator('.de-document-editor__content .pm-page-content > p.justified')
      .evaluateAll((parts) => parts.map((part) => part.getAttribute('data-id') ?? undefined));
    expect(ids.length, 'the paragraph runs over two pages or more').toBeGreaterThan(1);
    expect(new Set(ids).size, 'as parts of one paragraph').toBe(1);
    const head = await lineInsets(
      page,
      '.de-document-editor__content .pm-page-content > p.justified.de-forced-lines',
      true,
    );
    const bottom = head.at(-1);
    expect(bottom, 'the line at the page break').toBeDefined();
    expect(Math.abs(bottom?.before ?? 1), 'it starts at the edge').toBeLessThan(1);
    expect(Math.abs(bottom?.after ?? 1), 'it ends at the edge').toBeLessThan(1);
  });

  test('DOCE-PAGINATION-11.2 fills the column with each wrapped justified line and centres each centred one', async ({
    page,
  }) => {
    await open(page, 'inline-geometry', true);
    const justified = await lineInsets(page, '.pm-page-content > p.justified.de-forced-lines');
    expect(justified.length, 'wrapped justified lines').toBeGreaterThan(2);
    for (const line of justified) {
      expect(Math.abs(line.before), 'a justified line starts at the edge').toBeLessThan(1);
      expect(Math.abs(line.after), 'a justified line ends at the edge').toBeLessThan(1);
    }
    // A centred title long enough to wrap: it draws no number before its first line.
    await page.evaluate(() => {
      const file = window.regressionLab.stored();
      const section = file?.sections[0];
      if (!file || !section) throw new Error('The regression lab holds no document');
      const text = 'A centred title on the lines the engine laid it out on, '.repeat(4);
      const title = {
        type: 'heading',
        attrs: { title: true, id: 'title' },
        content: [{ type: 'text', text }],
      };
      window.regressionLab.load({ ...file, sections: [{ ...section, content: [title] }] });
    });
    await waitForLab(page);
    await settle(page);
    const centred = await lineInsets(page, '.pm-page-content > h1.de-forced-lines');
    expect(centred.length, 'wrapped centred lines').toBeGreaterThan(1);
    for (const line of centred)
      expect(Math.abs(line.before - line.after), 'a centred line sits mid column').toBeLessThan(1);
  });

  test('DOCE-PAGINATION-7.11 copies text across a forced line break without a line break', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, 'long-mixed', true);
    const id = await page.evaluate(
      () =>
        window.regressionLab
          .textLines()[0]
          ?.blocks.find((each) => (each.lines?.length ?? 0) > 2 && each.part === 0)?.elementId,
    );
    if (!id) throw new Error('no paragraph of three lines on the first page');
    const paragraph = page.locator(`.de-forced-lines[data-id="${id}"]`).first();
    await paragraph.scrollIntoViewIfNeeded();
    const box = await paragraph.boundingBox();
    if (!box) throw new Error('the paragraph is not drawn');
    // Mid first line, then one line down: the selection runs across the forced break.
    await paragraph.click({ position: { x: box.width / 2, y: 6 } });
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('ControlOrMeta+c');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.length).toBeGreaterThan(10);
    expect(copied).not.toContain('\n');
    // Pasted at the start of the paragraph, the text is laid out on its lines again.
    await paragraph.click({ position: { x: 1, y: 6 } });
    await page.keyboard.press('Home');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(paragraph).toContainText(copied.trim());
    await expectOnLines(page);
  });

  test('DOCE-PAGINATION-9.12 edits text in both directions on its forced lines, in the document direction', async ({
    page,
  }) => {
    await open(page, 'line-breaks-and-writing-systems', true);
    const mixed = page.locator('.de-forced-lines[data-id="c0474524"]').first();
    await mixed.getByText(/שלום/u).first().click();
    await page.keyboard.type('א');
    await page.keyboard.press('End');
    // Words in both directions, until the paragraph wraps.
    for (let at = 0; at < 6; at += 1) await page.keyboard.type(' more words שלום עולם and then');
    await expectOnLines(page);
    expect(Number(await mixed.getAttribute('data-lines'))).toBeGreaterThan(1);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('End');
    await page.keyboard.type(' עוד');
    await expect(mixed).toContainText('א');
    await expect(mixed).toContainText('עוד');
    await expect(mixed).toHaveAttribute('dir', 'ltr');
    await expectOnLines(page);
  });
});
