import type { Page } from '@playwright/test';
import { expect, test, waitForLab } from './fixtures.js';

// Relative sizes and caption fallbacks drawn as the text layout engine resolves them (specs/
// TEMPLATES.md DOCE-TEMPLATES-5.2, specs/PAGINATION.md DOCE-PAGINATION-9.2): with a 150%
// paragraph at 1.5, the paragraph is 18px at a line height of 27px, an unset heading 1 is 2em of it, 36px,
// and unset table, figure and code captions take the paragraph's font at its line height.

async function open(page: Page) {
  await page.goto('regression.html?document=caption-numbering&relativeSizes');
  await waitForLab(page);
}

// The font of the first element of each selector, or of its generated content before it.
const ASKED = [
  ['.pm-page-content > p'],
  ['.pm-page-content > h1'],
  ['.doc-table-caption-line .doc-caption-text'],
  ['.doc-table-caption-line', '::before'],
  ['.doc-figure-caption-line .doc-caption-text'],
  ['.doc-figure-caption-line', '::before'],
  ['.doc-code-caption-line .doc-caption-text'],
  ['.doc-code-caption-line', '::before'],
] as const;

async function readSizes(page: Page) {
  const [paragraph, heading, tableText, tableLabel, figureText, figureLabel, codeText, codeLabel] =
    await page.evaluate(
      (asked) =>
        asked.map(([selector, pseudo]) => {
          const element = document.querySelector(selector);
          if (!element) return null;
          const computed = getComputedStyle(element, pseudo);
          return {
            family: computed.fontFamily,
            size: computed.fontSize,
            lineHeight: computed.lineHeight,
            weight: computed.fontWeight,
          };
        }),
      ASKED,
    );
  return {
    paragraph,
    heading,
    table: { text: tableText, label: tableLabel },
    figure: { text: figureText, label: figureLabel },
    code: { text: codeText, label: codeLabel },
  };
}

test("DOCE-TEMPLATES-5.2 DOCE-PAGINATION-9.2 draws relative sizes against the paragraph's", async ({
  page,
}) => {
  await open(page);
  const sizes = await readSizes(page);
  expect(sizes.paragraph).toMatchObject({ size: '18px', lineHeight: '27px' });
  expect(sizes.heading?.size).toBe('36px');
  for (const kind of ['table', 'figure', 'code'] as const) {
    const { text, label } = sizes[kind];
    expect(text, kind).toEqual({ ...sizes.paragraph, weight: sizes.paragraph?.weight });
    expect(label?.size, kind).toBe('18px');
    expect(label?.family, kind).toBe(sizes.paragraph?.family);
  }
});
