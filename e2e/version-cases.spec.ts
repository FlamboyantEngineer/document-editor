import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

declare global {
  interface Window {
    held: Held;
  }
}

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
    const { held } = window;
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

  test('DOCE-VERSIONS-1.8 DOCE-VERSIONS-1.13 counts an edited caption, a moved row and a deleted code block once each', async ({
    page,
  }) => {
    await openCase(page, 'counted-once');
    await expect(page.getByLabel('Changes')).toHaveText(
      /^3 changes: insertion 0, deletion 1, modification 1, formatting 0, move 1$/,
    );
    // The caption is one block edited, not one deleted and another inserted.
    const caption = content(page).locator('[data-diff-change="modification"]', {
      hasText: 'Fruit we grow',
    });
    await expect(caption.locator('[data-diff-change="insertion"]')).toHaveText(/we grow, by color/);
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
    // One bar beside the whole block; its empty caption is turned off, so no band shows above it.
    await expect(deleted).toHaveAttribute('data-diff-change', 'deletion');
    await expect(deleted.locator('[data-diff-change]')).toHaveCount(0);
    await expect(deleted.locator('pre')).toHaveAttribute('data-caption-enabled', 'false');
    const box = await deleted.evaluate((element) => ({
      bar: getComputedStyle(element, '::after').content,
      band: element.querySelector('.doc-caption-line')?.getBoundingClientRect().height,
    }));
    expect(box).toEqual({ bar: '""', band: 0 });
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

  for (const layout of ['pages', 'web'] as const) {
    const query = layout === 'web' ? '&layout=web' : '';

    test(`DOCE-VERSIONS-2.1 marks objects in a line whole, as words, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'objects', query);
      // The equation whose text changed, the picture and the mention, each outlined, no bar.
      const changed = content(page).locator('[data-diff-object="modification"]');
      await expect(changed).toHaveCount(3);
      const drawn = await changed.evaluateAll((elements) =>
        elements.map((element) => [
          element.closest('[data-id]')?.getAttribute('data-id'),
          element.getAttribute('data-diff-line'),
          getComputedStyle(element).outlineStyle,
          getComputedStyle(element, '::after').content,
        ]),
      );
      expect(drawn).toEqual([
        ['b0000011', 'modification', 'solid', 'none'],
        ['b0000012', 'modification', 'solid', 'none'],
        ['b0000013', 'modification', 'solid', 'none'],
      ]);
      // No word inside the equation is marked.
      await expect(content(page).locator('.de-math [data-diff-change]')).toHaveCount(0);
      // What each was is struck just before it: the equation's older text, the older objects.
      const before = await changed.evaluateAll((elements) =>
        elements.map((element) => {
          // The last deleted run before the object, in the order the block draws them.
          const runs = [...(element.closest('[data-id]')?.querySelectorAll('del') ?? [])];
          const previous = runs
            .filter(
              (run) => run.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING,
            )
            .at(-1);
          const object = previous?.querySelector('img, [data-mention-user-id]');
          return [
            previous?.textContent?.trim(),
            previous?.getAttribute('data-diff-object') ?? null,
            object ? 'object' : null,
          ];
        }),
      );
      expect(before).toEqual([
        ['x^2', null, null],
        ['', 'deletion', 'object'],
        ['@Grace', 'deletion', 'object'],
      ]);
      const added = content(page).locator('[data-id="b0000014"] img');
      await expect(added).toHaveAttribute('data-diff-change', 'insertion');
    });

    test(`DOCE-VERSIONS-2.1 marks a deleted footnote marker by its number, a new one as inserted text, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'markers', query);
      const deleted = content(page).locator('del[data-diff-footnote]');
      await expect(deleted).toHaveCount(1);
      await expect(deleted).toHaveAttribute('data-diff-footnote-number', '2');
      await expect(deleted).toHaveAttribute('title', 'Note two is deleted.');
      expect(
        await deleted.evaluate((element) => getComputedStyle(element, '::before').content),
      ).toBe('"2"');
      // The new marker is the second footnote now: its number reads as inserted text, no bar.
      const added = content(page)
        .locator('[data-id="b0000044"] [data-diff-change="insertion"]')
        .filter({ hasText: /^2$/ });
      await expect(added).toHaveCount(1);
      expect(await added.evaluate((element) => getComputedStyle(element, '::after').content)).toBe(
        'none',
      );
    });

    test(`DOCE-VERSIONS-1.6 draws text a suggestion deletes once, with suggestions accepted, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'suggested', query);
      const block = content(page).locator('[data-id="b0000051"]');
      await expect(block).toHaveAttribute('data-diff-change', 'modification');
      // The struck suggestion stands for the deleted "one": it is not drawn again beside it.
      const text = await block.innerText();
      expect(text.match(/one/g)).toHaveLength(1);
      await expect(block.locator('del[data-diff-change="deletion"]')).toHaveCount(0);
      await expect(block.locator('[data-diff-line]').first()).toBeAttached();
    });

    test(`DOCE-VERSIONS-1.3 shows a cell merged away struck inside the cell that took its place, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'merged', query);
      const wide = content(page).locator('td', { hasText: 'Overheat and more' });
      const deleted = wide.locator('[data-diff-deleted-block]');
      await expect(deleted).toHaveText('Twenty five');
      expect(
        await deleted.evaluate((element) => getComputedStyle(element).textDecorationLine),
      ).toContain('line-through');
      // The row keeps the one cell, and the struck text sits inside the table.
      await expect(content(page).locator('tr', { hasText: 'Overheat' }).locator('td')).toHaveCount(
        1,
      );
      const inside = await content(page)
        .locator('table')
        .first()
        .evaluate((table, text) => {
          const box = table.getBoundingClientRect();
          const struck = [...table.querySelectorAll('[data-diff-deleted-block]')].find(
            (element) => element.textContent === text,
          );
          const at = struck?.getBoundingClientRect();
          return Boolean(at && at.left >= box.left && at.right <= box.right);
        }, 'Twenty five');
      expect(inside).toBe(true);
    });

    test(`DOCE-VERSIONS-2.1 DOCE-VERSIONS-2.7 marks figures on the picture, and deleted ones unnumbered, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'figures', query);
      const figure = (id: string) => content(page).locator(`figure[data-id="${id}"]`);
      await expect(figure('b0000024')).toHaveAttribute('data-diff-object', 'modification');
      await expect(figure('b0000025')).toHaveAttribute('data-diff-object', 'insertion');
      // A caption edit marks the caption's words, not the picture.
      await expect(figure('b0000021')).not.toHaveAttribute('data-diff-object');
      const deleted = content(page).locator('figure[data-diff-deleted-block]');
      await expect(deleted).toHaveAttribute('data-diff-object', 'deletion');
      for (const each of [figure('b0000024'), figure('b0000025'), deleted]) {
        const frame = each.locator('.doc-figure-image');
        expect(await frame.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe(
          'solid',
        );
      }
      // The deleted figure moves no counter and shows no number.
      expect(await deleted.evaluate((element) => getComputedStyle(element).counterIncrement)).toBe(
        'none',
      );
      const caption = deleted.locator('.doc-figure-caption-line');
      expect(
        await caption.evaluate((element) => getComputedStyle(element, '::before').content),
      ).toBe('none');
    });
  }

  test('DOCE-VERSIONS-2.1 DOCE-VERSIONS-2.4 draws rules, page breaks and equation blocks whole on the pages', async ({
    page,
  }) => {
    await openCase(page, 'breaks');
    // A deleted rule in the deletions' color, its bar over its spacing.
    const rule = content(page).locator('hr[data-diff-deleted-block]');
    await expect(rule).toHaveAttribute('data-diff-object', 'deletion');
    const ruleDrawn = await rule.evaluate((element) => {
      const bar = getComputedStyle(element, '::after');
      return {
        color: getComputedStyle(element).backgroundColor,
        bar: Number.parseFloat(bar.height) > element.getBoundingClientRect().height,
      };
    });
    expect(ruleDrawn).toEqual({ color: 'rgb(221, 0, 0)', bar: true });
    // A new page break keeps its label on one line, in the insertions' color.
    const pageBreak = content(page).locator('hr[data-page-break]');
    await expect(pageBreak).toHaveAttribute('data-diff-object', 'insertion');
    const label = await pageBreak.evaluate((element) => {
      const after = getComputedStyle(element, '::after');
      return { height: after.height, color: after.color };
    });
    expect(label).toEqual({ height: '16px', color: 'rgb(0, 221, 0)' });
    // Its bar is the label's height, in the column of the other bars.
    const barOf = (selector: string) =>
      content(page)
        .locator(selector)
        .first()
        .evaluate((element) => {
          const bar = getComputedStyle(element, '::before');
          return {
            height: bar.height,
            left: element.getBoundingClientRect().left + Number.parseFloat(bar.left),
            color: bar.backgroundColor,
          };
        });
    const breakBar = await barOf('hr[data-page-break]');
    expect(breakBar).toMatchObject({ height: '16px', color: 'rgb(0, 221, 0)' });
    // Its line, drawn as its border's image, is in the insertions' color too.
    const breakLine = await pageBreak.evaluate(
      (element) => getComputedStyle(element).borderImageSource,
    );
    expect(breakLine).toBe('linear-gradient(rgb(0, 221, 0), rgb(0, 221, 0))');
    const ruleBar = await rule.evaluate(
      (element) =>
        element.getBoundingClientRect().left +
        Number.parseFloat(getComputedStyle(element, '::after').left),
    );
    expect(Math.abs(breakBar.left - ruleBar)).toBeLessThan(1);
    // A deleted equation is typeset and centered in the column, as a kept one is.
    const equation = content(page).locator('.de-math[data-diff-deleted-block]');
    await expect(equation).toHaveAttribute('data-diff-object', 'deletion');
    const centered = await equation.evaluate((element) => {
      const column = element.closest('.pm-page-content')?.getBoundingClientRect();
      const drawing = element
        .querySelector(':scope > .de-math__drawing, :scope > math')
        ?.getBoundingClientRect();
      if (!column || !drawing) return null;
      return Math.abs(drawing.left + drawing.width / 2 - (column.left + column.width / 2));
    });
    expect(centered).not.toBeNull();
    expect(centered ?? 99).toBeLessThan(2);
  });

  test('DOCE-VERSIONS-3.2 draws a changed object as bars with its bar alone, never outlined', async ({
    page,
  }) => {
    await openCase(page, 'figures', '&display=bars');
    const figure = content(page).locator('figure[data-id="b0000024"]');
    await expect(figure).toHaveAttribute('data-diff-change', 'modification');
    await expect(figure).not.toHaveAttribute('data-diff-object');
    const frame = figure.locator('.doc-figure-image');
    expect(await frame.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('none');
    // A page break takes its bar, its line and label as they are.
    await openCase(page, 'breaks', '&display=bars');
    const pageBreak = content(page).locator('hr[data-page-break]');
    await expect(pageBreak).toHaveAttribute('data-diff-change', 'insertion');
    const drawn = await pageBreak.evaluate((element) => ({
      bar: getComputedStyle(element, '::before').height,
      label: getComputedStyle(element, '::after').color,
    }));
    expect(drawn).toEqual({ bar: '16px', label: 'rgb(148, 163, 184)' });
  });

  test('DOCE-VERSIONS-2.4 draws no bar for a changed page break in the web layout', async ({
    page,
  }) => {
    await openCase(page, 'breaks', '&layout=web');
    const pageBreak = content(page).locator('hr[data-page-break]');
    await expect(pageBreak).toHaveAttribute('data-diff-change', 'insertion');
    // Its line stays a line across the page, in the change's color as in markup, and no bar is
    // drawn beside it.
    const line = await pageBreak.evaluate((element) => {
      const before = getComputedStyle(element, '::before');
      return {
        height: before.height,
        color: before.backgroundColor,
        image: before.backgroundImage,
      };
    });
    expect(line).toEqual({ height: '1px', color: 'rgb(0, 221, 0)', image: 'none' });
  });

  for (const layout of ['page', 'web'] as const) {
    const query = layout === 'web' ? '&layout=web' : '';
    const paragraph = (page: Page, text: string) =>
      content(page).locator('p:not([data-diff-deleted-block])', { hasText: text }).first();
    test(`DOCE-VERSIONS-2.7 moves no counter with a deleted captioned code block, in the ${layout}`, async ({
      page,
    }) => {
      await openCase(page, 'counted-once', query);
      const deleted = content(page).locator('.doc-code-figure[data-diff-deleted-block]');
      await expect(deleted).toHaveCount(1);
      const counted = await deleted.evaluate((holder) =>
        [holder, ...holder.querySelectorAll('*')].flatMap((element) => {
          const increment = getComputedStyle(element).counterIncrement;
          return increment === 'none' ? [] : [increment];
        }),
      );
      expect(counted).toEqual([]);
    });

    // The document's text blocks, as the reader sees them, without what shows deleted.
    const texts = (page: Page) =>
      content(page)
        .locator('p:not([data-diff-deleted-block])')
        .evaluateAll((all) =>
          all.map((each) => {
            const copy = each.cloneNode(true);
            if (!(copy instanceof HTMLElement))
              throw new TypeError('A copy of an element is an element.');
            for (const deleted of copy.querySelectorAll('del, .ProseMirror-widget'))
              deleted.remove();
            return copy.textContent;
          }),
        );

    test(`DOCE-VERSIONS-3.3 keeps End and Home to the line beside deleted words (${layout})`, async ({
      page,
    }) => {
      await openCase(page, 'words-at-ends', query);
      // A click past the end of a line that ends in deleted words, then End: the caret stays.
      const end = paragraph(page, 'This paragraph lost');
      const box = await end.boundingBox();
      if (!box) throw new Error('no paragraph');
      await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
      await page.keyboard.press('End');
      await page.keyboard.type('X');
      await expect.poll(() => texts(page)).toContain('This paragraph lost the wordsX');
      await page.keyboard.press('Home');
      await page.keyboard.type('Y');
      await expect.poll(() => texts(page)).toContain('YThis paragraph lost the wordsX');
      // Home where words were deleted at the start, then End.
      const start = paragraph(page, 'the rest of this');
      await start.click();
      await page.keyboard.press('Home');
      await page.keyboard.type('Z');
      await expect.poll(() => texts(page)).toContain('Zthe rest of this paragraph stays.');
      await page.keyboard.press('End');
      await page.keyboard.type('W');
      await expect.poll(() => texts(page)).toContain('Zthe rest of this paragraph stays.W');
      expect(await texts(page)).toContain('The last paragraph stays.');
    });

    test(`DOCE-VERSIONS-3.3 puts the caret beside a deleted block pressed, never selecting across it (${layout})`, async ({
      page,
    }) => {
      await openCase(page, 'lists', query);
      const deleted = content(page).locator('[data-diff-deleted-block]', {
        hasText: 'Second item is deleted',
      });
      const box = await deleted.first().boundingBox();
      if (!box) throw new Error('no deleted block');
      // Its upper half: the end of the item before it.
      await page.mouse.click(box.x + 20, box.y + 2);
      await page.keyboard.type('Q');
      await expect.poll(() => texts(page)).toContain('First item staysQ');
      // Its lower half: the start of the item after it.
      await page.mouse.click(box.x + 20, box.y + box.height - 2);
      await page.keyboard.type('R');
      await expect.poll(() => texts(page)).toContain('RThird item was edited');
      // Two and three presses select nothing.
      await deleted.first().click({ clickCount: 3 });
      expect(await page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true);
      await deleted.first().dblclick();
      expect(await page.evaluate(() => document.getSelection()?.isCollapsed)).toBe(true);
      await expect(deleted).toHaveCount(1);
      await expect(deleted.first()).toHaveText('Second item is deleted');
    });
  }
});
