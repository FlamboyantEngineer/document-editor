import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

const selected = (page: Page) => page.evaluate(() => window.regressionLab.selected());
const blocks = (page: Page) => page.evaluate(() => window.regressionLab.textBlocks());

async function pressAt(page: Page, at: number, key: string) {
  await page.evaluate((pos) => window.regressionLab.caretAtJoined(pos), at);
  await expect.poll(() => selected(page)).toEqual([at, at]);
  await page.keyboard.press(key);
}

for (const layout of ['page', 'web']) {
  test(`DOCE-PAGINATION-7.32 body arrows and replacement across notes in ${layout} layout`, async ({
    page,
  }) => {
    await page.goto(`regression.html?document=regions-and-footnotes&layout=${layout}`);
    await waitForLab(page);
    await page.evaluate(() => window.stressLab.whenSettled());
    const bodies = page.locator('.de-document-editor__content.ProseMirror .pm-page-content');
    const first = bodies.first();
    await expect(first.locator('..').locator('.pm-page-footnotes')).not.toBeEmpty();
    // This document has whole paragraphs and headings up to the first page or section break.
    const count = await first.locator('p, h1, h2, h3').count();
    const original = await blocks(page);
    const body = original.filter(({ kind }) => !kind.startsWith('page_'));
    const left = body[count - 1];
    const right = body[count];
    if (!left || !right) throw new Error('Expected body text on both sides of the notes.');

    await pressAt(page, left.to, 'ArrowRight');
    await expect.poll(() => selected(page)).toEqual([right.from, right.from]);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => selected(page)).toEqual([left.to, left.to]);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => selected(page).then((s) => s?.[0])).toBeGreaterThanOrEqual(right.from);
    await expect.poll(() => selected(page).then((s) => s?.[0])).toBeLessThanOrEqual(right.to);
    await pressAt(page, right.from, 'ArrowUp');
    await expect.poll(() => selected(page).then((s) => s?.[0])).toBeLessThanOrEqual(left.to);
    await expect.poll(() => selected(page).then((s) => s?.[0])).toBeGreaterThanOrEqual(left.from);

    await pressAt(page, right.from, 'Shift+ArrowLeft');
    await expect.poll(() => selected(page)).toEqual([left.to, right.from]);
    await pressAt(page, left.to, 'Shift+ArrowRight');
    await expect.poll(() => selected(page)).toEqual([left.to, right.from]);
    await page.keyboard.type('XYZ');
    const expected = body
      .map((block) => (block === left ? block.text + 'XYZ' : block.text))
      .join('');
    const notes = (all: typeof original) =>
      all.filter(({ kind }) => kind.includes('footnote_entry')).map(({ text }) => text);
    await expect
      .poll(async () =>
        (await blocks(page))
          .filter(({ kind }) => !kind.startsWith('page_'))
          .map(({ text }) => text)
          .join(''),
      )
      .toBe(expected);
    expect(notes(await blocks(page))).toEqual(notes(original));
    await page.keyboard.press('Control+z');
    await expect.poll(() => blocks(page)).toEqual(original);
  });
}
