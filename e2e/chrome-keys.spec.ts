import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const part = (page: Page, name: string) => page.locator(`.de-document-editor__${name}`).first();
const scroller = (page: Page) =>
  page.locator('.de-document-editor__viewport .ui-scroll-region__viewport');

// Whether focus is inside an element.
const holdsFocus = (element: Locator) =>
  element.evaluate((node) => node.contains(document.activeElement));

async function expectFocusIn(element: Locator) {
  await expect.poll(() => holdsFocus(element)).toBe(true);
}

test.describe('keys between the document and the chrome', () => {
  test('DOCE-EDITING-2.14 cycles the document, menubar, toolbar, panels and status bar by F6 and Shift+F6', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const document = page.getByRole('textbox', { name: 'Sample document' });
    await content(page).locator('p').first().click();
    const cycle = [
      part(page, 'menubar'),
      part(page, 'toolbar'),
      page.getByRole('region', { name: 'Navigation' }),
      page.getByRole('region', { name: 'Details' }),
      part(page, 'status-bar'),
    ];
    for (const region of cycle) {
      await page.keyboard.press('F6');
      await expectFocusIn(region);
    }
    await page.keyboard.press('F6');
    await expect(document).toBeFocused();
    for (const region of [...cycle].reverse()) {
      await page.keyboard.press('Shift+F6');
      await expectFocusIn(region);
    }
    await page.keyboard.press('Shift+F6');
    await expect(document).toBeFocused();
  });

  test('DOCE-EDITING-2.14 goes to the toolbar by Alt+F10 and back by Escape, the toolbar keeping its control', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const document = page.getByRole('textbox', { name: 'Sample document' });
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await content(page).locator('p').first().click();
    await page.keyboard.press('Alt+F10');
    await expectFocusIn(toolbar);
    const bold = toolbar.getByRole('button', { name: 'Bold' });
    await bold.focus();
    await page.keyboard.press('Escape');
    await expect(document).toBeFocused();
    await page.keyboard.press('Alt+F10');
    await expect(bold).toBeFocused();
    // Escape from the status bar returns too.
    await page.keyboard.press('Shift+F6');
    await page.keyboard.press('Shift+F6');
    await page.keyboard.press('Shift+F6');
    await expectFocusIn(part(page, 'status-bar'));
    await page.keyboard.press('Escape');
    await expect(document).toBeFocused();
  });

  test('DOCE-EDITING-2.14 reaches the status bar and back for a reader with no toolbar', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await page.getByLabel('Authoring').uncheck();
    await page.getByLabel('Toolbar', { exact: true }).uncheck();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(part(page, 'toolbar')).toHaveCount(0);
    await content(page).locator('p').first().click();
    await expect(scroller(page)).toBeFocused();
    await page.keyboard.press('F6');
    await expectFocusIn(part(page, 'status-bar'));
    await page.keyboard.press('F6');
    await expect(scroller(page)).toBeFocused();
    await page.keyboard.press('Shift+F6');
    await expectFocusIn(part(page, 'status-bar'));
    await page.keyboard.press('Escape');
    await expect(scroller(page)).toBeFocused();
  });

  test('DOCE-EDITING-2.14 reaches a collapsed panel by F6', async ({ lab, page }) => {
    await lab.open('panels');
    await page.getByLabel('Panel expanded').uncheck();
    const expand = page.getByRole('button', { name: 'Expand Navigation' });
    await expect(expand).toBeVisible();
    const document = page.getByRole('textbox', { name: 'Sample document' });
    await content(page).locator('p').first().click();
    await page.keyboard.press('F6');
    await expect(expand).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(document).toBeFocused();
    await page.keyboard.press('Shift+F6');
    await expect(expand).toBeFocused();
  });
});

test.describe('focus after a menu', () => {
  test('DOCE-EDITOR-4.31 returns to the document after a menu opened by pointer closes', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const document = page.getByRole('textbox', { name: 'Sample document' });
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await content(page).locator('p').first().click();
    await toolbar.getByRole('button', { name: 'Document menu' }).click();
    await expect(page.getByRole('menu', { name: 'Document menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(document).toBeFocused();
    await toolbar.getByRole('button', { name: /Text style/ }).click();
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(document).toBeFocused();
    // A menubar entry that leaves the document alone.
    const menubar = part(page, 'menubar');
    await menubar.getByRole('menuitem', { name: 'View' }).click();
    await page.getByRole('menuitem', { name: 'Zoom in' }).click();
    await expect(document).toBeFocused();
  });

  test('DOCE-EDITOR-4.31 keeps focus on the button of a menu opened by keyboard', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await content(page).locator('p').first().click();
    await page.keyboard.press('Alt+F10');
    const trigger = toolbar.getByRole('button', { name: 'Document menu' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu', { name: 'Document menu' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    // Still there a moment later.
    await page.waitForTimeout(100);
    await expect(trigger).toBeFocused();
  });
});
