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

test.describe('version cases lab', () => {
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
});
