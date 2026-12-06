import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' });
const item = (page: Page, name: string) =>
  page.getByRole('menu').last().getByRole('menuitem', { name });

const ADDRESS = 'https://example.org/sheet';

// Answers the link's address with a page of its own, so a tab opened on it loads offline.
async function serveAddress(context: BrowserContext) {
  await context.route(`${ADDRESS}**`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Sheet</title>' }),
  );
}

// Types a paragraph after the heading and links its last word to the address.
async function linkedWord(page: Page) {
  await content(page).locator('h1', { hasText: 'Power' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('See the datasheet');
  await page.keyboard.press('Shift+ControlOrMeta+ArrowLeft');
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('datasheet');
  await toolbar(page).getByRole('button', { name: 'Link' }).click();
  await page.getByRole('dialog').getByRole('textbox', { name: 'Address' }).fill(ADDRESS);
  await page.getByRole('dialog').getByRole('textbox', { name: 'Address' }).press('Enter');
  const link = content(page).locator(`a[href="${ADDRESS}"]`, { hasText: 'datasheet' });
  await expect(link).toHaveCount(1);
  return link;
}

async function readingMode(page: Page) {
  await toolbar(page).locator('[data-item="mode"]').click();
  await page.getByRole('menuitemcheckbox', { name: 'Reading' }).click();
  await expect(page.locator('.de-document-editor').first()).toHaveAttribute('data-mode', 'reading');
}

test.describe('links', () => {
  test.beforeEach(async ({ lab, context }) => {
    await serveAddress(context);
    await lab.open('full-editor');
  });

  test('DOCE-EDITOR-3.10 opens a link in a new tab on a click in a read document, leaving the page where it is', async ({
    page,
    context,
  }) => {
    const link = await linkedWord(page);
    await readingMode(page);
    const before = page.url();
    const opened = context.waitForEvent('page');
    await link.click();
    const tab = await opened;
    await expect.poll(() => tab.url()).toBe(ADDRESS);
    // The tab knows nothing of the page that opened it.
    expect(await tab.evaluate(() => window.opener === null)).toBe(true);
    expect(page.url()).toBe(before);
    await expect(content(page)).toContainText('See the datasheet');
  });

  test('DOCE-EDITOR-3.10 places the caret on a click in an edited document, opening nothing', async ({
    page,
    context,
  }) => {
    const link = await linkedWord(page);
    const before = page.url();
    const tabs = context.pages().length;
    await link.click();
    await expect
      .poll(() =>
        page.evaluate(() => getSelection()?.anchorNode?.parentElement?.closest('a')?.href),
      )
      .toBe(ADDRESS);
    expect(page.url()).toBe(before);
    expect(context.pages()).toHaveLength(tabs);
  });

  test('DOCE-EDITOR-3.10 opens a link on a Ctrl or Cmd click in an edited document', async ({
    page,
    context,
  }) => {
    const link = await linkedWord(page);
    const before = page.url();
    const opened = context.waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await expect.poll(async () => (await opened).url()).toBe(ADDRESS);
    expect(page.url()).toBe(before);
  });

  test('DOCE-EDITOR-3.10 opens the link and copies its address from the context menu, in a read document too', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const link = await linkedWord(page);
    await link.click({ button: 'right' });
    // The menu fills in after it opens: read its items once the link's own are there.
    await expect(item(page, 'Open link')).toBeVisible();
    const names = await page
      .getByRole('menu')
      .last()
      .getByRole('menuitem')
      .evaluateAll((items) => items.map((each) => each.textContent?.trim()));
    // Open link and Copy link address come right before Edit link… and Remove link.
    const at = names.indexOf('Open link');
    expect(names.slice(at, at + 4)).toEqual([
      'Open link',
      'Copy link address',
      'Edit link…',
      'Remove link',
    ]);
    await item(page, 'Copy link address').click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(ADDRESS);

    await readingMode(page);
    await link.click({ button: 'right' });
    await expect(item(page, 'Edit link…')).toHaveCount(0);
    const opened = context.waitForEvent('page');
    await item(page, 'Open link').click();
    await expect.poll(async () => (await opened).url()).toBe(ADDRESS);
  });

  test('DOCE-EDITING-6.7 links a typed address and an address pasted over selected text', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Visit www.example.org/a, then the datasheet');
    await expect(content(page).locator('a[href="https://www.example.org/a"]')).toHaveText(
      'www.example.org/a',
    );
    await page.keyboard.press('Shift+ControlOrMeta+ArrowLeft');
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('datasheet');
    await page.evaluate((address) => navigator.clipboard.writeText(address), ADDRESS);
    await page.keyboard.press('ControlOrMeta+v');
    await expect(content(page).locator(`a[href="${ADDRESS}"]`)).toHaveText('datasheet');
  });
});

const card = (page: Page) => page.getByRole('toolbar', { name: 'Link' });

test.describe('link card', () => {
  test.beforeEach(async ({ lab, context }) => {
    await serveAddress(context);
    await lab.open('full-editor');
  });

  test('DOCE-EDITOR-4.33 shows the address of the link at the caret, reached with Alt+F10, and hides on Escape', async ({
    page,
    context,
  }) => {
    const link = await linkedWord(page);
    await link.click();
    await expect(card(page)).toBeVisible();
    await expect(card(page)).toContainText(ADDRESS);
    // The pointer stays on the link past the hover delay, so the card is also the hovered one,
    // which Escape hides as well.
    await page.waitForTimeout(600);
    await page.keyboard.press('Alt+F10');
    await expect(card(page).getByRole('button', { name: 'Open link' })).toBeFocused();
    const opened = context.waitForEvent('page');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await opened).url()).toBe(ADDRESS);
    await page.bringToFront();
    await card(page).getByRole('button', { name: 'Open link' }).press('Escape');
    await expect(card(page)).toHaveCount(0);
    // Back in the document, Escape hid it until the caret leaves the link.
    await page.keyboard.press('ArrowLeft');
    await expect(card(page)).toHaveCount(0);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(card(page)).toHaveCount(0);
  });

  test('DOCE-EDITOR-4.33 shows a hovered link card, which edits and removes the link', async ({
    page,
  }) => {
    const link = await linkedWord(page);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(card(page)).toHaveCount(0);
    await link.hover();
    await expect(card(page)).toBeVisible();
    await card(page).getByRole('button', { name: 'Edit link…' }).click();
    const field = page.getByRole('dialog').getByRole('textbox', { name: 'Address' });
    await expect(field).toHaveValue(ADDRESS);
    await field.fill(`${ADDRESS}/2`);
    await field.press('Enter');
    await expect(content(page).locator(`a[href="${ADDRESS}/2"]`)).toHaveText('datasheet');
    await content(page).locator(`a[href="${ADDRESS}/2"]`).hover();
    await card(page).getByRole('button', { name: 'Remove link' }).click();
    await expect(content(page).locator('a[href]', { hasText: 'datasheet' })).toHaveCount(0);
    await expect(content(page)).toContainText('See the datasheet');
  });
});
