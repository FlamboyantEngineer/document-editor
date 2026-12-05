import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

declare global {
  interface Window {
    prevented: boolean[];
  }
}

const content = (page: Page) => page.locator('.de-document-editor__content');

// The middle of the first occurrence of a word in the document, scrolled into view.
async function wordAt(page: Page, word: string) {
  const point = await content(page).evaluate(async (element, text) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent?.indexOf(text) ?? -1;
      if (at < 0) continue;
      node.parentElement?.scrollIntoView({ block: 'center' });
      await new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      });
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  }, word);
  if (!point) throw new Error(`No word ${word}`);
  return point;
}

// A word of each kind of place the keys must reach: a list item, a table cell, a quote and a
// footnote's text.
const SURFACES = [
  { surface: 'a list item', word: 'Plain' },
  { surface: 'a table cell', word: 'Rainfall' },
  { surface: 'a quote', word: 'Quoted' },
  { surface: 'a footnote', word: 'Measured' },
] as const;

for (const layout of ['page', 'web'] as const) {
  for (const { surface, word } of SURFACES) {
    test(`DOCE-EDITOR-6.2 runs the shortcut table's keys in ${surface} in the ${layout} layout`, async ({
      lab,
      page,
    }) => {
      void lab;
      await page.goto(`regression.html?document=footnotes-in-structures&layout=${layout}`);
      await waitForLab(page);
      const point = await wordAt(page, word);
      await page.mouse.dblclick(point.x, point.y);
      await expect
        .poll(() => page.evaluate(() => document.getSelection()?.toString().trim()))
        // A footnote's number right after the word is selected with it.
        .toMatch(new RegExp(`^${word}`));
      const bold = content(page).locator('strong', { hasText: word });
      await page.keyboard.press('ControlOrMeta+b');
      await expect(bold).toHaveCount(1);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(bold).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect(bold).toHaveCount(1);
    });
  }
}

// AltGr characters whose physical key the shortcut table binds with Ctrl+Alt: the comment, the
// script dialog, math, the display math dialog and the code block.
const ALT_GRAPH_CHARACTERS = [
  { text: 'µ', code: 'KeyM', keyCode: 77 },
  { text: 'ś', code: 'KeyS', keyCode: 83 },
  { text: 'ł', code: 'KeyL', keyCode: 76 },
  { text: 'Ł', code: 'KeyL', keyCode: 76, shift: true },
  { text: 'ć', code: 'KeyC', keyCode: 67 },
] as const;

test('DOCE-EDITOR-6.34 leaves AltGr characters to the browser and runs no shortcut', async ({
  lab,
  page,
}) => {
  await lab.open('full-editor');
  await content(page).locator('p', { hasText: 'Each requirement names' }).first().click();
  const before = await content(page).evaluate((element) => element.innerHTML);
  await page.evaluate(() => {
    const prevented: boolean[] = [];
    Object.assign(window, { prevented });
    document.addEventListener('keydown', (event) => prevented.push(event.defaultPrevented));
  });
  // As Windows sends AltGr: Ctrl and Alt held, the layout's character in the key.
  const session = await page.context().newCDPSession(page);
  for (const { text, code, keyCode, ...rest } of ALT_GRAPH_CHARACTERS) {
    const modifiers = 1 | 2 | ('shift' in rest ? 8 : 0);
    const key = { modifiers, key: text, code, windowsVirtualKeyCode: keyCode };
    await session.send('Input.dispatchKeyEvent', { type: 'keyDown', text, ...key });
    await session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  }
  // The browser got every key to type, and nothing opened or changed the document.
  await expect
    .poll(() => page.evaluate(() => window.prevented))
    .toEqual(ALT_GRAPH_CHARACTERS.map(() => false));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: /comment/i })).toHaveCount(0);
  expect(await content(page).evaluate((element) => element.innerHTML)).toBe(before);
  await expect(page.locator(':focus')).toHaveClass(/ProseMirror/);
});
