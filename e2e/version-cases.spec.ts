import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');

async function openCase(page: Page, name: string, query = '') {
  await page.goto(`version-cases.html?case=${name}${query}`);
  await waitForLab(page);
}

// The left edge of a block's own bar, drawn by its `::after`, in the viewport.
const blockBarLeft = (page: Page, selector: string, text: string) =>
  content(page)
    .locator(selector, { hasText: text })
    .first()
    .evaluate(
      (element) =>
        element.getBoundingClientRect().left +
        Number.parseFloat(getComputedStyle(element, '::after').left),
    );

test.describe('version cases lab', () => {
  test('DOCE-VERSIONS-1.11 DOCE-VERSIONS-2.4 DOCE-VERSIONS-3.7 marks a footnote edit in the footnote area, with its bar in the column', async ({
    page,
  }) => {
    await openCase(page, 'footnote');
    await expect(page.getByLabel('Changes')).toHaveText(/^1 changes: .*modification 1/);
    const entry = content(page).locator('[data-footnote-entry]');
    await expect(entry).toHaveAttribute('data-diff-change', 'modification');
    await expect(entry.locator('[data-diff-change="insertion"]')).toHaveText(' and lemons');
    // The entry's line bar keeps the column of the bar beside the paragraph holding its marker.
    const line = entry.locator('.de-change-lines__line');
    await expect(line).toHaveAttribute('data-diff-line', 'insertion');
    const paragraph = await blockBarLeft(page, '.pm-page-content > p', 'A note follows');
    const box = await line.boundingBox();
    expect(Math.abs((box?.x ?? 0) - paragraph)).toBeLessThan(1);
  });

  test("DOCE-VERSIONS-1.11 names a deleted footnote's text on its struck marker", async ({
    page,
  }) => {
    await openCase(page, 'footnote-gone');
    await expect(page.getByLabel('Changes')).toHaveText(/^1 changes: .*modification 1/);
    const marker = content(page).locator('del[data-diff-footnote]');
    await expect(marker).toHaveCount(1);
    await expect(marker).toHaveAttribute('title', 'The note about apples.');
  });
});
