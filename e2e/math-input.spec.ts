import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

const content = (page: Page) => page.locator('.de-document-editor__content');
const mathField = (page: Page) => page.locator('.de-object-editors__field[data-kind="math"]');
const source = (page: Page) => mathField(page).getByRole('textbox', { name: 'LaTeX' });

// Types a new paragraph after the heading, leaving the caret at its end.
async function newParagraph(page: Page, heading: string, value: string) {
  await content(page).locator('h1', { hasText: heading }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type(value);
}

test.describe('math input', () => {
  test.beforeEach(async ({ lab }) => {
    await lab.open('full-editor');
  });

  test('DOCE-OBJECTS-1.8 turns LaTeX between dollars into inline math as it is typed', async ({
    page,
  }) => {
    await newParagraph(page, 'Power', 'Energy is $E = mc^2$ in short');
    const paragraph = content(page).locator('p', { hasText: 'in short' });
    const math = paragraph.locator('.de-math[data-display="inline"]');
    await expect(math).toHaveAttribute('data-state', 'ready');
    await expect(math.locator('math msup')).toHaveCount(1);
    await expect(paragraph).not.toContainText('$');
  });

  test('DOCE-OBJECTS-1.8 writes display math from $$ and Enter in its field, and commits it', async ({
    page,
  }) => {
    await newParagraph(page, 'Power', '$$');
    await page.keyboard.press('Enter');
    await expect(source(page)).toBeFocused();
    await page.keyboard.type(String.raw`\frac{a}{b}`);
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(mathField(page)).toHaveCount(0);
    const display = content(page).locator('.de-math[data-display="display"]', {
      has: page.locator('mfrac'),
    });
    await expect(display).toHaveAttribute('data-state', 'ready');
    await expect(content(page)).toBeFocused();
  });

  test('DOCE-OBJECTS-1.10 numbers each display equation at its line end, as the template formats it', async ({
    page,
  }) => {
    await newParagraph(page, 'Power', '$$');
    await page.keyboard.press('Enter');
    // Keys typed before the field shows are kept off the selected math (DOCE-OBJECTS-1.8), so the
    // field would open empty, and committing it empty deletes the equation.
    await expect(source(page)).toBeFocused();
    await page.keyboard.type('a+b');
    await page.keyboard.press('ControlOrMeta+Enter');
    const displays = content(page).locator('.de-math[data-display="display"]');
    await expect(displays.last()).toHaveAttribute('data-state', 'ready');
    const number = await displays.last().evaluate((element) => {
      const after = getComputedStyle(element, '::after');
      const box = element.getBoundingClientRect();
      return { content: after.content, position: after.position, width: box.width };
    });
    // The engine draws the number it laid the line out with, in the template's format.
    expect(number.content).toMatch(/^"\(Eq\. \d+(\.\d+)*\.\)"/);
    expect(number.position).toBe('absolute');
  });

  test('DOCE-OBJECTS-1.8 edits math in place on a double click, and Escape leaves it', async ({
    page,
  }) => {
    await newParagraph(page, 'Power', 'Gain is $k^2$ now');
    const math = content(page).locator('.de-math[data-display="inline"]');
    // Typeset math is drawn in its provisional reserved box (DOCE-PAGINATION-12.13), wider than it
    // ends up, until the pages' layout places it: the double click waits for its laid-out box.
    await expect(math).toHaveAttribute('data-math-layout', 'laid');
    await math.dblclick();
    await expect(source(page)).toBeFocused();
    await expect(source(page)).toHaveValue('k^2');
    await page.keyboard.type('+1');
    await page.keyboard.press('Escape');
    await expect(mathField(page)).toHaveCount(0);
    await expect(math.locator('math')).not.toContainText('1');
    // Enter commits inline math, and the caret follows it.
    await math.dblclick();
    await source(page).press('End');
    await page.keyboard.type('+1');
    await page.keyboard.press('Enter');
    await expect(mathField(page)).toHaveCount(0);
    await expect(math.locator('math')).toContainText('1');
    await page.keyboard.type(' later');
    await expect(content(page).locator('p', { hasText: 'now' })).toContainText('later now');
  });
});
