import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const status = (page: Page, name: string) => page.getByLabel(`${name}'s status`);
const editor = (page: Page, name: string) =>
  page.getByRole('textbox', { name: `${name}'s document` });
// A reader's first table's first row.
const firstRow = (page: Page, name: string) => editor(page, name).locator('table tr').first();

test.describe('tables in a room lab', () => {
  test('DOCE-TABLES-1.8 DOCE-COLLAB-6.10 shares a header row one reader sets from the menu', async ({
    lab,
    page,
  }) => {
    await lab.open('session-room');
    await expect(status(page, 'Ada')).toHaveText(/^ready · /);
    await expect(status(page, 'Grace')).toHaveText(/^ready · /);
    const width = await firstRow(page, 'Grace').locator('td, th').count();
    await expect(firstRow(page, 'Grace').locator('th')).toHaveCount(0);
    const cell = firstRow(page, 'Ada').locator('td').first();
    await cell.scrollIntoViewIfNeeded();
    await cell.click({ button: 'right' });
    const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true }).click();
    await menuItem('Table');
    await menuItem('Header');
    await menuItem('Header row');
    await expect(firstRow(page, 'Ada').locator('th')).toHaveCount(width);
    await expect(firstRow(page, 'Grace').locator('th')).toHaveCount(width);
    await expect(firstRow(page, 'Grace').locator('td')).toHaveCount(0);
  });
});
