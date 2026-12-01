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

// Holds back what a busy page delays: animation frames, which run once released, and the browser's
// reports of a selection change, which the view does not hear while held.
interface Held {
  frames: boolean;
  selection: boolean;
  queued: FrameRequestCallback[];
}

const holdFramesAndSelection = (page: Page) =>
  page.addInitScript(() => {
    const held: Held = { frames: false, selection: false, queued: [] };
    Object.assign(window, { held });
    const request = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (callback) =>
      request((time) => (held.frames ? held.queued.push(callback) : callback(time)));
    document.addEventListener(
      'selectionchange',
      (event) => {
        if (held.selection) event.stopImmediatePropagation();
      },
      true,
    );
  });

const setHeld = (page: Page, on: boolean) =>
  page.evaluate((value) => {
    const { held } = window as unknown as { held: Held };
    held.frames = value;
    held.selection = value;
    if (value) return;
    for (const callback of held.queued.splice(0)) callback(performance.now());
    document.dispatchEvent(new Event('selectionchange'));
  }, on);

test.describe('version cases lab', () => {
  test("DOCE-PAGINATION-7.27 keeps a key's caret the browser has not reported as the change bars are drawn", async ({
    page,
  }) => {
    await holdFramesAndSelection(page);
    await openCase(page, 'move-edit');
    const paragraph = content(page)
      .locator('p:not([data-diff-deleted-block])', { hasText: 'Delta stays' })
      .first();
    await paragraph.click();
    await page.keyboard.press('Home');
    // The change bars are measured on the frame after the typed text is drawn; the browser has
    // moved End's caret by then and not reported it yet.
    await setHeld(page, true);
    await page.keyboard.type('Z');
    await page.keyboard.press('End');
    await setHeld(page, false);
    await page.keyboard.type('W');
    await expect(paragraph).toHaveText('ZDelta stays as it is.W');
  });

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

  test('DOCE-VERSIONS-1.3 DOCE-VERSIONS-2.7 draws deleted blocks in the web layout between blocks, each of its kind', async ({
    page,
  }) => {
    const deleted = content(page).locator('[data-diff-deleted-block]');
    // A deleted list item is an item of its list, beside the kept ones, which keep their bullets.
    await openCase(page, 'lists', '&layout=web');
    await expect(deleted).toHaveCount(1);
    await expect(deleted).toHaveText('Second item is deleted');
    expect(await deleted.evaluate((element) => element.tagName)).toBe('LI');
    expect(await deleted.evaluate((element) => element.closest('ul') !== null)).toBe(true);
    await expect(content(page).locator('li:not([data-diff-deleted-block])')).toHaveCount(3);
    await expect(content(page).locator('[data-diff-deletion]')).toHaveCount(0);
    // A deleted table row is a row of its table, as wide as the others.
    await openCase(page, 'table-rows', '&layout=web');
    const row = deleted.filter({ hasText: 'Lemon' });
    expect(await row.evaluate((element) => element.tagName)).toBe('TR');
    const widths = await content(page)
      .locator('table tr')
      .evaluateAll((rows) => rows.map((each) => Math.round(each.getBoundingClientRect().width)));
    expect(new Set(widths).size).toBe(1);
    // Deleted first and last blocks are blocks of their own, not inside the heading or the last
    // paragraph kept, and the heading keeps its number.
    await openCase(page, 'ends', '&layout=web');
    await expect(deleted).toHaveCount(2);
    const heading = content(page).locator('h1', { hasText: 'Scope' });
    await expect(heading).not.toContainText('deleted');
    expect(
      await heading.evaluate((element) => getComputedStyle(element, '::before').content),
    ).toContain('1');
    // Everything deleted shows after the one new block, not inside it.
    await openCase(page, 'all-gone', '&layout=web');
    await expect(deleted).toHaveCount(3);
    await expect(
      content(page).locator('p:not([data-diff-deleted-block])', { hasText: 'deleted' }),
    ).toHaveCount(0);
  });
  test('DOCE-VERSIONS-1.3 DOCE-VERSIONS-2.7 lays deleted blocks out on the pages between blocks, each of its kind, its bar in the column', async ({
    page,
  }) => {
    const deleted = content(page).locator('[data-diff-deleted-block]');
    // A deleted list item is an item of its list, its bar in the column of the kept items' bars.
    await openCase(page, 'lists');
    await expect(deleted).toHaveCount(1);
    await expect(deleted).toHaveText('Second item is deleted');
    expect(await deleted.evaluate((element) => element.tagName)).toBe('LI');
    expect(await deleted.evaluate((element) => element.closest('ul') !== null)).toBe(true);
    await expect(deleted).toHaveAttribute('contenteditable', 'false');
    await expect(content(page).locator('[data-diff-deletion]')).toHaveCount(0);
    await expect
      .poll(() => blockBarLeft(page, '[data-diff-deleted-block] p', 'Second item'))
      .toBeCloseTo(await blockBarLeft(page, 'li p', 'Fourth item'), 0);
    // A deleted table row is a row of its table, as wide as the others.
    await openCase(page, 'table-rows');
    const row = deleted.filter({ hasText: 'Lemon' });
    expect(await row.evaluate((element) => element.tagName)).toBe('TR');
    const widths = await content(page)
      .locator('table tr')
      .evaluateAll((rows) => rows.map((each) => Math.round(each.getBoundingClientRect().width)));
    expect(new Set(widths).size).toBe(1);
    // The heading kept after a deleted first block keeps its number.
    await openCase(page, 'ends');
    await expect(deleted).toHaveCount(2);
    const heading = content(page).locator('h1', { hasText: 'Scope' });
    await expect(heading).not.toContainText('deleted');
    await expect(heading).toHaveAttribute('data-number', '1. ');
    // The pages make room for the deleted blocks: the paragraph kept after them moves to the next
    // page, and none is drawn taller than it is.
    await openCase(page, 'page-gone');
    await expect(deleted).toHaveCount(40);
    await expect(page.locator('.pm-page')).toHaveCount(2);
    const kept = page.locator('.pm-page').nth(1).locator('p', { hasText: 'The paragraph kept' });
    await expect(kept).toHaveCount(1);
    await expect(kept).not.toHaveAttribute('data-diff-deleted-block');
  });

  test('DOCE-VERSIONS-2.7 lays a deleted code block out struck and unnumbered, every later mark in its own block', async ({
    page,
  }) => {
    await openCase(page, 'code');
    const deleted = content(page).locator('[data-diff-deleted-block]');
    await expect(deleted).toHaveCount(1);
    await expect(deleted).toContainText('deleted();');
    await expect(deleted.locator('pre')).toHaveAttribute('data-diff-change', 'deletion');
    // It takes no number, so the equation after it keeps the first.
    await expect(content(page)).not.toContainText('1.2');
    const equation = content(page).locator('.de-math[data-display="display"]');
    await expect(equation).toHaveAttribute('data-diff-change', 'modification');
    // Its number stays its number, and its bar is its `::before`.
    const drawn = await equation.evaluate((element) => {
      const after = getComputedStyle(element, '::after');
      const before = getComputedStyle(element, '::before');
      return [after.content, after.backgroundColor, before.content, before.position];
    });
    expect(drawn).toEqual([expect.stringContaining('1.1'), 'rgba(0, 0, 0, 0)', '""', 'absolute']);
    // Each word marked sits in the block whose change it shows.
    const marks = content(page).locator(
      ':is(del, span)[data-diff-change]:not([data-diff-deleted-block] *)',
    );
    const owners = await marks.evaluateAll((elements) =>
      elements.map((element) => {
        const owner = element.closest('[data-id]');
        return `${owner?.getAttribute('data-id') ?? '?'} ${element.textContent ?? ''}`;
      }),
    );
    // A word marked takes no bar of its own.
    const wordBars = await marks.evaluateAll((elements) =>
      elements.map((element) => getComputedStyle(element, '::after').content),
    );
    expect(new Set(wordBars)).toEqual(new Set(['none']));
    expect(owners).toEqual(['b0000002 25', 'b0000002 30', 'b0000005  was edited']);
  });
});
