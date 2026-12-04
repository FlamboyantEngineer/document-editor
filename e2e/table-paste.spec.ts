import type { Page } from '@playwright/test';
import { expect, type LabFixture, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const cells = (page: Page) => content(page).locator('td, th');

// A blank document holding a table of three columns and three rows, its first row a header row,
// filled row by row with the values given, the caret in its last cell.
async function openWithTable(lab: LabFixture, page: Page, values: readonly string[]) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await lab.open('document-editor');
  await page.getByRole('button', { name: 'Blank document' }).click();
  await content(page).locator('p').first().click();
  await page
    .locator('.de-document-editor__toolbar')
    .getByRole('button', { name: /table/i })
    .click();
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowDown', 'Enter'])
    await page.keyboard.press(key);
  await expect(cells(page)).toHaveCount(9);
  for (const [index, value] of values.entries()) {
    await page.keyboard.type(value);
    if (index < values.length - 1) await page.keyboard.press('Tab');
  }
}

// The table's rows as `h:` (header) or `c:` (plain) cells with their text.
const grid = (page: Page) =>
  content(page)
    .locator('tr')
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.children]
          .map((cell) => `${cell.tagName === 'TH' ? 'h' : 'c'}:${cell.textContent ?? ''}`)
          .join(' '),
      ),
    );

// Puts HTML and its plain text on the clipboard, as a spreadsheet copies a range.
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

const VALUES = ['Item', 'Qty', 'Unit', 'bolt', '4', 'pc', 'nut', '8', 'pc'];

test.describe('pasting cells', () => {
  test('DOCE-TABLES-1.9 pastes a spreadsheet range into the grid from the caret, growing the table', async ({
    lab,
    page,
  }) => {
    await openWithTable(lab, page, VALUES);
    await cells(page).filter({ hasText: 'nut' }).click();
    await copyHtml(
      page,
      '<table><tr><td>washer</td><td>16</td></tr><tr><td>pin</td><td>2</td></tr></table>',
      'washer\t16\npin\t2',
    );
    await page.keyboard.press('ControlOrMeta+v');
    await expect
      .poll(() => grid(page))
      .toEqual(['h:Item h:Qty h:Unit', 'c:bolt c:4 c:pc', 'c:washer c:16 c:pc', 'c:pin c:2 c:']);
    await expect(content(page).locator('table')).toHaveCount(1);
  });

  test('DOCE-TABLES-1.9 DOCE-EDITING-5.4 copies cells as tab-separated rows and pastes them as the cells they land in', async ({
    lab,
    page,
  }) => {
    await openWithTable(lab, page, VALUES);
    // Select the header row's first two cells by a drag.
    const from = await cells(page).filter({ hasText: 'Item' }).boundingBox();
    const to = await cells(page).filter({ hasText: 'Qty' }).boundingBox();
    if (!from || !to) throw new Error('The cells are not drawn.');
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(content(page).locator('.selectedCell')).toHaveCount(2);
    await page.keyboard.press('ControlOrMeta+c');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('Item\tQty');
    // Pasted into a body row, the header cells become plain cells.
    await cells(page).filter({ hasText: 'nut' }).click();
    await page.keyboard.press('ControlOrMeta+v');
    await expect
      .poll(() => grid(page))
      .toEqual(['h:Item h:Qty h:Unit', 'c:bolt c:4 c:pc', 'c:Item c:Qty c:pc']);
  });
});
