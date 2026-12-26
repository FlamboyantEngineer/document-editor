import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const issues = (page: Page, text: string) =>
  content(page).locator('[data-proofing-issue]', { hasText: text });
const issue = (page: Page, text: string) => issues(page, text).first();
const status = (page: Page) => page.locator('.de-document-editor__proofing-status');
const menu = (page: Page) => page.getByRole('menu', { name: 'Document actions' });

// Opens the context menu inside a marked word.
async function openMenuOn(page: Page, text: string) {
  // Pages out of view render once in view, so wait until the word takes the pointer.
  await issue(page, text).hover();
  const box = await issue(page, text).boundingBox();
  if (!box) throw new Error('The issue is not drawn');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await expect(menu(page)).toBeVisible();
}

// Opens the context menu inside a marked word, then its Spelling submenu.
async function openSpelling(page: Page, text: string) {
  await openMenuOn(page, text);
  await menu(page).getByRole('menuitem', { name: 'Spelling', exact: true }).click();
  const spelling = page.getByRole('menu').last();
  await expect(spelling).not.toHaveAccessibleName('Document actions');
  return spelling;
}

test.describe('proofing', () => {
  test('DOCE-PROOFING-3.1 DOCE-PROOFING-1.2 marks the issues the proofer finds and counts them', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await expect(issue(page, 'teh')).toHaveAttribute('data-proofing-issue', 'spelling');
    await expect(issue(page, 'a error')).toHaveAttribute('data-proofing-issue', 'grammar');
    await expect(issues(page, 'recieve')).toHaveCount(1);
    await expect(status(page)).toHaveText('5 issues');
    await status(page).click();
    await expect(content(page)).toBeFocused();
    const selected = await page.evaluate(() => document.getSelection()?.toString());
    expect(selected).toBe('teh');
  });

  test('DOCE-PROOFING-3.6 DOCE-EDITOR-5.6 centres, flashes and announces the next issue', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await expect(status(page)).toHaveText('5 issues');
    await page
      .locator('.de-document-editor__viewport .ui-scroll-region__viewport')
      .evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
    await status(page).click();
    const flashed = page.locator('[data-proofing-flash]');
    await expect(flashed).toHaveCount(1);
    await expect(flashed).toHaveText('teh');
    const announcer = page.locator('.ui-announcer [role="status"]').first();
    await expect(announcer).toHaveText('Spelling: teh, 1 of 5');
    // Centred in the scrolling frame, as far as the frame scrolls.
    const viewport = page.locator('.de-document-editor__viewport .ui-scroll-region__viewport');
    await expect(async () => {
      const frame = await viewport.boundingBox();
      const box = await flashed.boundingBox();
      if (!frame || !box) throw new Error('The issue and the frame should show.');
      const offCentre = Math.abs(box.y + box.height / 2 - (frame.y + frame.height / 2));
      const isClamped = await viewport.evaluate(
        (element) =>
          element.scrollTop === 0 ||
          Math.abs(element.scrollTop + element.clientHeight - element.scrollHeight) < 2,
      );
      expect(offCentre < 40 || isClamped).toBe(true);
    }).toPass({ timeout: 1000 });
    await expect(flashed).toHaveCount(0);
    // A correction checks the text again, and the new count is announced.
    const spelling = await openSpelling(page, 'recieve');
    await spelling.getByRole('menuitem', { name: 'receive', exact: true }).click();
    await expect(status(page)).toHaveText('4 issues');
    await expect(announcer).toHaveText('4 issues');
  });

  test('DOCE-PROOFING-3.2 corrects, ignores and adds words from the context menu', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    let spelling = await openSpelling(page, 'teh');
    await expect(spelling.getByRole('group', { name: 'Spelling' })).toBeVisible();
    await spelling.getByRole('menuitem', { name: 'the', exact: true }).click();
    await expect(content(page)).toContainText('the proofer suggests');
    await expect(issues(page, 'teh')).toHaveCount(1);
    spelling = await openSpelling(page, 'a error');
    await spelling.getByRole('menuitem', { name: 'Ignore', exact: true }).click();
    await expect(issues(page, 'a error')).toHaveCount(0);
    spelling = await openSpelling(page, 'recieve');
    await spelling.getByRole('menuitem', { name: 'Add to dictionary' }).click();
    await expect(issues(page, 'recieve')).toHaveCount(0);
    await expect(status(page)).toHaveText('2 issues');
    // A misspelling typed later, at the end of the paragraph holding the caret, is checked too.
    await page.keyboard.press('End');
    await page.keyboard.type(' Keep seperate notes.');
    await expect(issues(page, 'seperate')).toHaveCount(1);
  });

  test('DOCE-PROOFING-3.4 DOCE-PROOFING-1.6 DOCE-PROOFING-2.4 DOCE-PROOFING-2.6 replaces all, turns a rule off and runs a second proofer', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await expect(issue(page, 'TBD')).toHaveAttribute('data-proofing-issue', 'style');
    await expect(issues(page, 'teh')).toHaveCount(2);
    let spelling = await openSpelling(page, 'teh');
    await spelling.getByRole('menuitem', { name: 'Replace all' }).click();
    await page.getByRole('menu').last().getByRole('menuitem', { name: 'the', exact: true }).click();
    await expect(issues(page, 'teh')).toHaveCount(0);
    await expect(content(page)).toContainText('the team says');
    spelling = await openSpelling(page, 'a error');
    await spelling.getByRole('menuitem', { name: 'Turn off this rule' }).click();
    await expect(issues(page, 'a error')).toHaveCount(0);
  });

  test('DOCE-PROOFING-3.5 DOCE-PROOFING-2.7 checks the document again in the language picked', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await expect(issues(page, 'recieve')).toHaveCount(1);
    await page.locator('.de-document-editor__proofing-language').click();
    await page
      .getByRole('menuitemradio', { name: 'French' })
      .or(page.getByRole('menuitem', { name: 'French' }))
      .first()
      .click();
    await expect(issues(page, 'recieve')).toHaveCount(0);
    await expect(issue(page, 'operation')).toBeAttached();
  });

  test('DOCE-PROOFING-3.2 offers no Spelling submenu on clean text', async ({ lab, page }) => {
    await lab.open('document-editor');
    await expect(issues(page, 'recieve')).toHaveCount(1);
    const clean = content(page).locator('p', { hasText: 'proofer suggests' }).first();
    await clean.scrollIntoViewIfNeeded();
    // The middle of the paragraph's first word, which no issue marks.
    const box = await clean.evaluate((paragraph) => {
      const walker = paragraph.ownerDocument.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      const first = walker.nextNode();
      const range = paragraph.ownerDocument.createRange();
      range.setStart(first ?? paragraph, 0);
      range.setEnd(first ?? paragraph, Math.min(5, first?.textContent?.length ?? 0));
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x, y, width, height };
    });
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole('menuitem', { name: 'Spelling', exact: true })).toHaveCount(
      0,
    );
  });
});

test.describe('proofing on the pages', () => {
  test('DOCE-PROOFING-2.1 DOCE-PAGINATION-7.13 corrects an issue in the later part of a paragraph split across pages', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    const paragraph = content(page).locator('p', { hasText: 'Each requirement' }).first();
    await paragraph.scrollIntoViewIfNeeded();
    await paragraph.click();
    await page.keyboard.press('End');
    await page.keyboard.insertText(' The notes were kept with the others.'.repeat(120));
    await page.keyboard.type(' Zebra teh xylophone.');
    const later = content(page).locator(
      'p[data-split-part-index]:not([data-split-part-index="0"])',
      {
        has: page.locator('[data-proofing-issue]', { hasText: 'teh' }),
      },
    );
    await expect(later).toHaveCount(1);
    const word = later.locator('[data-proofing-issue]', { hasText: 'teh' });
    await word.hover();
    const box = await word.boundingBox();
    if (!box) throw new Error('The issue is not drawn');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    await menu(page).getByRole('menuitem', { name: 'Spelling', exact: true }).click();
    await page.getByRole('menu').last().getByRole('menuitem', { name: 'the', exact: true }).click();
    await expect(later).toHaveCount(0);
    await expect(
      content(page).locator('p[data-split-part-index]', { hasText: 'Zebra the xylophone.' }),
    ).toHaveCount(1);
  });
});
