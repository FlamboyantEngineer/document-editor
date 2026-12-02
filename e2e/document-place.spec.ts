import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const SCROLLER = '.de-document-editor__viewport .ui-scroll-region__viewport';
const scroller = (page: Page) => page.locator(SCROLLER).first();

// Marks the paragraph nearest the middle of the document's area, for `markedTop` to follow.
const markMiddle = (page: Page) =>
  page.evaluate((selector) => {
    const frame = document.querySelector(selector)?.getBoundingClientRect();
    if (!frame) return false;
    const x = frame.left + frame.width / 2;
    const y = frame.top + frame.height / 2;
    for (let distance = 0; distance < 400; distance += 8) {
      for (const at of [y + distance, y - distance]) {
        const block = document.elementFromPoint(x, at)?.closest('p, li, h1, h2, h3');
        if (block) {
          (window as { marked?: Element }).marked = block;
          return true;
        }
      }
    }
    return false;
  }, SCROLLER);

// The marked paragraph's top, from the top of the document's area.
const markedTop = (page: Page) =>
  page.evaluate((selector) => {
    const frame = document.querySelector(selector)?.getBoundingClientRect();
    const marked = (window as { marked?: Element }).marked;
    return frame && marked?.isConnected ? marked.getBoundingClientRect().top - frame.top : NaN;
  }, SCROLLER);

// The first page's left and right edges from the edges of the document's area, and its width.
const firstPage = (page: Page) =>
  page.evaluate((selector) => {
    const frame = document.querySelector(selector);
    const sheet = frame?.querySelector('.pm-page')?.getBoundingClientRect();
    if (!frame || !sheet) return { left: NaN, right: NaN, wide: false, overflows: false };
    const box = frame.getBoundingClientRect();
    return {
      left: sheet.left - box.left,
      right: box.left + frame.clientWidth - sheet.right,
      wide: sheet.width > frame.clientWidth,
      overflows: frame.scrollWidth > frame.clientWidth,
    };
  }, SCROLLER);

const zoom = (page: Page, step: 'in' | 'out') =>
  page.locator(`.de-document-editor__zoom .ui-zoom-control__zoom-${step}`).click();

test.describe("the reader's place", () => {
  test('DOCE-EDITOR-6.35 DOCE-EDITOR-6.4 keeps the text in the middle of the view through zoom steps', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await scroller(page).evaluate((element) => {
      element.scrollTop = 3400;
    });
    await expect.poll(() => markMiddle(page)).toBe(true);
    const start = await markedTop(page);
    const value = page.locator('.de-document-editor__zoom .ui-zoom-control__value');
    for (const [step, shown] of [
      ['in', '125%'],
      ['in', '150%'],
      ['out', '125%'],
      ['out', '100%'],
      ['out', '75%'],
    ] as const) {
      await zoom(page, step);
      await expect(value).toHaveText(shown);
      // Within a line of where it was: the paragraph's top scales around the middle.
      await expect.poll(async () => Math.abs((await markedTop(page)) - start)).toBeLessThan(24);
    }
  });

  test('DOCE-EDITOR-6.35 keeps the text still as the find bar opens and closes', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await scroller(page).evaluate((element) => {
      element.scrollTop = 2000;
    });
    await expect.poll(() => markMiddle(page)).toBe(true);
    const spot = await page.evaluate(() => {
      const box = (window as { marked?: Element }).marked?.getBoundingClientRect() ?? new DOMRect();
      return { x: box.left + 20, y: box.top + 8 };
    });
    await page.mouse.click(spot.x, spot.y);
    const start = await markedTop(page);
    const screenTop = async () =>
      (await markedTop(page)) + ((await scroller(page).boundingBox())?.y ?? NaN);
    const before = await screenTop();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.locator('.de-document-editor__find')).toBeVisible();
    await expect.poll(screenTop).toBeCloseTo(before, 0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.de-document-editor__find')).toHaveCount(0);
    await expect.poll(screenTop).toBeCloseTo(before, 0);
    expect(await markedTop(page)).toBeCloseTo(start, 0);
  });

  test('DOCE-EDITOR-6.35 shows the first page centred, or from its left edge in a narrow view', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await lab.open('full-editor');
    // The landscape pages further down make the pages wider than the view.
    await expect.poll(async () => (await firstPage(page)).overflows).toBe(true);
    await expect
      .poll(async () => {
        const { left, right } = await firstPage(page);
        return Math.abs(left - right);
      })
      .toBeLessThan(2);
    await page.setViewportSize({ width: 380, height: 800 });
    await expect.poll(async () => (await firstPage(page)).wide).toBe(true);
    await expect.poll(async () => Math.abs((await firstPage(page)).left)).toBeLessThan(1);
  });

  test('DOCE-EDITOR-6.35 leaves the pages where the reader scrolled them sideways', async ({
    lab,
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await lab.open('full-editor');
    await expect.poll(async () => (await firstPage(page)).overflows).toBe(true);
    const leftOf = () => scroller(page).evaluate((element) => element.scrollLeft);
    const centred = await leftOf();
    await page.mouse.move(700, 600);
    await page.mouse.wheel(-60, 0);
    await expect.poll(leftOf).toBeLessThan(centred);
    const left = await leftOf();
    await page.setViewportSize({ width: 1300, height: 900 });
    await expect
      .poll(() => scroller(page).evaluate((element) => element.clientWidth))
      .toBeLessThan(800);
    expect(await leftOf()).toBe(left);
  });
});
