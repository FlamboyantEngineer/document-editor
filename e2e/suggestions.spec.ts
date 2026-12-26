import type { Page } from '@playwright/test';
import { readDrawnLines } from './drawn-lines.js';
import { expect, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const block = (page: Page, text: string) =>
  content(page).locator('.pm-page-content > *', { hasText: text });
const suggestions = (page: Page) => page.getByRole('complementary', { name: 'Suggestions' });

// Clicks a point in the editor and waits until the editor's caret has moved there.
async function clickAt(page: Page, point: { x: number; y: number }) {
  const before = await page.evaluate(() => document.documentElement.dataset.labCaret ?? '');
  await page.mouse.click(point.x, point.y);
  await page.waitForFunction(
    (previous) => (document.documentElement.dataset.labCaret ?? '') !== previous,
    before,
  );
}

// Clicks just after a block's last character, so the caret is at its end.
async function caretAtEnd(page: Page, text: string) {
  const point = await block(page, text).evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) last = node;
    const length = last?.textContent?.length ?? 0;
    const range = document.createRange();
    if (last) range.setStart(last, Math.max(0, length - 1));
    if (last) range.setEnd(last, length);
    const rect = range.getBoundingClientRect();
    return { x: rect.right + 2, y: rect.top + rect.height / 2 };
  });
  await clickAt(page, point);
}

// Clicks just before a text in a block, so the caret is there.
async function caretBefore(page: Page, text: string) {
  const point = await block(page, text).evaluate((element, value) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(value) ?? -1;
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };
    }
    return { x: 0, y: 0 };
  }, text);
  await clickAt(page, point);
}

test.describe('suggestions lab', () => {
  test('DOCE-SUGGESTIONS-3.1 keeps typing and deleting as suggestions by the writer', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretAtEnd(page, 'within one second');
    await page.keyboard.type(' at most');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(content(page).locator('ins[data-au="Writer"]')).toHaveText(' at mo');
    await page.getByLabel('Reviewer').check();
    await caretAtEnd(page, 'Reports go');
    for (const _ of 'log.') await page.keyboard.press('Backspace');
    await expect(block(page, 'Reports go').locator('del[data-au="Reviewer"]')).toHaveText('log.');
    await expect(block(page, 'Reports go')).toHaveText(
      'Reports go to the operator console and to the log.',
    );
    await expect(suggestions(page).getByRole('listitem')).toHaveCount(3);
  });

  test('DOCE-EDITING-6.6 suggests a typed list mark as the text typed', async ({ lab, page }) => {
    await lab.open('suggestions');
    await caretAtEnd(page, 'within one second');
    await page.keyboard.press('Enter');
    await page.keyboard.type('- next -- step');
    await expect(content(page).locator('ul')).toHaveCount(0);
    await expect(block(page, 'next')).toHaveText('- next \u2014 step');
    await expect(block(page, 'next').locator('ins[data-au="Writer"]').first()).toHaveText(
      /^- next/,
    );
  });

  test('DOCE-SUGGESTIONS-3.2 suggests a split paragraph as its two halves', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretBefore(page, ' and to the log.');
    await page.keyboard.press('Enter');
    // The paragraph splits for real, its text shown once: the block after the break records it.
    const breaks = content(page).locator('[data-suggestion-break-change]');
    await expect(breaks).toHaveCount(1);
    await expect(breaks).toHaveAttribute('data-suggestion-break-change', 'insert');
    await expect(breaks).toHaveText(' and to the log.');
    // The block before the break ends in the break's sign, underlined as an insertion.
    const sign = block(page, 'Reports go').locator('.de-suggested-break');
    await expect(sign).toHaveText('¶');
    await expect(sign).toHaveAttribute('data-suggestion-break-sign', 'insert');
    await expect(block(page, 'Reports go')).toHaveText('Reports go to the operator console¶');
    await expect(content(page).locator('[data-suggestion-split-kind]')).toHaveCount(0);
    await suggestions(page)
      .getByRole('listitem')
      .filter({ hasText: 'Writer' })
      .getByRole('button', { name: 'Accept', exact: true })
      .click();
    await expect(breaks).toHaveCount(0);
    await expect(block(page, 'and to the log.')).toHaveText(' and to the log.');
  });

  test('DOCE-SUGGESTIONS-1.12 suggests pasted paragraphs as a break, the text after them shown once', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretBefore(page, ' and to the log.');
    await content(page).evaluate((element) => {
      const data = new DataTransfer();
      data.setData('text/html', '<p>first pasted</p><p>second pasted</p>');
      const target = element.querySelector('[contenteditable="true"]') ?? element;
      target.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    });
    // The paragraph splits where the paste goes; nothing is struck or shown twice.
    const breaks = content(page).locator('[data-suggestion-break-change]');
    await expect(breaks).toHaveCount(1);
    await expect(breaks).toHaveText('second pasted and to the log.');
    await expect(block(page, 'Reports go')).toHaveText(
      'Reports go to the operator consolefirst pasted¶',
    );
    await expect(content(page).locator('[data-suggestion-split-kind]')).toHaveCount(0);
    await expect(content(page)).not.toContainText('Reports go to the operator console and');
    await suggestions(page)
      .getByRole('listitem')
      .filter({ hasText: 'Writer' })
      .getByRole('button', { name: 'Reject', exact: true })
      .click();
    await expect(breaks).toHaveCount(0);
    await expect(block(page, 'Reports go')).toHaveText(
      'Reports go to the operator console and to the log.',
    );
  });

  test('DOCE-SUGGESTIONS-1.4 DOCE-PAGINATION-11.11 draws a break’s sign on the lines the engine laid out', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretBefore(page, ' and to the log.');
    await page.keyboard.press('Enter');
    const sign = block(page, 'Reports go').locator('.de-suggested-break');
    await expect(sign).toHaveText('¶');
    // The block's drawn lines, its sign among them, are the lines the engine computed with it.
    await expect
      .poll(async () => {
        const at = await sign.evaluate((element) => {
          const forced = element.closest('.de-forced-lines');
          return {
            page: [...document.querySelectorAll('.pm-page')].findIndex((each) =>
              each.contains(element),
            ),
            elementId: forced?.getAttribute('data-id') ?? '',
            part: Number(forced?.getAttribute('data-split-part-index') ?? 0),
            computed: Number(forced?.getAttribute('data-lines') ?? 0),
          };
        });
        const [drawn] = await readDrawnLines(page, [at]);
        return { drawn: drawn?.length, computed: at.computed };
      })
      .toEqual({ drawn: 1, computed: 1 });
  });

  test('DOCE-SUGGESTIONS-3.2 rejects a split paragraph back into one', async ({ lab, page }) => {
    await lab.open('suggestions');
    await caretBefore(page, ' and to the log.');
    await page.keyboard.press('Enter');
    const breaks = content(page).locator('[data-suggestion-break-change]');
    await expect(breaks).toHaveCount(1);
    await suggestions(page)
      .getByRole('listitem')
      .filter({ hasText: 'Writer' })
      .getByRole('button', { name: 'Reject', exact: true })
      .click();
    await expect(breaks).toHaveCount(0);
    await expect(block(page, 'and to the log.')).toHaveText(
      'Reports go to the operator console and to the log.',
    );
  });

  test('DOCE-SUGGESTIONS-3.5 DOCE-SUGGESTIONS-1.9 suggests joining paragraphs with Backspace, joined once accepted', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretBefore(page, 'Reports go');
    await page.keyboard.press('Backspace');
    // The paragraphs stay as they are, each word shown once: the second records the break taken
    // away.
    const breaks = content(page).locator('[data-suggestion-break-change]');
    await expect(breaks).toHaveCount(1);
    await expect(breaks).toHaveAttribute('data-suggestion-break-change', 'delete');
    await expect(breaks).toHaveText('Reports go to the operator console and to the log.');
    await expect(
      block(page, 'of detecting it.').locator(
        '.de-suggested-break[data-suggestion-break-sign="delete"]',
      ),
    ).toHaveText('¶');
    await expect(content(page).locator('[data-suggestion-split-kind]')).toHaveCount(0);
    await page.keyboard.type(' ');
    const writer = suggestions(page).getByRole('listitem').filter({ hasText: 'Writer' });
    await writer.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(breaks).toHaveCount(0);
    await expect(content(page).locator('.de-suggested-break')).toHaveCount(0);
    await expect(block(page, 'Reports go')).toHaveText(
      'The system shall report each fault within one second of detecting it. Reports go to the operator console and to the log.',
    );
  });

  test('DOCE-SUGGESTIONS-3.5 DOCE-SUGGESTIONS-1.9 rejects a suggested join back into the paragraphs', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretAtEnd(page, 'within one second');
    await page.keyboard.press('Delete');
    const breaks = content(page).locator('[data-suggestion-break-change="delete"]');
    await expect(breaks).toHaveCount(1);
    await suggestions(page)
      .getByRole('listitem')
      .filter({ hasText: 'Writer' })
      .getByRole('button', { name: 'Reject', exact: true })
      .click();
    await expect(breaks).toHaveCount(0);
    await expect(block(page, 'Reports go')).toHaveText(
      'Reports go to the operator console and to the log.',
    );
    await expect(block(page, 'within one second')).toHaveText(
      'The system shall report each fault within one second of detecting it.',
    );
  });

  test('DOCE-SUGGESTIONS-3.6 suggests deleting across an equation and a code block, struck as deleted', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    // Selected backwards, so the selection's start moves as the caret helper waits for.
    await caretBefore(page, 'ends here');
    await page.keyboard.down('Shift');
    await caretBefore(page, 'notes come');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Delete');
    // The equation and the code block are suggested deleted whole; the paragraphs keep their
    // places, their words struck, and the last records the break taken away.
    const kinds = content(page).locator('[data-suggestion-split-kind]');
    const breaks = content(page).locator('[data-suggestion-break-change="delete"]');
    await expect(kinds).toHaveCount(2);
    // With no text block before the break, its sign starts the block after it.
    await expect(breaks).toHaveText('¶The scope ends here.');
    await expect(breaks.locator('.de-suggested-break')).toHaveAttribute(
      'data-suggestion-break-sign',
      'delete',
    );
    await expect(breaks.locator('del')).toHaveText('The scope ');
    // The code is struck, and the formula drawn in the deletion's color beside a bar as tall as
    // its line.
    const code = content(page).locator('[data-suggestion-split-kind="deletion"] pre > code');
    await expect(code).toHaveCSS('text-decoration-line', 'line-through');
    const equation = content(page).locator('.de-math[data-suggestion-split-kind="deletion"]');
    await expect(equation.locator('.de-math__drawing')).toHaveCSS('color', 'rgb(164, 14, 38)');
    const bar = await equation.evaluate((element) => {
      const style = getComputedStyle(element, '::before');
      return {
        height: Number.parseFloat(style.height),
        box: element.getBoundingClientRect().height,
      };
    });
    expect(bar.height).toBeGreaterThan(bar.box);
    const writer = suggestions(page).getByRole('listitem').filter({ hasText: 'Writer' });
    await writer.getByRole('button', { name: 'Reject', exact: true }).click();
    await expect(kinds).toHaveCount(0);
    await expect(breaks).toHaveCount(0);
    await expect(content(page).locator('.de-math')).toHaveCount(1);
    // The caret is moved away first: the rejection may leave it where the next selection starts.
    await caretAtEnd(page, 'within one second');
    // Selected backwards, so the selection's start moves as the caret helper waits for.
    await caretBefore(page, 'ends here');
    await page.keyboard.down('Shift');
    await caretBefore(page, 'notes come');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Delete');
    await expect(kinds).toHaveCount(2);
    await writer.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(kinds).toHaveCount(0);
    await expect(breaks).toHaveCount(0);
    await expect(content(page).locator('.de-math, pre')).toHaveCount(0);
    await expect(block(page, 'Closing')).toHaveText('Closing ends here.');
  });

  test('DOCE-SUGGESTIONS-1.16 suggests typing and deleting in code in place, rejected back', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    const code = content(page).locator('pre > code');
    await caretBefore(page, '(fault)');
    await page.keyboard.type('ZZ');
    await expect(code.locator('ins')).toHaveText('ZZ');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(code.locator('del')).toHaveText('t');
    await expect(code).toHaveText('reportZZ(fault);');
    const writer = suggestions(page).getByRole('listitem').filter({ hasText: 'Writer' });
    await expect(writer).toHaveCount(2);
    await suggestions(page).getByRole('button', { name: 'Reject all' }).click();
    await expect(code).toHaveText('report(fault);');
    await expect(code.locator('ins, del')).toHaveCount(0);
  });

  test('DOCE-SUGGESTIONS-3.3 accepts and rejects suggestions from the list', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await caretAtEnd(page, 'within one second');
    await page.keyboard.type(' Always.');
    await expect(suggestions(page).getByRole('listitem')).toHaveCount(2);
    await suggestions(page)
      .getByRole('listitem')
      .filter({ hasText: 'Reviewer' })
      .getByRole('button', { name: 'Reject' })
      .click();
    await expect(block(page, 'The log keeps')).toHaveText(
      'The log keeps every report for ninety days.',
    );
    await suggestions(page).getByRole('button', { name: 'Accept all' }).click();
    await expect(suggestions(page).getByText('No suggestions.')).toBeVisible();
    await expect(block(page, 'within one second')).toHaveText(
      'The system shall report each fault within one second of detecting it. Always.',
    );
    await expect(content(page).locator('ins, del')).toHaveCount(0);
  });

  test('DOCE-SUGGESTIONS-3.4 lets a suggesting writer withdraw only their own suggestion', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    const menuItem = (name: string) =>
      page.getByRole('menu').last().getByRole('menuitem', { name });
    await caretAtEnd(page, 'within one second');
    await page.keyboard.type(' Always.');
    await page.keyboard.press('Shift+F10');
    await expect(menuItem('Reject suggestion')).toBeVisible();
    await expect(menuItem('Accept suggestion')).toHaveCount(0);
    await menuItem('Reject suggestion').click();
    await expect(block(page, 'within one second')).toHaveText(
      'The system shall report each fault within one second of detecting it.',
    );
    const box = await content(page).locator('ins[data-au="Reviewer"]').boundingBox();
    if (!box) throw new Error('No suggestion by the reviewer');
    await clickAt(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await page.keyboard.press('Shift+F10');
    await expect(menuItem('Cut')).toBeVisible();
    await expect(menuItem('Reject suggestion')).toHaveCount(0);
  });

  test('DOCE-SUGGESTIONS-4.5 suggests bolding text and restores it when rejected', async ({
    lab,
    page,
  }) => {
    await lab.open('suggestions');
    await page.getByRole('textbox', { name: 'Sample document' }).focus();
    await caretBefore(page, 'operator');
    await page.keyboard.down('Shift');
    for (const _ of 'operator') await page.keyboard.press('ArrowRight');
    await page.keyboard.up('Shift');
    await page.keyboard.press('ControlOrMeta+b');
    const changed = content(page).locator('[data-format-change]');
    await expect(changed).toHaveText('operator');
    await expect(changed.locator('strong')).toHaveCount(0);
    await expect(block(page, 'Reports go').locator('strong')).toHaveText('operator');
    const item = suggestions(page).getByRole('listitem').filter({ hasText: 'changed formatting' });
    await item.getByRole('button', { name: 'Reject' }).click();
    await expect(block(page, 'Reports go').locator('strong, [data-format-change]')).toHaveCount(0);
  });

  test('DOCE-CONTENTS-1.1 lists a heading as it reads while suggesting', async ({ lab, page }) => {
    await lab.open('suggestions');
    const heading = content(page).locator('h1', { hasText: 'Scope' });
    const box = await heading.evaluate((element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = range.getBoundingClientRect();
      return { x: rect.right + 2, y: rect.top + rect.height / 2 };
    });
    await clickAt(page, box);
    for (const _ of 'Scope') await page.keyboard.press('Backspace');
    await page.keyboard.type('Purpose');
    await expect(heading.locator('del[data-au="Writer"]')).toHaveText('Scope');
    const entry = content(page).locator('.de-contents__entry .de-contents__text');
    await expect(entry).toHaveText('Purpose');
  });
});
