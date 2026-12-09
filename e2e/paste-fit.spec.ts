import type { Page } from '@playwright/test';
import { expect, type LabFixture, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');

// A blank document, the caret in its first paragraph, with the clipboard readable and writable.
async function openBlank(lab: LabFixture, page: Page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await lab.open('document-editor');
  await page.getByRole('button', { name: 'Blank document' }).click();
  await content(page).locator('p').first().click();
}

// Puts HTML and its plain text on the clipboard, as another editor copies.
const copyHtml = (page: Page, html: string, text: string) =>
  page.evaluate(
    ([markup, plain]) =>
      navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([markup], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ]),
    [html, text] as const,
  );

// The page errors the lab fixture collects fail each test (`labErrors`).
test.describe('pastes that fit', () => {
  test('DOCE-EDITING-5.7 pastes code lines copied across a line end into an empty paragraph as a code block', async ({
    lab,
    page,
  }) => {
    await openBlank(lab, page);
    await page.keyboard.type('intro');
    await page.keyboard.press('Enter');
    await page.keyboard.type('```');
    await page.keyboard.press('Enter');
    await page.keyboard.type('line one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('line two');
    for (let step = 0; step < 12; step += 1) await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('ControlOrMeta+c');
    await content(page).locator('p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ControlOrMeta+v');
    await expect(content(page).locator('pre')).toHaveCount(2);
    await expect(content(page).locator('pre').first()).toContainText('one\nline two');
    // One change, which one undo takes back.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(content(page).locator('pre')).toHaveCount(1);
  });

  const FOREIGN = [
    [
      'rows with a list in each cell',
      '<table data-pm-slice="5 5 -2 []"><tbody><tr><th><ol><li><p> the long list</p></li><li><p>Entry 74</p></li></ol></th><td><ol><li><p>x</p></li></ol></td></tr></tbody></table>',
      'Entry 74',
    ],
    [
      'two columns',
      '<div data-layout-column="" data-pm-slice="2 2 []"><p>e</p></div><div data-layout-column=""><p>A plain paragraph</p><p>A styled p</p></div>',
      'A plain paragraph',
    ],
    [
      'uneven rows',
      '<table data-pm-slice="3 3 -2 []"><tbody><tr><td><p>he lantern room.</p></td></tr><tr><td><p>8</p></td><td><p>The station</p></td></tr></tbody></table>',
      'The station',
    ],
  ] as const;
  for (const [label, html, landed] of FOREIGN)
    test(`DOCE-EDITING-5.7 pastes ${label} another editor cut open`, async ({ lab, page }) => {
      await openBlank(lab, page);
      await page.keyboard.type('intro text');
      await copyHtml(page, html, landed);
      await page.keyboard.press('ControlOrMeta+v');
      await expect(content(page)).toContainText(landed);
      await page.keyboard.type(' typed after');
      await expect(content(page)).toContainText('typed after');
    });
});
