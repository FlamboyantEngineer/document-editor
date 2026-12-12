import type { Page } from '@playwright/test';
import { caretAtEnd, keystrokeLatencies, openScale, percentile, SIZE } from './budgets.js';
import { expect, test } from './fixtures.js';

// Typing beside 500 comment threads on about 300 pages (specs/COMMENTS.md DOCE-COMMENTS-3.7): the
// margin lists every thread, and a keystroke costs about what it costs on the same pages with no
// comments, measured in the same run so the check holds on any machine. `npm run test:perf`
// reports the time against its budget (`latencyReview300`). An Enter that moves the pages after it
// measures only the anchors on the pages drawn (DOCE-COMMENTS-3.11): its longest task stays close
// to the same Enter's with no comments, and the cards of anchors far away still sit beside their
// own pages.

declare global {
  interface Window {
    longTasks: number[];
  }
}

// One at a time: the timings would otherwise share the machine.
test.describe.configure({ mode: 'default', timeout: 300_000 });

// The median time from a key's press to the frame after it, typing at the end of block 3.
async function typingMedian(page: Parameters<typeof caretAtEnd>[0]) {
  await caretAtEnd(page, 3);
  return percentile(await keystrokeLatencies(page, 15), 0.5);
}

test.describe('review scale', () => {
  test('DOCE-COMMENTS-3.7 types beside 500 comment threads as fast as without', async ({
    lab,
    page,
  }) => {
    await openScale(lab, page, SIZE.pages300);
    const alone = await typingMedian(page);
    await openScale(lab, page, SIZE.review300);
    await expect(page.locator('.de-document-comments__card')).toHaveCount(500, {
      timeout: 60_000,
    });
    const beside = await typingMedian(page);
    test.info().annotations.push({
      type: 'median keystroke, 300 pages (ms)',
      description: `${String(alone)} alone, ${String(beside)} beside 500 threads`,
    });
    await expect(page.locator('.de-document-editor__content')).toContainText('x'.repeat(15));
    // Every card drawn again on each keystroke made it about eight times slower; twice is the
    // margin for the other timing tests that may share the machine.
    expect(beside).toBeLessThanOrEqual(alone * 2 + 100);
  });
});

// The long tasks (over 50 ms) from now on, in milliseconds, read with `longTasks`.
const watchLongTasks = (page: Page) =>
  page.evaluate(() => {
    const tasks: number[] = [];
    Object.assign(window, { longTasks: tasks });
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push(Math.round(entry.duration));
    }).observe({ type: 'longtask' });
  });
const longTasks = (page: Page) => page.evaluate(() => window.longTasks);

// For each sampled thread far from the caret: whether its card's top lies on the page its text is
// on, in the layer's coordinates, with the page's index.
const farCardsOnTheirPages = (page: Page) =>
  page.evaluate(() => {
    const pages = [...document.querySelectorAll('.de-document-editor__content .pm-page')];
    const results: { page: number; onPage: boolean }[] = [];
    for (const index of [60, 120, 180, 240]) {
      const sheet = pages[index];
      const mark = sheet?.querySelector('mark[data-comment-id]');
      const id = mark?.getAttribute('data-comment-id');
      const card = id
        ? document.querySelector(`.de-document-comments__card[data-thread-id="${CSS.escape(id)}"]`)
        : null;
      if (!sheet || !card) continue;
      const box = sheet.getBoundingClientRect();
      // The margin's entry, which the layer places; the card inside moves only sideways.
      const top = (card.parentElement ?? card).getBoundingClientRect().top;
      results.push({ page: index, onPage: top >= box.top - 1 && top <= box.bottom });
    }
    return results;
  });

// The longest task of eight Enters at the end of block 3, each moving the pages after it: a line
// on to the next page, and now and then a block to the page after.
async function longestEnter(page: Page) {
  await caretAtEnd(page, 3);
  await watchLongTasks(page);
  for (let key = 0; key < 8; key += 1) {
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
  }
  return Math.max(0, ...(await longTasks(page)));
}

test.describe('review scale, pages moving', () => {
  test('DOCE-COMMENTS-3.11 moves the pages beside 500 threads about as fast as without', async ({
    lab,
    page,
  }) => {
    await openScale(lab, page, SIZE.pages300);
    const alone = await longestEnter(page);
    await openScale(lab, page, SIZE.review300);
    await expect(page.locator('.de-document-comments__card')).toHaveCount(500, {
      timeout: 60_000,
    });
    const beside = await longestEnter(page);
    test.info().annotations.push({
      type: 'longest task of 8 Enters, 300 pages (ms)',
      description: `${String(alone)} alone, ${String(beside)} beside 500 threads`,
    });
    // Measuring every anchor after a page moved made it about 900 ms (review round 3, CMT-1),
    // against about 170 ms alone; locally it is now about 225 ms. Half again, and 50 ms, is the
    // margin for a slower machine.
    expect(beside).toBeLessThanOrEqual(alone * 1.5 + 50);
    // The cards far below the caret were placed from their pages, then measured when idle.
    await expect
      .poll(() => farCardsOnTheirPages(page), { timeout: 30_000 })
      .toEqual([
        { page: 60, onPage: true },
        { page: 120, onPage: true },
        { page: 180, onPage: true },
        { page: 240, onPage: true },
      ]);
  });
});
