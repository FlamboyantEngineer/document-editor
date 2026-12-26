import type { Page } from '@playwright/test';
import type { DocumentFile, StoredNode, TemplateFile } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';

// Inline geometry on the engine's lines (specs/PAGINATION.md DOCE-PAGINATION-9.3, 9.6, 11.2,
// 13.1): the regression lab's `inline-geometry` document, whose superscripts, subscripts,
// no-break spaces in justified text, soft hyphens, aligned numbered headings, citation identifiers
// and code beside line numbers the pages must draw exactly as the layout engine laid them out.

// Waits for a document loaded into the lab to be shown, with `selector` in it, and laid out with
// its fonts, then draws all its lines.
async function drawLoaded(page: Page, selector: string) {
  await waitForLab(page);
  await expect(page.locator(selector).first()).toBeAttached();
  await page.waitForFunction(() => window.regressionLab.layout()?.provisional === false);
  await page.evaluate(() => window.regressionLab.drawAllLines(true));
}

async function open(page: Page) {
  await page.goto('regression.html?document=inline-geometry&debug');
  await waitForLab(page);
  await page.evaluate(() => window.regressionLab.drawAllLines(true));
}

// Each block of the pages whose drawn height is not the one the layout gave it. Code figures are
// left out: their caption line is drawn below the height packed in both modes (Q4, finding V2).
const offPlan = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.pm-page-content > [data-debug-height]')].flatMap(
      (block) => {
        if (block.dataset.debugType === 'code_figure') return [];
        const read = {
          type: block.dataset.debugType,
          id: block.dataset.id,
          planned: Number(block.dataset.debugHeight),
          drawn: Math.round(block.getBoundingClientRect().height * 1000) / 1000,
        };
        return Math.abs(read.drawn - read.planned) > 0.5 ? [read] : [];
      },
    ),
  );

// Each heading on one line: where its number starts (its first-line indent), and the room left
// after its text, from its page's content edges. Both sides are equal when it is centred, and the
// second is nothing when it is right-aligned.
const headingGaps = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.de-document-editor__content .pm-page-content > :is(h1, h2)',
      ),
    ].flatMap((heading) => {
      const whole = document.createRange();
      whole.selectNodeContents(heading);
      const rects = [...whole.getClientRects()];
      if (new Set(rects.map((rect) => Math.round(rect.top))).size !== 1) return [];
      const content = heading.closest('.pm-page-content')?.getBoundingClientRect();
      const indent = Number.parseFloat(
        getComputedStyle(heading).getPropertyValue('--de-first-indent'),
      );
      return [
        {
          id: heading.dataset.id,
          tag: heading.tagName,
          before: Number.isNaN(indent) ? 0 : indent,
          after: (content?.right ?? 0) - Math.max(...rects.map((rect) => rect.right)),
        },
      ];
    }),
  );

// Devanagari, which no lab font serves, in a heading's number and a table's caption label:
// the browser's fallback draws it at a width nothing predicts, the engine gives it 1 em.
const cell = (text: string) => ({
  type: 'tableCell',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const fonts = (lineHeight: number): TemplateFile => ({
  formatVersion: 1,
  id: 'mixed-fonts',
  page: { size: 'A5', orientation: 'portrait' },
  styles: {
    paragraph: { font: 'Lab Geist', size: '11pt', lineHeight },
    heading1: { font: 'Times New Roman', size: '17pt' },
    codeBlock: { font: 'Courier New', size: '14pt' },
  },
  sections: [{ name: 'body', label: 'Body', required: true }],
});

// Draws the pages again on forced lines, and reads which blocks the browser drew otherwise.
async function drawnAsPlanned(page: Page) {
  await page.evaluate(() => window.regressionLab.drawAllLines(true));
  await expect.poll(() => page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
  expect(await offPlan(page)).toEqual([]);
}

// The pages' paragraph with that id, as the editor draws it.
const paragraph = (page: Page, id: string | null) =>
  page.locator(`.de-document-editor__content .pm-page-content > p[data-id="${String(id)}"]`);

async function compare(page: Page) {
  await page.goto('regression.html?document=inline-geometry&debug&compare=markup');
  await waitForLab(page);
  await page.evaluate(() => window.regressionLab.drawAllLines(true));
}

const variable = (key: string) => ({ type: 'variable', attrs: { key } });

const line = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });

const words = (value: string): StoredNode => ({ type: 'text', text: value });

// An inline embed of a cell, showing its text.
const embed = (text: string): StoredNode => ({
  type: 'embed_inline',
  attrs: { kind: 'cell', source: 'book!B2', text },
});

const code = (text: string): StoredNode => ({
  type: 'text',
  text,
  marks: [{ type: 'code' }],
});

test.describe('inline geometry on the engine’s lines', () => {
  test('DOCE-PAGINATION-9.3 DOCE-PAGINATION-9.6 DOCE-PAGINATION-13.1 draws each block at the height the engine gave it', async ({
    page,
  }) => {
    await open(page);
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
  });

  test('DOCE-PAGINATION-11.2 pads inline code on each of its lines, directly in a block or in a mark', async ({
    page,
  }) => {
    await page.goto('regression.html?document=split-code-ends');
    await waitForLab(page);
    await page.evaluate(() => window.regressionLab.drawAllLines(true));
    // Each piece of inline code wrapped over lines starts after its padding, as the engine lays it
    // out: the code alone in the paragraph and the bold code alike.
    const starts = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.de-forced-lines code')].flatMap((code) => {
        if (code.getClientRects().length <= 1) return [];
        const block = code.closest<HTMLElement>('.de-forced-lines');
        const padding = Number.parseFloat(getComputedStyle(code).paddingInlineStart);
        const left = block?.getBoundingClientRect().left ?? 0;
        const range = document.createRange();
        range.selectNodeContents(code);
        // Where each line's text of the code starts, its first line left out.
        const starts = new Map<number, number>();
        for (const rect of range.getClientRects()) {
          if (rect.width === 0) continue;
          const top = Math.round(rect.top);
          starts.set(top, Math.min(starts.get(top) ?? Infinity, rect.left));
        }
        const later = [...starts.values()].slice(1);
        return [
          {
            inBlock: code.parentElement === block,
            clone: getComputedStyle(code).boxDecorationBreak,
            padded: later.length > 0 && later.every((at) => Math.abs(at - left - padding) < 0.5),
          },
        ];
      }),
    );
    expect(starts.filter(({ inBlock }) => inBlock).length).toBeGreaterThan(0);
    expect(starts.filter(({ inBlock }) => !inBlock).length).toBeGreaterThan(0);
    for (const start of starts) expect(start).toEqual({ ...start, clone: 'clone', padded: true });
  });

  test('DOCE-PAGINATION-9.3 draws subscripts and superscripts without growing a line', async ({
    page,
  }) => {
    await open(page);
    const heights = await page.evaluate(() =>
      [...document.querySelectorAll('.de-document-editor__content .pm-page-content sup')]
        .slice(0, 3)
        .map((sup) => getComputedStyle(sup).lineHeight),
    );
    expect(heights).toEqual(['0px', '0px', '0px']);
  });

  for (const { mark, tag, font, size, zoom } of [
    { mark: 'superscript', tag: 'sup', font: 'Georgia', size: '8pt', zoom: 100 },
    { mark: 'subscript', tag: 'sub', font: 'Arial', size: '11pt', zoom: 50 },
  ]) {
    test(`DOCE-PAGINATION-9.3 draws a ${mark} without growing a tight line`, async ({ page }) => {
      await page.goto(`regression.html?document=minimal-paragraph&debug&zoom=${String(zoom)}`);
      await waitForLab(page);
      const template: TemplateFile = {
        formatVersion: 1,
        id: 'script-geometry',
        styles: { paragraph: { font, size, lineHeight: 1 } },
      };
      const file: DocumentFile = {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              {
                ...line(words('Body '), { ...words('xx'), marks: [{ type: mark }] }),
                attrs: { id: '1aded001' },
              },
            ],
          },
        ],
      };
      await page.evaluate(([stored, own]) => window.regressionLab.load(stored, own), [
        file,
        template,
      ] as const);
      await drawLoaded(page, `p[data-id="1aded001"] ${tag}`);
      const block = paragraph(page, '1aded001');
      await expect(block).toHaveAttribute('data-lines', '1');
      await expect(async () => {
        const { height, planned, offset } = await block.evaluate((element, tag) => {
          const regular = element.firstChild;
          const script = element.querySelector(tag);
          if (!regular || !script) throw new Error('A regular and a marked text run are required.');
          const range = document.createRange();
          range.selectNodeContents(regular);
          const baseline = range.getBoundingClientRect().bottom;
          range.selectNodeContents(script);
          return {
            height: element.getBoundingClientRect().height,
            planned: Number(element.getAttribute('data-debug-height')),
            offset: range.getBoundingClientRect().bottom - baseline,
          };
        }, tag);
        expect(Math.abs(height / (zoom / 100) - planned)).toBeLessThan(0.1);
        expect(offset * (tag === 'sup' ? -1 : 1)).toBeGreaterThan(0.5);
      }).toPass({ timeout: 3000 });
    });
  }

  test('DOCE-PAGINATION-13.1 starts an aligned numbered heading’s first line before its number', async ({
    page,
  }) => {
    await open(page);
    const headings = await headingGaps(page);
    // A centred first level and a right-aligned second level.
    expect(new Set(headings.map((heading) => heading.tag))).toEqual(new Set(['H1', 'H2']));
    for (const heading of headings) {
      const { id, before, after } = heading;
      if (heading.tag === 'H1') expect(Math.abs(before - after), id).toBeLessThanOrEqual(1);
      else expect(Math.abs(after), id).toBeLessThanOrEqual(1);
      expect(before, id).toBeGreaterThan(0);
    }
  });

  test('DOCE-PAGINATION-13.1 shows the hyphen at a line that ends at a soft hyphen', async ({
    page,
  }) => {
    await open(page);
    const ends = await page.evaluate(() =>
      [...document.querySelectorAll('.de-forced-lines__hyphen')].map(
        (end) => getComputedStyle(end, '::after').content,
      ),
    );
    expect(ends.length).toBeGreaterThan(3);
    expect(new Set(ends)).toEqual(new Set([String.raw`"‐\a "`]));
  });

  test('DOCE-REFERENCES-1.13 DOCE-PAGINATION-9.4 keeps each citation identifier on one line', async ({
    page,
  }) => {
    await open(page);
    // The document cites `GRD-PLAN` at `Rev B` at sixteen places along a line; no computed line
    // may end inside either identifier.
    const lines = await page.evaluate(() =>
      window.regressionLab
        .textLines()
        .flatMap((each) => each.blocks)
        .flatMap((block) => block.lines ?? [])
        .map((line) => line.text),
    );
    expect(lines.filter((text) => text.includes('GRD-PLAN')).length).toBeGreaterThan(15);
    expect(lines.filter((text) => /(GRD-|Rev )$/.test(text))).toEqual([]);
  });

  test.describe('a comparison’s deleted words', () => {
    test('DOCE-PAGINATION-11.11 lays deleted words out on the engine’s lines, word by word', async ({
      page,
    }) => {
      await compare(page);
      // The first paragraph over several lines loses forty words from its middle, which the
      // comparison shows in place, over more than one line.
      const id = await page.evaluate(
        () =>
          [...document.querySelectorAll<HTMLElement>('.pm-page-content > p[data-lines]')].find(
            (block) => block.getBoundingClientRect().height > 60,
          )?.dataset.id ?? null,
      );
      expect(id).not.toBeNull();
      const block = paragraph(page, id);
      const box = await block.boundingBox();
      await block.click({ position: { x: (box?.width ?? 200) / 2, y: 8 } });
      for (let word = 0; word < 40; word += 1)
        await page.keyboard.press('Control+Shift+ArrowRight');
      await page.keyboard.press('Delete');
      const words = block.locator('del[data-diff-change="deletion"]');
      await expect.poll(() => words.count()).toBeGreaterThan(30);
      // The block keeps the engine's lines, one of which breaks between two deleted words.
      await expect(block).toHaveClass(/de-forced-lines/);
      await expect(block.locator('.de-forced-lines__break')).not.toHaveCount(0);
      await drawnAsPlanned(page);
    });

    test('DOCE-PAGINATION-12.4 draws a deleted word no served font draws in its reserved boxes', async ({
      page,
    }) => {
      await page.goto(
        'regression.html?document=line-breaks-and-writing-systems&debug&compare=markup',
      );
      await waitForLab(page);
      await page.evaluate(() => window.regressionLab.drawAllLines(true));
      const block = page
        .locator('.de-document-editor__content .pm-page-content > p[data-lines]')
        .filter({ hasText: 'East Asian' });
      // The content's own ideographs are drawn in reserved boxes, as no served face has them.
      await expect(block.locator('.de-forced-lines__reserved').first()).toBeAttached();
      // Deletes the first two ideographs, which the comparison then shows deleted in place.
      await block.evaluate((element) => {
        // Each ideograph is a text node of its own, in its box.
        const texts: Text[] = [];
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let text = walker.nextNode(); text; text = walker.nextNode())
          if (text instanceof Text) texts.push(text);
        const first = texts.find((text) => text.data.startsWith('雨'));
        const second = texts.find((text) => text.data.startsWith('量'));
        if (!first || !second) throw new Error('no ideographs to delete');
        const range = document.createRange();
        range.setStart(first, 0);
        range.setEnd(second, 1);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      });
      await page.keyboard.press('Delete');
      const deleted = block.locator('del[data-diff-change="deletion"]');
      await expect(deleted.first()).toBeAttached();
      await expect(deleted.locator('.de-forced-lines__reserved')).not.toHaveCount(0);
      await drawnAsPlanned(page);
    });

    test('DOCE-VERSIONS-2.7 lays a deleted block out on the pages as a block of its own', async ({
      page,
    }) => {
      await compare(page);
      // A paragraph after another is deleted with the end of the one before: it shows as a
      // paragraph of its own, on the lines the engine lays it out on.
      const id = await page.evaluate(
        () =>
          [...document.querySelectorAll<HTMLElement>('.pm-page-content > p[data-lines]')].find(
            (block) => block.previousElementSibling?.matches('p[data-lines]'),
          )?.dataset.id ?? null,
      );
      const block = paragraph(page, id);
      const text = (await block.textContent()) ?? '';
      await block.click();
      await page.keyboard.press('End');
      for (let line = 0; line < 12; line += 1) await page.keyboard.press('Shift+ArrowUp');
      await page.keyboard.press('Shift+Home');
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Delete');
      const deleted = page.locator('.de-document-editor__content p[data-diff-deleted-block]');
      await expect
        .poll(async () => (await deleted.allTextContents()).join(''))
        .toContain(text.trim());
      await expect(deleted.first()).toHaveAttribute('data-lines', /^[1-9]/);
      await drawnAsPlanned(page);
    });

    test('DOCE-VERSIONS-2.7 DOCE-PAGINATION-3.3 draws a deleted block after code that ends with a line feed as a block of its own', async ({
      page,
    }) => {
      await page.goto('regression.html?document=minimal-paragraph&layout=page&compare=markup');
      await waitForLab(page);
      const file: DocumentFile = {
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'Before.' }] },
              {
                type: 'codeBlock',
                attrs: { language: 'plaintext', id: 'c0de1001' },
                content: [{ type: 'text', text: 'a\n' }],
              },
              { type: 'paragraph', content: [{ type: 'text', text: 'Gone' }] },
            ],
          },
        ],
      };
      await page.evaluate((stored) => {
        window.regressionLab.load(stored);
      }, file);
      const code = page.locator('.pm-page-content pre[data-id="c0de1001"]');
      await drawLoaded(page, '.pm-page-content pre[data-id="c0de1001"]');
      // The code's own two rows: its line and the caret row after its line feed.
      await expect(code).toHaveAttribute('data-lines', '2');
      const row = ((await code.locator('code').boundingBox())?.height ?? 0) / 2;
      expect(row).toBeGreaterThan(0);
      // The last paragraph, deleted whole, shows after the code as a paragraph of its own: the
      // code keeps its two rows.
      await page.locator('.pm-page-content p', { hasText: 'Gone' }).click();
      await page.keyboard.press('End');
      await page.keyboard.press('Shift+Home');
      await page.keyboard.press('Shift+ArrowLeft');
      await page.keyboard.press('Delete');
      const deleted = page.locator('.pm-page-content p[data-diff-deleted-block]');
      await expect(deleted).toHaveText('Gone');
      await expect(code).not.toHaveAttribute('data-diff-deletion');
      await page.evaluate(() => window.regressionLab.drawAllLines(true));
      await expect(code).toHaveAttribute('data-lines', '2');
      const height = (await code.locator('code').boundingBox())?.height ?? 0;
      expect(Math.abs(height - 2 * row)).toBeLessThan(0.5);
      const codeBox = await code.boundingBox();
      const goneBox = await deleted.boundingBox();
      expect(goneBox?.y ?? 0).toBeGreaterThanOrEqual(
        (codeBox?.y ?? 0) + (codeBox?.height ?? 0) - 0.5,
      );
    });
  });
  test.describe('inline embeds', () => {
    type Stored = DocumentFile['sections'][number]['content'][number];
    // A paragraph with an embed mid-line, and a long one with an embed after every few words, so
    // some end a wrapped line and the next words start the line after.
    const content: Stored[] = [
      {
        type: 'paragraph',
        content: [words('Units sold '), embed('1,204 units'), words(' so far.')],
      },
      {
        type: 'paragraph',
        content: Array.from({ length: 24 }, (_, at) => [
          words(at % 2 ? ' and then a few more words ' : ' with words around the value '),
          embed(`Q${String((at % 4) + 1)} total`),
        ]).flat(),
      },
    ];

    test('DOCE-PAGINATION-9.5 draws an inline embed’s stored text on the engine’s lines, whole, mid-line and at a line’s end', async ({
      page,
    }) => {
      await page.goto('regression.html?document=minimal-paragraph&debug');
      await waitForLab(page);
      const file: DocumentFile = { formatVersion: 1, sections: [{ name: null, content }] };
      await page.evaluate((stored) => window.regressionLab.load(stored), file);
      await page.waitForFunction(() => window.regressionLab.layout() !== null);
      await page.evaluate(() => window.regressionLab.drawAllLines(true));
      await expect.poll(() => page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
      expect(await offPlan(page)).toEqual([]);
      // Each embed sits on one line; at least one ends its line, the text after it on the next.
      const placed = await page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            '.de-document-editor__content .pm-page-content .de-embed-inline',
          ),
        ].map((element) => {
          const rects = [...element.getClientRects()].filter((rect) => rect.width > 0);
          // The first letter after it, in the next text the page draws, past any spaces.
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          walker.currentNode = element.lastChild ?? element;
          let nextRect: DOMRect | undefined;
          for (let text = walker.nextNode(); text && !nextRect; text = walker.nextNode()) {
            const at = (text.textContent ?? '').search(/\S/u);
            if (at < 0) continue;
            const letter = document.createRange();
            letter.setStart(text, at);
            letter.setEnd(text, at + 1);
            nextRect = letter.getBoundingClientRect();
          }
          const top = rects[0]?.top ?? 0;
          return {
            lines: new Set(rects.map((rect) => Math.round(rect.top))).size,
            endsLine: nextRect ? nextRect.top > top + 4 : false,
          };
        }),
      );
      expect(placed.length).toBe(25);
      expect(placed.filter((each) => each.lines !== 1)).toEqual([]);
      expect(placed.some((each) => each.endsLine)).toBe(true);
    });
  });
  test('DOCE-PAGINATION-14.2 DOCE-PAGINATION-14.3 draws a signature in the box its rule gave it, on the engine’s lines', async ({
    page,
  }) => {
    type Stored = DocumentFile['sections'][number]['content'][number];
    const vector = {
      viewBox: { width: 200, height: 80 },
      paths: [{ d: 'M 10 10 L 190 70', fill: false, strokeWidth: 2 }],
    };
    const signature = (label: string, signed: boolean): Stored => ({
      type: 'signature',
      attrs: signed ? { person: 'u1', label, vector } : { person: 'u1', label },
    });
    const content = [
      {
        type: 'paragraph',
        content: [words('Signed by '), signature('Ann Lee', true), words(' on the day.')],
      },
      {
        type: 'paragraph',
        content: [words('To sign: '), signature('A reviewer with a long name to sign', false)],
      },
    ];
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const file: DocumentFile = { formatVersion: 1, sections: [{ name: null, content }] };
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await page.waitForFunction(() => window.regressionLab.layout() !== null);
    await page.evaluate(() => window.regressionLab.drawAllLines(true));
    await expect.poll(() => page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
    const boxes = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '.de-document-editor__content .pm-page-content .de-signature',
        ),
      ].map((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const length = (name: string) => Number.parseFloat(style.getPropertyValue(name));
        return {
          box: element.dataset.objectBox,
          width: Math.abs(rect.width - length('--de-object-width')) < 0.5,
          height: Math.abs(rect.height - length('--de-object-height')) < 0.5,
        };
      }),
    );
    expect(boxes).toEqual([
      { box: 'inline', width: true, height: true },
      { box: 'inline', width: true, height: true },
    ]);
  });

  // Lines that mix fonts of other metrics, at a tight line height: the struts the engine builds them
  // from round as the browser's do on every system it runs on (the weekly macOS and Windows run,
  // `.github/workflows/systems.yml`), and inline code, larger than its text, grows none of them.
  test('DOCE-PAGINATION-9.3 DOCE-PAGINATION-9.5 lays lines that mix fonts out as the browser does, inline code growing none', async ({
    page,
  }) => {
    await open(page);
    const words = 'The keepers note each reading with its units and the counts of the beds';
    const mixed = (id: string, extra: StoredNode[]): StoredNode => ({
      type: 'paragraph',
      attrs: { id },
      content: [
        { type: 'text', text: `${words} ` },
        code('gauge_17'),
        { type: 'text', text: ` and ${words}, ` },
        { type: 'text', text: 'bold', marks: [{ type: 'strong' }] },
        { type: 'text', text: ' or ' },
        { type: 'text', text: 'slanted', marks: [{ type: 'em' }] },
        ...extra,
        { type: 'text', text: ` ${words}.` },
      ],
    });
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'mixed-fonts' },
      sections: [
        {
          name: 'body',
          content: [
            {
              type: 'heading',
              attrs: { id: 'h1' },
              content: [{ type: 'text', text: 'Readings beside ' }, code('north_gate')],
            },
            mixed('p1', []),
            mixed('p2', [{ type: 'text', text: ' ' }, code('rain_mm')]),
          ],
        },
      ],
    };
    for (const lineHeight of [1, 1.15, 1.5]) {
      await page.evaluate(
        ([stored, template]) => {
          window.regressionLab.load(stored, template);
        },
        [file, fonts(lineHeight)] as const,
      );
      await waitForLab(page);
      await page.evaluate(() => window.regressionLab.drawAllLines(true));
      await expect(page.locator('.pm-page-content > p[data-lines]')).toHaveCount(2);
      expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
      expect([lineHeight, await offPlan(page)]).toEqual([lineHeight, []]);
      // The code takes no line height of its own, so no line rises above the paragraph's.
      const grown = await page.evaluate(
        (leading) =>
          [...document.querySelectorAll<HTMLElement>('.pm-page-content > p[data-lines]')].map(
            (block) =>
              Number(block.dataset.debugHeight) > Number(block.dataset.lines) * leading + 0.5,
          ),
        (11 * 4 * lineHeight) / 3,
      );
      expect(grown).toEqual([false, false]);
    }
  });

  test('DOCE-PAGINATION-12.4 draws a heading number and a caption label in the boxes the engine reserved for their unserved clusters', async ({
    page,
  }) => {
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'unserved-numbers' },
      sections: [
        {
          name: 'body',
          content: [
            { type: 'heading', attrs: { id: 'h1' }, content: [{ type: 'text', text: 'Scope' }] },
            {
              type: 'table',
              attrs: { id: 't1' },
              content: [
                { type: 'caption', content: [{ type: 'text', text: 'Readings' }] },
                { type: 'tableRow', content: [cell('a'), cell('b')] },
              ],
            },
          ],
        },
      ],
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'unserved-numbers',
      page: { size: 'A5', orientation: 'portrait' },
      styles: {
        heading1: { numbering: { format: '1', prefix: 'कक ', suffix: ' ' } },
        table: { numbering: { format: '1', prefix: 'कक ', suffix: ' - ' } },
      },
      sections: [{ name: 'body', label: 'Body', required: true }],
    };
    await page.evaluate(
      ([stored, own]) => {
        window.regressionLab.load(stored, own);
      },
      [file, template] as const,
    );
    await drawLoaded(page, '.pm-page-content > h1');
    const heading = page.locator('.de-document-editor__content .pm-page-content > h1');
    await expect(heading).toHaveClass(/de-forced-lines/);
    // Where the content's first character starts after the number, from the block's own left
    // edge, against the number's width with each unserved cluster at 1 em of the block's font.
    const starts = await page.evaluate(() =>
      ['.pm-page-content > h1', '.pm-page-content .doc-caption-text'].map((selector) => {
        const block = document.querySelector<HTMLElement>(
          `.de-document-editor__content ${selector}`,
        );
        const label = block?.querySelector<HTMLElement>('.de-forced-lines__label');
        if (!block || !label) return null;
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        let first: Text | null = null;
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          if (!label.contains(node) && node.textContent) {
            if (node instanceof Text) first = node;
            break;
          }
        if (!first) return null;
        const range = document.createRange();
        range.setStart(first, 0);
        range.setEnd(first, 1);
        const em = Number.parseFloat(getComputedStyle(label).fontSize);
        const boxes = [...label.querySelectorAll<HTMLElement>('.de-forced-lines__reserved')];
        return {
          // Each unserved cluster's box is 1em of the label's font, as the engine reserved it.
          boxes: boxes.map((box) => Math.abs(box.getBoundingClientRect().width - em)),
          // The content starts right after the label, as the engine laid it out.
          gap: range.getBoundingClientRect().left - label.getBoundingClientRect().right,
        };
      }),
    );
    for (const start of starts) {
      expect(start?.boxes).toHaveLength(2);
      for (const off of start?.boxes ?? []) expect(off).toBeLessThan(0.05);
      expect(Math.abs(start?.gap ?? 1)).toBeLessThan(0.1);
    }
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
  });

  test('DOCE-PAGINATION-9.5 DOCE-PAGINATION-11.13 wraps a long variable value in a header and in the text on the engine’s lines', async ({
    page,
  }) => {
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const title =
      'A very long document title that a writer gave the report, with  two spaces, to see where it wraps';
    const variable: StoredNode = { type: 'variable', attrs: { key: 'document.title' } };
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'long-values' },
      values: { 'document.title': title, 'document.owner': 'Line one\nLine two' },
      sections: [
        {
          name: 'body',
          content: [
            line(words('Report: '), variable, words(' (draft)')),
            line(
              words('Owner: '),
              { type: 'variable', attrs: { key: 'document.owner' } },
              words('.'),
            ),
          ],
        },
      ],
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'long-values',
      page: { size: 'A6', orientation: 'portrait' },
      header: { content: [line(words('Report: '), variable, words(' (draft)'))] },
      sections: [{ name: 'body', label: 'Body', required: true }],
    };
    await page.evaluate(
      ([stored, own]) => {
        window.regressionLab.load(stored, own);
      },
      [file, template] as const,
    );
    await drawLoaded(page, '.pm-page-header [data-template-variable]');
    // Each block the value is in is drawn on as many lines as the engine laid it out on, its
    // value broken between two of its words where the engine broke it, once the loaded document
    // is laid out: the title takes more than one line in the header and in the text.
    const drawnBlocks = () =>
      page.evaluate(() =>
        [
          ...document.querySelectorAll<HTMLElement>(
            '.de-document-editor__content :is(.pm-page-header, .pm-page-content) p.de-forced-lines',
          ),
        ].map((block) => ({
          lines: Number(block.dataset.lines),
          breaks: block.querySelectorAll('[data-template-variable] .de-forced-lines__break').length,
        })),
      );
    await expect
      .poll(
        async () =>
          (await drawnBlocks()).filter((block) => block.lines > 2 && block.breaks > 0).length,
      )
      .toBe(2);
    expect((await drawnBlocks()).length).toBeGreaterThanOrEqual(3);
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
    // The header's drawn height is the room the layout gave it.
    const header = await page.evaluate(() => {
      const region = document.querySelector<HTMLElement>(
        '.de-document-editor__content .pm-page-header',
      );
      const block = region?.querySelector<HTMLElement>('p.de-forced-lines');
      return {
        lines: Number(block?.dataset.lines),
        height: block?.getBoundingClientRect().height ?? 0,
        line: Number.parseFloat(getComputedStyle(block ?? document.body).lineHeight),
      };
    });
    expect(header.lines).toBeGreaterThan(2);
    expect(Math.abs(header.height - header.lines * header.line)).toBeLessThan(0.5);
  });

  test('DOCE-PAGINATION-11.2 justifies a long value’s lines with the paragraph’s, inner lines too', async ({
    page,
  }) => {
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const title =
      'A very long document title that a writer gave the report so that it runs over several lines of the page';
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'justified-values' },
      values: { 'document.title': title },
      sections: [
        {
          name: 'body',
          content: [
            {
              type: 'paragraph',
              content: [
                words('Report: '),
                { type: 'variable', attrs: { key: 'document.title' } },
                words(' then a few more words of text that close the paragraph here.'),
              ],
            },
          ],
        },
      ],
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'justified-values',
      page: { size: 'A6', orientation: 'portrait' },
      styles: { paragraph: { alignment: 'justify' } },
      sections: [{ name: 'body', label: 'Body', required: true }],
    };
    await page.evaluate(
      ([stored, own]) => {
        window.regressionLab.load(stored, own);
      },
      [file, template] as const,
    );
    await drawLoaded(page, '.pm-page-content [data-template-variable]');
    // Every row but the last ends at the same edge, the content's end (the block overhangs it by
    // 8px): the value's words stretched by the gaps after them as the text's spaces are, on lines
    // inside the value too.
    const rows = () =>
      page.evaluate(() => {
        const block = document.querySelector<HTMLElement>(
          '.de-document-editor__content .pm-page-content > p.de-forced-lines',
        );
        if (!block) return null;
        const ends = new Map<number, number>();
        const range = document.createRange();
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode())
          for (let index = 0; index < (node.textContent ?? '').length; index++) {
            if (!/\S/u.test(node.textContent?.[index] ?? '')) continue;
            range.setStart(node, index);
            range.setEnd(node, index + 1);
            const box = [...range.getClientRects()].find((rect) => rect.height > 0);
            if (!box) continue;
            const top = Math.round(box.top);
            ends.set(top, Math.max(ends.get(top) ?? -Infinity, box.right));
          }
        const sorted = [...ends.entries()].sort((a, b) => a[0] - b[0]).map(([, right]) => right);
        return {
          lines: Number(block.dataset.lines),
          gaps: block.querySelectorAll('[data-template-variable] .de-forced-lines__gap').length,
          rows: sorted.length,
          spread: Math.max(...sorted.slice(0, -1)) - Math.min(...sorted.slice(0, -1)),
        };
      });
    await expect.poll(async () => (await rows())?.lines ?? 0).toBeGreaterThan(3);
    const drawn = await rows();
    expect(drawn?.gaps).toBeGreaterThan(0);
    expect(drawn?.rows).toBe(drawn?.lines);
    // Within the subpixel the browser's shaping of a line can differ from the engine's.
    expect(drawn?.spread).toBeLessThan(1);
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
  });

  test('DOCE-PAGINATION-9.5 DOCE-PAGINATION-13.3 DOCE-PAGINATION-11.13 keeps explicit reserved rows, widths and indents in the editor and print', async ({
    page,
    context,
  }) => {
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const title = variable('document.title');
    const owner = variable('document.owner');
    const file: DocumentFile = {
      formatVersion: 1,
      template: { id: 'reserved-values' },
      values: { 'document.title': 'alpha\nאב  ב\nomega', 'document.owner': 'abc  אב  def' },
      sections: [
        {
          name: 'body',
          content: [
            line(title),
            line(words('before'.repeat(3) + ' '), owner, words(' ' + 'after'.repeat(4))),
          ],
        },
      ],
    };
    const template: TemplateFile = {
      formatVersion: 1,
      id: 'reserved-values',
      page: { size: 'A6', orientation: 'portrait' },
      styles: { paragraph: { alignment: 'center', font: 'Courier New' } },
      header: { content: [line(title)] },
      sections: [{ name: 'body', label: 'Body', required: true }],
    };
    await page.evaluate(([stored, own]) => window.regressionLab.load(stored, own), [
      file,
      template,
    ] as const);
    await drawLoaded(page, '.pm-page-header [data-template-variable]');
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
    const computed = await page.evaluate(() =>
      window.regressionLab
        .textLines()
        .flatMap((sheet) =>
          sheet.blocks.map((block) => block.lines?.map((line) => line.text.trim())),
        ),
    );
    expect(computed).toContainEqual(['alpha', 'אב  ב', 'omega']);
    expect(computed).toContainEqual(['before'.repeat(3), 'abc  אב  def', 'after'.repeat(4)]);

    const selector =
      '.de-document-editor__content :is(.pm-page-content,.pm-page-header) p[data-lines]';
    const geometry = (surface: Page) =>
      surface.locator(selector).evaluateAll((blocks) =>
        blocks.map((block) => {
          const box = block.querySelector<HTMLElement>(
            '[data-template-variable] .de-forced-lines__reserved',
          );
          const start = block.querySelector('[data-template-variable]')?.previousElementSibling;
          return {
            rows: block.getAttribute('data-lines'),
            indent: start?.classList.contains('de-forced-lines__indent'),
            reserved: box?.textContent,
            drawn: box?.getBoundingClientRect().width ?? 0,
            measured: Number.parseFloat(box?.style.getPropertyValue('--de-reserved-width') ?? ''),
          };
        }),
      );
    const live = await geometry(page);
    expect(live.map(({ rows, reserved }) => [rows, reserved])).toEqual([
      ['3', 'אב  ב'],
      ['3', 'אב  ב'],
      ['3', 'abc  אב  def'],
    ]);
    expect(live[1]?.indent).toBe(true);
    for (const row of live) expect(row.drawn).toBeCloseTo(row.measured, 1);
    const print = await page.evaluate(
      (stylesheet) => window.regressionLab.layoutPrint({ stylesheets: [stylesheet] }) ?? '',
      new URL('build/reference.css', page.url()).href,
    );
    const printed = await context.newPage();
    await printed.setContent(print);
    expect(await geometry(printed)).toEqual(live);
    await printed.close();
  });

  test('DOCE-PAGINATION-9.5 draws a text atom’s white space collapsed, as the engine lays it out', async ({
    page,
  }) => {
    await page.goto('regression.html?document=minimal-paragraph&debug');
    await waitForLab(page);
    const values = ['ab', 'a b', 'a  b', 'a\tb', 'a\nb', 'a', ' a '];
    const content = values.map((value) => ({
      type: 'paragraph',
      content: [
        { type: 'text', text: 'Value ' },
        { type: 'embed_inline', attrs: { kind: 'cell', source: 'book!B2', text: value } },
        { type: 'text', text: ' here.' },
      ],
    }));
    const file: DocumentFile = { formatVersion: 1, sections: [{ name: null, content }] };
    await page.evaluate((stored) => window.regressionLab.load(stored), file);
    await drawLoaded(page, '.pm-page-content span[data-embed-kind]');
    const widths = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          '.de-document-editor__content .pm-page-content > p span[data-embed-kind]',
        ),
      ].map((embed) => embed.getBoundingClientRect().width),
    );
    const [ab = 0, spaced = 0, two, tab, feed, a = 0, ends = 0] = widths;
    const space = spaced - ab;
    expect(space).toBeGreaterThan(1);
    for (const width of [two, tab, feed])
      expect(Math.abs((width ?? 0) - spaced)).toBeLessThan(0.05);
    expect(Math.abs(ends - (a + 2 * space))).toBeLessThan(0.05);
    expect(await page.evaluate(() => window.regressionLab.wrappedLines())).toEqual([]);
    expect(await offPlan(page)).toEqual([]);
  });

  for (const direction of ['ltr', 'rtl'] as const) {
    test(`DOCE-PAGINATION-11.2 keeps a terminal inline atom and its caret on one continued list line in ${direction}`, async ({
      page,
    }) => {
      await page.goto('regression.html?document=minimal-paragraph&debug');
      await waitForLab(page);
      const file: DocumentFile = {
        formatVersion: 1,
        direction,
        sections: [
          {
            content: [
              {
                type: 'orderedList',
                content: [
                  {
                    type: 'listItem',
                    content: [
                      {
                        type: 'paragraph',
                        attrs: { id: '06b0c511' },
                        content: [
                          words('One two three four five '.repeat(36).trimEnd()),
                          { type: 'lineBreak' },
                          {
                            type: 'abbreviation',
                            attrs: {
                              entry: 'abbr-01',
                              abbreviation: 'AWS',
                              expansion: 'Automatic greenhouse weather station',
                              display: 'full',
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
      const template: TemplateFile = {
        formatVersion: 1,
        id: 'terminal-inline-atom',
        page: {
          size: 'A6',
          margins: { left: '65pt', right: '65pt', top: '55pt', bottom: '55pt' },
        },
      };
      const part = 'li > p[data-id="06b0c511"][data-split-part-index="1"].de-forced-lines';
      await page.evaluate(([stored, own]) => window.regressionLab.load(stored, own), [
        file,
        template,
      ] as const);
      await drawLoaded(page, part);

      const fragment = page.locator(part);
      await expect(fragment).toHaveAttribute('dir', direction);
      const atom = fragment.locator('[data-abbreviation-ref]');
      await atom.scrollIntoViewIfNeeded();
      const geometry = await fragment.evaluate((block) => {
        const width = block.getBoundingClientRect().width;
        const atomBox = block.querySelector('[data-abbreviation-ref]')?.getBoundingClientRect();
        const trailingBreak = block
          .querySelector('br.ProseMirror-trailingBreak')
          ?.getBoundingClientRect();
        if (!atomBox || !trailingBreak) return null;
        return {
          width,
          atomWidth: atomBox.width,
          trailing: block.getAttribute('dir') === 'rtl' ? atomBox.left : atomBox.right,
          atomTop: atomBox.top,
          atomBottom: atomBox.bottom,
          breakX: trailingBreak.x,
          breakY: trailingBreak.y,
        };
      });
      if (!geometry) throw new Error('The continued paragraph has no terminal atom or break.');
      expect(geometry.atomWidth).toBeGreaterThan(geometry.width);
      expect(geometry.breakX).toBeCloseTo(geometry.trailing, 1);
      expect(geometry.breakY).toBeCloseTo(geometry.atomTop, 1);

      const end = await page.evaluate(() => window.regressionLab.textRanges().at(-1)?.[1]);
      if (end === undefined) throw new Error('The paragraph has no joined range.');
      await page.mouse.click(
        geometry.trailing + (direction === 'rtl' ? -1 : 1),
        (geometry.atomTop + geometry.atomBottom) / 2,
      );
      await expect
        .poll(() => page.evaluate(() => window.regressionLab.selected()))
        .toEqual([end, end]);
      const isCaretAfter = () =>
        fragment.evaluate((block) => {
          const atom = block.querySelector('[data-abbreviation-ref]');
          const { focusNode, focusOffset, isCollapsed } = window.getSelection() ?? {};
          return (
            atom !== null &&
            focusNode === block &&
            isCollapsed &&
            Array.from(block.childNodes).indexOf(atom) < (focusOffset ?? 0)
          );
        });
      await expect.poll(isCaretAfter).toBe(true);
      await page.keyboard.press(direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft');
      await expect
        .poll(() => page.evaluate(() => window.regressionLab.selected()))
        .toEqual([end - 1, end]);
      await page.keyboard.press(direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight');
      await expect.poll(isCaretAfter).toBe(true);
      await page.keyboard.insertText(' checked');
      await expect
        .poll(() =>
          page.evaluate(() => {
            const list = window.regressionLab.stored()?.sections[0]?.content[0];
            return list?.content?.[0]?.content?.[0]?.content?.at(-1)?.text;
          }),
        )
        .toBe(' checked');
    });
  }
});
