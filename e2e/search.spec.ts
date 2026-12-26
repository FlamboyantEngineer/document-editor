import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

declare global {
  interface Window {
    shownQueries?: string[];
  }
}

const content = (page: Page) => page.locator('.de-document-editor__content');
const matches = (page: Page) => content(page).locator('[data-search-match]');

// Selects a word by double-clicking on it, where its text is drawn.
async function selectWord(page: Page, block: Locator, word: string) {
  await block.scrollIntoViewIfNeeded();
  await expect(async () => {
    const at = await block.evaluate((element, wanted) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const offset = node.textContent?.indexOf(wanted) ?? -1;
        if (offset < 0) continue;
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + wanted.length);
        const rect = range.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      }
      return null;
    }, word);
    expect(at).not.toBeNull();
    await page.mouse.dblclick(at?.x ?? 0, at?.y ?? 0);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(word);
  }).toPass();
}

test.describe('find and replace', () => {
  test('DOCE-SEARCH-1.4 DOCE-SEARCH-1.3 undoes typing after a find-bar replacement separately', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    const heading = content(page)
      .locator('h1')
      .filter({ hasText: /Timing|ClockAudit/ });
    const original = 'Timing';
    await expect(heading).toHaveText(original);
    await heading.click();
    await page.keyboard.press('Home');
    await page.keyboard.press('ControlOrMeta+f');
    const find = page
      .getByRole('searchbox', { name: 'Find in document' })
      .or(page.getByRole('textbox', { name: 'Find in document' }));
    await find.fill('Timing');
    await expect(heading.locator('[data-search-match="current"]')).toHaveText('Timing');
    await page.getByRole('textbox', { name: /Replace/ }).fill('ClockAudit');
    // Stay within one history grouping interval regardless of the speed of the test machine.
    await page.clock.setFixedTime(new Date());
    await page.getByRole('button', { name: 'Replace', exact: true }).click();
    const replaced = original.replace('Timing', 'ClockAudit');
    await expect(heading).toHaveText(replaced);
    await find.press('Escape');
    await expect(content(page)).toBeFocused();
    await expect
      .poll(() =>
        heading.evaluate((element) => {
          const selection = window.getSelection();
          if (
            !selection?.isCollapsed ||
            !selection.anchorNode ||
            !element.contains(selection.anchorNode)
          )
            return null;
          const before = document.createRange();
          before.selectNodeContents(element);
          before.setEnd(selection.anchorNode, selection.anchorOffset);
          return before.toString();
        }),
      )
      .toMatch(/ClockAudit$/);
    await page.keyboard.type('!');
    await expect(heading).toHaveText(replaced.replace('ClockAudit', 'ClockAudit!'));
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading).toHaveText(replaced);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(heading).toHaveText(original);
  });

  test('DOCE-SEARCH-2.1 DOCE-SEARCH-1.3 finds, steps through and replaces from the find bar', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page
      .getByRole('searchbox', { name: 'Find in document' })
      .or(page.getByRole('textbox', { name: 'Find in document' }));
    await expect(find).toBeFocused();
    await find.fill('Maintenance');
    await expect.poll(() => matches(page).count()).toBeGreaterThan(1);
    const count = await matches(page).count();
    await expect(content(page).locator('[data-search-match="current"]')).toHaveCount(1);
    await page.keyboard.press('Enter');
    await expect(content(page).locator('[data-search-match="current"]')).toHaveCount(1);
    await page.getByRole('textbox', { name: /Replace/ }).fill('Upkeep');
    await page.getByRole('button', { name: 'Replace all' }).click();
    await expect(matches(page)).toHaveCount(0);
    await expect(content(page).getByText('Upkeep')).toHaveCount(count);
    await find.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(content(page)).toBeFocused();
  });
});

test.describe('find bar and search pane', () => {
  test('DOCE-SEARCH-1.5 DOCE-SEARCH-2.2 DOCE-SEARCH-3.2 keep their own searches and leave focus where the writer is', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const pane = page.getByRole('region', { name: 'Navigation' });
    await pane.getByRole('tab', { name: 'Search' }).click();
    const paneBox = pane.getByRole('searchbox').or(pane.getByRole('textbox')).first();
    await paneBox.fill('Maintenance');
    await expect(pane.getByRole('option').first()).toBeVisible();
    const results = await pane.getByRole('option').count();

    // Mod-F from the toolbar opens the find bar and focuses its box. The toolbar's buttons wait
    // for a caret in the document, so the writer places one first.
    // The toolbar follows the caret a moment later, so Bold is focused once it is enabled, and
    // again should that update take focus back.
    await content(page).locator('p').first().click();
    const bold = page
      .getByRole('toolbar', { name: 'Formatting' })
      .getByRole('button', { name: 'Bold' });
    await expect(bold).toBeEnabled();
    await expect(async () => {
      await bold.focus();
      await expect(bold).toBeFocused({ timeout: 500 });
    }).toPass();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('searchbox', { name: 'Find in document' });
    await expect(find).toBeFocused();
    await find.fill('Power');
    await expect
      .poll(() => content(page).locator('[data-search-match]').count())
      .toBeGreaterThan(0);
    await expect(content(page).locator('[data-search-result]')).toHaveCount(results);
    await expect(paneBox).toHaveValue('Maintenance');

    // Picking a result reveals it without moving the caret or the find bar's current match.
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await pane.getByRole('option').nth(1).click();
    await expect(content(page).locator('[data-search-result="current"]')).toHaveCount(1);
    await expect(content(page).locator('[data-search-match="current"]')).toHaveCount(1);

    // Typing in the document keeps focus there while both searches follow the change.
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.type(' Power');
    await expect(content(page)).toBeFocused();
    await expect(content(page).locator('h1', { hasText: 'Timing Power' })).toHaveCount(1);
    await expect(find).toHaveValue('Power');
    await expect(paneBox).toHaveValue('Maintenance');
  });

  test('DOCE-SEARCH-3.2 searches a query typed as the editor opens and keeps it in the box until the results show', async ({
    page,
  }) => {
    // The lab is not waited for: the pane takes a query before it has the editor's view.
    await page.goto('full-editor.html');
    const pane = page.getByRole('region', { name: 'Navigation' });
    await pane.getByRole('tab', { name: 'Search' }).click();
    const paneBox = pane.getByRole('searchbox').or(pane.getByRole('textbox')).first();
    await paneBox.fill('Maintenance');
    await expect(pane.getByRole('option').first()).toBeVisible();
    await expect(paneBox).toHaveValue('Maintenance');

    // Every frame between a later search and its results shows the query typed, never the one
    // before it.
    await paneBox.evaluate((box: HTMLInputElement) => {
      const shown = [box.value];
      Object.assign(window, { shownQueries: shown });
      const watch = () => {
        if (box.value !== shown.at(-1)) shown.push(box.value);
        requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
    });
    await paneBox.fill('Power');
    await expect(content(page).locator('[data-search-result]').first()).toHaveText('Power');
    await expect(paneBox).toHaveValue('Power');
    expect(await page.evaluate(() => window.shownQueries)).toEqual(['Maintenance', 'Power']);
  });

  test('DOCE-SEARCH-2.2 seeds the find bar with the selection and opens at the replacement with Mod-H', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await selectWord(page, content(page).locator('h1', { hasText: 'Timing' }), 'Timing');
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('searchbox', { name: 'Find in document' });
    await expect(find).toHaveValue('Timing');
    await expect(find).toBeFocused();
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('Control+h');
    await expect(page.getByRole('textbox', { name: /Replace/ })).toBeFocused();
  });

  test('DOCE-SEARCH-2.1 DOCE-SEARCH-2.3 keeps the find keys working for a reader after the bar closes', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await page.getByLabel('Authoring').uncheck();
    await page.evaluate(() => window.scrollTo(0, 0));
    const scroller = page.locator('.de-document-editor__viewport .ui-scroll-region__viewport');
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    // The replace key opens the find bar at its find box, as a reader cannot replace.
    await page.keyboard.press('Control+h');
    const find = page.getByRole('searchbox', { name: 'Find in document' });
    await expect(find).toBeFocused();
    await expect(page.getByRole('textbox', { name: /Replace/ })).toHaveCount(0);
    await find.fill('the');
    await expect(matches(page).first()).toBeAttached();
    const status = page.locator('.de-document-editor__find').getByText(/ of \d+$/);
    const before = await status.textContent();
    await page.keyboard.press('F3');
    await expect(status).not.toHaveText(before ?? '');
    await page.keyboard.press('Shift+F3');
    await expect(status).toHaveText(before ?? '');
    // Closed, focus is back on the document, where the find key opens the bar again.
    await page.keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(scroller).toBeFocused();
    await page.keyboard.press('ControlOrMeta+f');
    await expect(page.getByRole('searchbox', { name: 'Find in document' })).toBeFocused();
  });

  test('DOCE-SEARCH-2.3 DOCE-EDITOR-4.21 closes the find bar by Escape in the document, after the selection toolbar', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await page.getByLabel('Selection toolbar').check();
    await page.evaluate(() => window.scrollTo(0, 0));
    const document = page.getByRole('textbox', { name: 'Sample document' });
    const heading = content(page).locator('h1', { hasText: 'Timing' });
    await heading.click();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('searchbox', { name: 'Find in document' });
    await find.fill('Timing');
    await expect(matches(page).first()).toBeAttached();
    await selectWord(page, heading, 'Timing');
    const toolbar = page.getByRole('toolbar', { name: 'Selection formatting' });
    await expect(toolbar).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(toolbar).toHaveCount(0);
    await expect(find).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(find).toHaveCount(0);
    await expect(matches(page)).toHaveCount(0);
    await expect(document).toBeFocused();
  });

  test('DOCE-SEARCH-2.3 leaves Escape to an open slash menu before closing the find bar', async ({
    lab,
    page,
  }) => {
    await lab.open('document-editor');
    await page.getByLabel('Slash menu').check();
    await page.evaluate(() => window.scrollTo(0, 0));
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('searchbox', { name: 'Find in document' });
    await find.fill('Timing');
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/');
    const menu = page.getByRole('listbox').or(page.getByRole('menu'));
    await expect(menu.first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(find).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(find).toHaveCount(0);
  });
});

test.describe('find bar on a long document', () => {
  test('DOCE-SEARCH-1.8 marks the matches the reader sees as the document scrolls, and counts every one', async ({
    page,
  }) => {
    await page.goto('stress-scale.html?size=2&chrome=host');
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-lab-ready') === 'true',
      null,
      { timeout: 60_000, polling: 100 },
    );
    await content(page).locator('.pm-page-content > p').nth(3).click();
    await page.keyboard.press('ControlOrMeta+f');
    await page.getByRole('searchbox', { name: 'Find in document' }).fill('the');
    const bar = page.locator('.de-document-editor__find');
    // The find bar groups digits by the locale: 6,094.
    await expect(bar).toContainText(/\d+ of \d{1,3}(,\d{3})+/);
    const total = Number(
      /of ([\d,]+)/.exec((await bar.textContent()) ?? '')?.[1]?.replaceAll(',', ''),
    );
    // The marks on screen.
    const shown = () =>
      matches(page).evaluateAll(
        (all) =>
          all.filter((each) => {
            const rect = each.getBoundingClientRect();
            return rect.bottom > 0 && rect.top < window.innerHeight;
          }).length,
      );
    const scroller = page.locator('.de-document-editor__viewport .ui-scroll-region__viewport');
    for (const share of [0.5, 0.95, 0.2]) {
      await scroller.evaluate((element, at) => {
        element.scrollTop = element.scrollHeight * at;
      }, share);
      await expect.poll(shown).toBeGreaterThan(10);
    }
    // Fewer marks are drawn than there are matches; the count is every match.
    expect(await matches(page).count()).toBeLessThan(total);
    await expect(bar).toContainText(`of ${total.toLocaleString('en-US')}`);
  });
});
