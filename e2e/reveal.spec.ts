import type { Locator, Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const scroller = (page: Page) =>
  page.locator('.de-document-editor__viewport .ui-scroll-region__viewport').first();
const currentMatch = (page: Page) => content(page).locator('[data-search-match="current"]');
const findBox = (page: Page) => page.getByRole('searchbox', { name: 'Find in document' });

// How far an element's first line lies outside the document's scrolling area, 0 when all of it
// shows there below `top`, such as a banner's bottom edge.
async function outsideBy(page: Page, target: Locator, top = 0) {
  const frame = await scroller(page).boundingBox();
  const box = await target.first().evaluate((element) => {
    const rect = element.getClientRects()[0];
    return rect ? { y: rect.top, height: rect.height } : null;
  });
  if (!frame || !box) return Number.POSITIVE_INFINITY;
  const start = Math.max(frame.y, top);
  return Math.max(0, start - box.y, box.y + box.height - (frame.y + frame.height));
}

// The caret's box in the window, or null while the browser draws it nowhere, as on an object.
const caretBox = (page: Page) =>
  page.evaluate(() => {
    const selection = document.getSelection();
    if (!selection?.rangeCount) return null;
    const rect = selection.getRangeAt(0).getClientRects()[0];
    return rect ? { top: rect.top, bottom: rect.bottom } : null;
  });

// The scroll offsets that must not move: the editor root's own and the window's.
const outerScroll = (page: Page) =>
  page.evaluate(() => {
    const root = document.querySelector('.de-document-editor');
    return [root?.scrollTop, root?.scrollLeft, window.scrollX, window.scrollY];
  });

// Opens the find bar from a block of the document and searches a word.
async function find(page: Page, block: Locator, word: string) {
  await block.click();
  await page.keyboard.press('ControlOrMeta+f');
  await findBox(page).fill(word);
  await expect(currentMatch(page)).toHaveCount(1);
}

// Steps through the find bar's matches by a key, the current one in view after each step.
async function expectEachStepShown(page: Page, key: string, steps: number) {
  for (let step = 0; step < steps; step += 1) {
    const before = await page.locator('.de-document-editor__find').innerText();
    await findBox(page).press(key);
    await expect(page.locator('.de-document-editor__find')).not.toHaveText(before);
    await expect.poll(() => outsideBy(page, currentMatch(page))).toBe(0);
  }
}

test.describe('the caret and matches come into view', () => {
  test('DOCE-EDITING-2.12 DOCE-SEARCH-1.2 shows each match the find bar steps to, wrapping around', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const block = content(page).locator('p').filter({ hasText: 'Each requirement names' }).first();
    await find(page, block, 'the');
    const outer = await outerScroll(page);
    await expectEachStepShown(page, 'Enter', 40);
    await expect
      .poll(() => scroller(page).evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Next match' }).first().click();
    await expect.poll(() => outsideBy(page, currentMatch(page))).toBe(0);
    await findBox(page).fill('');
    await findBox(page).fill('the');
    // From the first match back to the last, at the document's end.
    await expectEachStepShown(page, 'Shift+Enter', 3);
    expect(await outerScroll(page)).toEqual(outer);
  });

  test('DOCE-EDITING-2.12 shows each match in the web layout', async ({ lab, page }) => {
    await lab.open('document-editor');
    await page.getByLabel('Web layout').check();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator('.de-document-editor')).toHaveAttribute('data-layout', 'web');
    await find(page, content(page).locator('p').first(), 'the');
    await expectEachStepShown(page, 'Enter', 15);
    await expectEachStepShown(page, 'Shift+Enter', 16);
  });

  test('DOCE-EDITING-2.12 shows the last of thousands of matches on 300 pages', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto('stress-scale.html?size=3&chrome=host');
    // 300 pages take longer to open than a lab's usual wait on a busy machine. A plain function
    // polled: each failed poll of an expectation reads the page's accessibility tree.
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-lab-ready') === 'true',
      null,
      { timeout: 90_000, polling: 100 },
    );
    await waitForLab(page);
    await find(page, content(page).locator('.pm-page-content > p').nth(3), 'river');
    // From the first matches back past the first to the last, on the 300th page, and on again.
    const bar = page.locator('.de-document-editor__find');
    // Counting thousands of matches can outlast the first match's step on a slow machine.
    await expect(bar).toContainText(/\d+ of 4,375/);
    const current = Number(/(\d+) of 4,375/.exec(await bar.innerText())?.[1]);
    expect(current).toBeLessThan(20);
    await expectEachStepShown(page, 'Shift+Enter', current + 1);
    await expect(bar).toContainText('4,374 of 4,375');
    await expectEachStepShown(page, 'Enter', 3);
    await expect(bar).toContainText(/\b2 of 4,375/);
  });

  test("DOCE-EDITING-2.12 DOCE-EDITOR-6.3 scrolls to the element a host's button goes to", async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    const outer = await outerScroll(page);
    await page.getByRole('button', { name: 'Go to Power' }).click();
    await expect(content(page)).toBeFocused();
    await expect
      .poll(async () => {
        const frame = await scroller(page).boundingBox();
        const caret = await caretBox(page);
        if (!frame || !caret) return false;
        return caret.top >= frame.y && caret.bottom <= frame.y + frame.height;
      })
      .toBe(true);
    expect(await scroller(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await outerScroll(page)).toEqual(outer);
  });

  test('DOCE-EDITING-2.12 DOCE-SEARCH-3.1 DOCE-EDITOR-4.2 shows a search result without scrolling the editor or the window', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const pane = page.getByRole('region', { name: 'Navigation' });
    await pane.getByRole('tab', { name: 'Search' }).click();
    await pane.getByRole('searchbox').or(pane.getByRole('textbox')).first().fill('response');
    const result = content(page).locator('[data-search-result="current"]');
    for (const index of [6, 1, 4]) {
      await pane.getByRole('option').nth(index).click();
      await expect(result).toHaveCount(1);
      await expect.poll(() => outsideBy(page, result)).toBe(0);
    }
    expect(await outerScroll(page)).toEqual([0, 0, 0, 0]);
  });

  test('DOCE-EDITOR-4.2 puts back any scroll of the editor root', async ({ lab, page }) => {
    await lab.open('full-editor');
    // Something taller than the root inside it, scrolled into view as a host's element may be.
    await page.evaluate(() => {
      const root = document.querySelector('.de-document-editor');
      if (!root) return;
      const tall = document.createElement('div');
      root.append(tall);
      tall.style.flex = '0 0 4000px';
      tall.scrollIntoView();
    });
    await expect.poll(() => outerScroll(page)).toEqual([0, 0, 0, 0]);
  });

  test('DOCE-OUTLINE-2.1 DOCE-EDITING-2.12 goes to an outline heading without moving the view sideways', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const left = await scroller(page).evaluate((element) => element.scrollLeft);
    await page.getByRole('tab', { name: 'Outline' }).click();
    await page.locator('.ui-outline__link', { hasText: '3.2. Timing responses' }).click();
    const heading = content(page).locator('h2').filter({ hasText: 'Timing responses' });
    await expect.poll(() => outsideBy(page, heading)).toBe(0);
    expect(await scroller(page).evaluate((element) => element.scrollLeft)).toBe(left);
    expect(await outerScroll(page)).toEqual([0, 0, 0, 0]);
  });

  test('DOCE-EDITOR-7.5 DOCE-EDITING-2.12 keeps the caret, a match and a host reveal clear of the banners', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await page.getByLabel('Banner').evaluate((input) => {
      if (!(input instanceof HTMLInputElement))
        throw new TypeError('The banner field is an input.');
      input.click();
    });
    await page.evaluate(() => window.scrollTo(0, 0));
    const banners = page.locator('.de-document-editor__banners');
    await expect(banners).toBeVisible();
    const bannerBottom = async () => {
      const box = await banners.boundingBox();
      return box ? box.y + box.height : 0;
    };
    await content(page).locator('p').nth(30).click();
    for (let press = 0; press < 60; press += 1) {
      await page.keyboard.press('ArrowUp');
      const caret = await caretBox(page);
      if (caret) expect(caret.top).toBeGreaterThanOrEqual(await bannerBottom());
    }
    await find(page, content(page).locator('p').nth(2), 'the');
    for (let step = 0; step < 12; step += 1) {
      await findBox(page).press('Shift+Enter');
      await expect
        .poll(async () => outsideBy(page, currentMatch(page), await bannerBottom()))
        .toBe(0);
    }
    await findBox(page).press('Escape');
    await scroller(page).evaluate((element) => element.scrollTo(0, element.scrollHeight));
    await page.getByRole('button', { name: 'Go to Power' }).click();
    await expect
      .poll(async () => ((await caretBox(page))?.top ?? 0) >= (await bannerBottom()))
      .toBe(true);
  });
});

// Whether the caret shows inside the document's scrolling area.
async function caretInView(page: Page) {
  const frame = await scroller(page).boundingBox();
  const caret = await caretBox(page);
  return Boolean(frame && caret && caret.top >= frame.y && caret.bottom <= frame.y + frame.height);
}

// Switches the lab's document to the web layout, unless it stays on pages.
async function showLayout(page: Page, layout: 'pages' | 'web') {
  if (layout === 'pages') return;
  await page.getByRole('button', { name: 'Web view' }).click();
  await expect(page.locator('.de-document-editor')).toHaveAttribute('data-layout', 'web');
}

test.describe('typed text keeps the caret in view', () => {
  for (const layout of ['pages', 'web'] as const) {
    test(`DOCE-EDITING-2.12 follows typed text that wraps past the bottom edge, ${layout}`, async ({
      lab,
      page,
    }) => {
      await lab.open('document-editor');
      await showLayout(page, layout);
      const block = content(page).locator('p').nth(2);
      // The block's last line rests on the bottom edge of the scrolling area.
      await block.scrollIntoViewIfNeeded();
      const frame = await scroller(page).boundingBox();
      const box = await block.boundingBox();
      if (!frame || !box) throw new Error('No document on screen');
      const below = box.y + box.height - (frame.y + frame.height) + 2;
      await scroller(page).evaluate((element, by) => element.scrollBy(0, by), below);
      const shown = await block.boundingBox();
      if (!shown) throw new Error('No block on screen');
      await page.mouse.click(shown.x + 40, shown.y + shown.height - 8);
      await page.keyboard.press('End');
      const top = await scroller(page).evaluate((element) => element.scrollTop);
      for (let line = 0; line < 5; line += 1) {
        await page.keyboard.type(' typing more words here until the line wraps', { delay: 5 });
        await expect.poll(() => caretInView(page)).toBe(true);
      }
      expect(await scroller(page).evaluate((element) => element.scrollTop)).toBeGreaterThan(top);
      expect(await outerScroll(page)).toEqual([0, 0, 0, 0]);
    });

    test(`DOCE-EDITING-2.12 brings the caret back with a letter or a space typed after scrolling away, ${layout}`, async ({
      lab,
      page,
    }) => {
      await lab.open('document-editor');
      await showLayout(page, layout);
      const heading = content(page).locator('h2').nth(1);
      for (const key of ['x', 'Space']) {
        await heading.scrollIntoViewIfNeeded();
        await heading.click();
        await page.keyboard.press('End');
        await scroller(page).evaluate((element) => element.scrollBy(0, 2500));
        await expect.poll(() => caretInView(page)).toBe(false);
        await page.keyboard.press(key);
        await expect.poll(() => caretInView(page)).toBe(true);
      }
    });
  }
});

// Whether the caret, or a selection's head, shows in the document's scrolling area.
const headShown = (page: Page) =>
  page.evaluate(() => {
    const frame = document
      .querySelector('.de-document-editor__viewport .ui-scroll-region__viewport')
      ?.getBoundingClientRect();
    const selection = document.getSelection();
    if (!frame || !selection?.focusNode) return false;
    const range = document.createRange();
    range.setStart(selection.focusNode, selection.focusOffset);
    const caret = range.getClientRects()[0] ?? range.getBoundingClientRect();
    return caret.top >= frame.top && caret.bottom <= frame.bottom;
  });

// The document's scroll offsets.
const offsets = (page: Page) =>
  scroller(page).evaluate((element) => ({
    top: element.scrollTop,
    left: element.scrollLeft,
    height: element.clientHeight,
    end: element.scrollHeight - element.clientHeight,
  }));

test.describe('paging keys', () => {
  test('DOCE-EDITING-2.13 types at both body edges in a document with headers, footers and notes', async ({
    page,
  }) => {
    await page.goto('regression.html?document=regions-and-footnotes&layout=page');
    await waitForLab(page);
    const bodies = content(page).locator('.pm-page-content');
    await bodies.first().locator('p').first().click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type('Final');
    await expect(bodies.last()).toHaveText(/Final$/);
    await page.keyboard.press('ControlOrMeta+Home');
    await page.keyboard.type('First');
    await expect(bodies.first()).toHaveText(/^First/);
  });

  for (const [documentName, type] of [
    ['oversized-blocks', 'paragraph'],
    ['code-blocks', 'code_block'],
  ] as const) {
    test(`DOCE-PAGINATION-7.11 shows the caret one character past a page break in a ${type}`, async ({
      page,
    }) => {
      await page.goto(`regression.html?document=${documentName}&layout=page`);
      await waitForLab(page);
      const edge = await page.evaluate(
        (kind) => window.regressionLab.caretAtFragment(kind, 'head-end'),
        type,
      );
      if (!edge) throw new Error('No split block');
      await page.keyboard.press('ArrowRight');
      const next = edge.joined + 1;
      await expect
        .poll(() => page.evaluate(() => window.regressionLab.selected()))
        .toEqual([next, next]);
      await expect.poll(() => headShown(page)).toBe(true);
      if (type === 'code_block') {
        // At the start of a continuation, the newline just crossed is absent from both
        // page fragments. Typing must leave that newline in the whole code block.
        const read = () =>
          page.evaluate(
            (pos) => window.regressionLab.textBlocks().find((b) => b.from <= pos && pos <= b.to),
            next,
          );
        const before = await read();
        if (!before) throw new Error('No code at the caret');
        const at = next - before.from;
        expect(before.text[at - 1]).toBe('\n');
        await page.keyboard.type('X');
        expect((await read())?.text).toBe(before.text.slice(0, at) + 'X' + before.text.slice(at));
      }
    });
  }

  test('DOCE-EDITING-2.13 pages the caret down and up by the view, never sideways or the window', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('p').nth(4).click();
    const outer = await outerScroll(page);
    const start = await offsets(page);
    for (const [key, sign] of [
      ['PageDown', 1],
      ['PageDown', 1],
      ['PageDown', 1],
      ['PageUp', -1],
    ] as const) {
      const before = await offsets(page);
      await page.keyboard.press(key);
      await expect.poll(() => headShown(page)).toBe(true);
      const after = await offsets(page);
      expect(Math.abs(after.top - before.top - sign * before.height)).toBeLessThan(40);
      expect(after.left).toBe(start.left);
    }
    expect(await outerScroll(page)).toEqual(outer);
    const selected = () => page.evaluate(() => document.getSelection()?.toString().length ?? 0);
    expect(await selected()).toBe(0);
    await page.keyboard.press('Shift+PageDown');
    await expect.poll(selected).toBeGreaterThan(100);
    await page.keyboard.press('ControlOrMeta+End');
    await expect.poll(async () => (await offsets(page)).top).toBeGreaterThan(start.top + 2000);
    await expect.poll(() => headShown(page)).toBe(true);
    // The first text, after the list of contents, with as much of the document's top as shows it.
    await page.keyboard.press('ControlOrMeta+Home');
    await expect.poll(() => headShown(page)).toBe(true);
    const home = await offsets(page);
    expect(home.top).toBeLessThan(home.height);
    expect((await offsets(page)).left).toBe(start.left);
    expect(await outerScroll(page)).toEqual(outer);
  });

  test('DOCE-EDITING-2.13 scrolls by the paging keys in reading mode', async ({ lab, page }) => {
    await lab.open('document-editor');
    await page.getByLabel('Authoring').uncheck();
    await page.evaluate(() => window.scrollTo(0, 0));
    await content(page).locator('p').nth(3).click();
    const before = await offsets(page);
    await page.keyboard.press('PageDown');
    await expect.poll(async () => (await offsets(page)).top).toBeGreaterThan(before.top + 100);
    await page.keyboard.press('ControlOrMeta+Home');
    await expect.poll(async () => (await offsets(page)).top).toBe(0);
  });
});
