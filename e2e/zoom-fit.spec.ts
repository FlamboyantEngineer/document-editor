import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const SCROLLER = '.de-document-editor__viewport .ui-scroll-region__viewport';
const value = (page: Page) => page.locator('.de-document-editor__zoom .ui-zoom-control__value');
// The document's zoom in percent, as the editor publishes it, whether or not the bar shows it.
const percent = (page: Page) =>
  page
    .locator('.de-document-editor')
    .first()
    .evaluate(
      (root) => 100 * Number.parseFloat(getComputedStyle(root).getPropertyValue('--de-zoom')),
    );

// How far past the scroller's right edge the widest page reaches, in pixels, scrolled to its start.
const pagesOverflow = (page: Page) =>
  page.evaluate((selector) => {
    const scroller = document.querySelector(selector);
    if (!scroller) throw new Error('No scroller');
    scroller.scrollLeft = 0;
    const box = scroller.getBoundingClientRect();
    const right = Math.max(
      ...[...document.querySelectorAll('.de-document-editor__content .pm-page')].map(
        (sheet) => sheet.getBoundingClientRect().right,
      ),
    );
    return right - (box.left + scroller.clientWidth);
  }, SCROLLER);

async function choosePreset(page: Page, name: string) {
  await page.getByRole('button', { name: 'Zoom presets' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

test.describe('the zoom that fits the width', () => {
  test('DOCE-EDITOR-6.39 opens a narrow window with the pages fitted, following its size', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await lab.open('full-editor');
    await expect.poll(() => percent(page)).toBeLessThan(50);
    await expect.poll(() => pagesOverflow(page)).toBeLessThanOrEqual(1);
    const narrow = await percent(page);
    // The lab's panels settle over a few frames after the window grows; the fit follows the
    // scroller through each, ending with the pages inside it.
    await page.setViewportSize({ width: 560, height: 800 });
    await expect.poll(() => percent(page)).toBeGreaterThan(narrow);
    await expect.poll(() => pagesOverflow(page)).toBeLessThanOrEqual(1);
  });

  test('DOCE-EDITOR-6.39 ends the fit at a level chosen, and fits again from the View menu', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 800 });
    await lab.open('full-editor');
    await expect(value(page)).toHaveText('100%');
    await choosePreset(page, 'Fit width');
    await expect.poll(() => percent(page)).not.toBe(100);
    const fitted = await percent(page);
    await expect.poll(() => pagesOverflow(page)).toBeLessThanOrEqual(1);
    await choosePreset(page, '75%');
    await expect(value(page)).toHaveText('75%');
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(value(page)).toHaveText('75%');
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await menubar.getByRole('menuitem', { name: 'View' }).click();
    await page.getByRole('menuitem', { name: 'Fit width' }).click();
    await expect.poll(() => percent(page)).toBeLessThan(fitted);
  });

  test('DOCE-EDITOR-6.39 puts the caret where the reader clicks at a fitted zoom', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 560, height: 800 });
    await lab.open('full-editor');
    await expect.poll(() => percent(page)).toBeLessThan(75);
    const word = page
      .locator('.de-document-editor__content p')
      .filter({ hasText: /\w{6}/ })
      .first();
    const box = await word.boundingBox();
    if (!box) throw new Error('No paragraph');
    const at = { x: box.x + box.width / 3, y: box.y + 4 };
    await page.mouse.click(at.x, at.y);
    const caret = await page.evaluate(() => {
      const range = getSelection()?.getRangeAt(0);
      const rect = range?.getBoundingClientRect();
      return rect ? { x: rect.left, top: rect.top, bottom: rect.bottom } : null;
    });
    expect(caret).not.toBeNull();
    // Within a character of the click, on the line clicked.
    expect(Math.abs((caret?.x ?? 0) - at.x)).toBeLessThan(6);
    expect(caret?.top ?? 0).toBeLessThanOrEqual(at.y);
    expect(caret?.bottom ?? 0).toBeGreaterThanOrEqual(at.y);
  });
});
