import type { Page } from '@playwright/test';
import { expect, type LabFixture, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const lastPageContent = (page: Page) => content(page).locator('.pm-page-content').last();

// A blank document whose only block is a two by two table, the caret in its first cell.
async function openWithTable(lab: LabFixture, page: Page, layout: 'page' | 'web' = 'page') {
  await lab.open('document-editor');
  await page.getByRole('button', { name: 'Blank document' }).click();
  if (layout === 'web') {
    await page.locator('.de-document-editor').getByRole('button', { name: 'Web view' }).click();
    await expect(page.locator('.de-document-editor')).toHaveAttribute('data-layout', 'web');
  }
  await content(page).locator('p').first().click();
  await page
    .locator('.de-document-editor__toolbar')
    .getByRole('button', { name: /table/i })
    .click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(content(page).locator('td, th')).toHaveCount(4);
}

// A blank document whose only block is a code block holding "code", the caret at its end.
async function openWithCode(lab: LabFixture, page: Page) {
  await lab.open('document-editor');
  await page.getByRole('button', { name: 'Blank document' }).click();
  await content(page).locator('p').first().click();
  await page.keyboard.type('``` code');
  await expect(content(page).locator('pre').last()).toContainText('code');
}

// The document's top-level blocks, as their tag and text, the page chrome left out.
const blocks = (page: Page) =>
  lastPageContent(page).evaluate((root) =>
    [...root.children].map((block) => `${block.tagName.toLowerCase()}:${block.textContent ?? ''}`),
  );

// Types into the cell holding the caret, then the text after a key or a click below.
async function typeAfter(page: Page, leave: () => Promise<void>) {
  await page.keyboard.type('cell');
  await leave();
  await page.keyboard.type('after');
}

test.describe('leaving a table or code block that ends the document', () => {
  test('DOCE-EDITING-2.15 ArrowDown from any cell of the last row adds a paragraph after the table', async ({
    lab,
    page,
  }) => {
    await openWithTable(lab, page);
    // The first cell of the last row, not the last cell.
    await content(page).locator('td').first().click();
    await typeAfter(page, () => page.keyboard.press('ArrowDown'));
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:after');
    const after = await blocks(page);
    await expect(content(page).locator('td').first()).toHaveText('cell');
    // From the header row, ArrowDown still goes to the row below.
    await content(page).locator('th').first().click();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('X');
    await expect(content(page).locator('td').first()).toContainText('X');
    await expect.poll(async () => (await blocks(page)).length).toBe(after.length);
  });

  test('DOCE-EDITING-2.15 DOCE-PAGINATION-7.21 a click in the empty page below the table adds a paragraph after it', async ({
    lab,
    page,
  }) => {
    await openWithTable(lab, page);
    const table = await content(page).locator('table').boundingBox();
    if (!table) throw new Error('The table is not drawn.');
    await typeAfter(page, () =>
      page.mouse.click(table.x + table.width / 2, table.y + table.height + 40),
    );
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:after');
    await expect(content(page).locator('th').first()).toHaveText('cell');
    // A second click below lands in that paragraph, adding nothing.
    const count = (await blocks(page)).length;
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
    await page.mouse.click(table.x + table.width / 2, table.y + table.height + 90);
    await page.keyboard.type('!');
    await expect.poll(async () => (await blocks(page)).length).toBe(count);
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:after!');
  });

  test('DOCE-EDITING-2.15 leaves the table in the web view too', async ({ lab, page }) => {
    await openWithTable(lab, page, 'web');
    await content(page).locator('td').first().click();
    await typeAfter(page, () => page.keyboard.press('ArrowDown'));
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:after');
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await blocks(page)).at(-1)).not.toBe('p:after');
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
    const table = await content(page).locator('table').boundingBox();
    if (!table) throw new Error('The table is not drawn.');
    await page.mouse.click(table.x + table.width / 2, table.y + table.height + 40);
    await page.keyboard.type('below');
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:below');
  });

  test('DOCE-EDITING-2.15 ArrowDown from a code block that ends the document adds a paragraph', async ({
    lab,
    page,
  }) => {
    await openWithCode(lab, page);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.type('after');
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:after');
    await expect(content(page).locator('pre').last()).not.toContainText('after');
  });

  test('DOCE-EDITING-2.15 a click below a code block that ends the document adds a paragraph', async ({
    lab,
    page,
  }) => {
    await openWithCode(lab, page);
    const code = await content(page).locator('pre').last().boundingBox();
    if (!code) throw new Error('The code is not drawn.');
    await page.mouse.click(code.x + 40, code.y + code.height + 40);
    await page.keyboard.type('below');
    await expect.poll(async () => (await blocks(page)).at(-1)).toBe('p:below');
    await expect(content(page).locator('pre').last()).not.toContainText('below');
  });

  test('DOCE-EDITING-2.15 DOCE-PAGINATION-7.21 reading mode adds nothing below the table', async ({
    lab,
    page,
  }) => {
    await openWithTable(lab, page);
    const before = await blocks(page);
    await page.getByLabel('Authoring').uncheck();
    await expect(page.locator('.de-document-editor')).toHaveAttribute('data-mode', 'reading');
    const table = await content(page).locator('table').boundingBox();
    if (!table) throw new Error('The table is not drawn.');
    await page.mouse.click(table.x + table.width / 2, table.y + table.height + 40);
    await page.keyboard.press('ArrowDown');
    expect(await blocks(page)).toEqual(before);
  });
});
