import type { Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { DocumentFile, StoredNode } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';

declare global {
  interface Window {
    regressionLab: RegressionProbe;
  }
}

const text = (value: string): StoredNode => ({ type: 'text', text: value });
const line = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const FILE: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      id: 'section-one',
      name: 'first',
      header: { content: [line(text('North header'))] },
      footer: { content: [line(text('North footer'))] },
      content: [
        line(text('First body'), {
          type: 'footnote',
          attrs: { id: 'n1' },
          content: [text('Note entry')],
        }),
      ],
    },
    {
      id: 'section-two',
      name: 'second',
      header: { content: [line(text('South header'))] },
      footer: { content: [line(text('South footer'))] },
      content: [line({ ...text('Second body'), marks: [{ type: 'bold' }] })],
    },
  ],
};

const bodies = (page: Page) => page.locator('.de-document-editor__content .pm-page-content');
const selected = (page: Page) => page.locator('[data-body-selected="true"]');
const stored = (page: Page) => page.evaluate(() => window.regressionLab.stored());

async function open(page: Page, layout: 'page' | 'web') {
  await page.goto(`regression.html?document=minimal-paragraph&layout=${layout}`);
  await waitForLab(page);
  await page.evaluate(
    (file) =>
      window.regressionLab.load(file, {
        formatVersion: 1,
        id: 'body-selection',
        sections: [{ name: 'first' }, { name: 'second' }],
      }),
    FILE,
  );
  await expect(bodies(page).last()).toContainText('Second body');
  if (layout === 'page') {
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
    await expect(page.locator('.pm-page-header').first()).toContainText('North header');
    await expect(page.locator('.pm-page-footer').last()).toContainText('South footer');
    await expect(page.locator('.pm-footnote-entry-content')).toHaveText('Note entry');
  }
  const original = await stored(page);
  if (!original) throw new Error('The regression lab did not open the document');
  return original;
}

async function selectFromSecondBody(page: Page) {
  await bodies(page).last().getByText('Second body').click();
  await page.keyboard.press('ControlOrMeta+a');
}

// Undo must restore every original block, mark and linked footnote, including its entry text.
async function undo(page: Page, original: DocumentFile) {
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => stored(page)).toEqual(original);
}

// Every section's identity and page regions survive. The result of editing goes in the first body.
async function expectBodies(page: Page, original: DocumentFile, blocks: string[][]) {
  await expect
    .poll(async () => {
      const file = await stored(page);
      return file?.sections.map(({ content, ...section }) => ({
        ...section,
        words:
          content.length === 1 && content[0]?.type === 'paragraph' && !content[0].content?.length
            ? []
            : content.map((block) => (block.content ?? []).map((node) => node.text ?? '').join('')),
      }));
    })
    .toEqual(
      original.sections.map(({ content: _content, ...section }, index) => ({
        ...section,
        words: blocks[index],
      })),
    );
}

for (const layout of ['page', 'web'] as const) {
  test(`DOCE-EDITING-2.6 copies and replaces section bodies in ${layout} layout`, async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const original = await open(page, layout);
    if (layout === 'page') {
      await page.locator('.pm-footnote-entry-content').click();
      await page.keyboard.press('ControlOrMeta+a');
      await expect(selected(page)).toHaveCount(0);
      await page.keyboard.press('ControlOrMeta+c');
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe('Note entry');
    }
    await selectFromSecondBody(page);
    await expect(selected(page)).toHaveCount(2);
    await expect(bodies(page).first()).toHaveAttribute('data-body-selected', 'true');
    await expect(bodies(page).last()).toHaveAttribute('data-body-selected', 'true');
    await expect(selected(page).first()).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await expect(page.locator('.ProseMirror-hideselection')).toHaveCount(1);
    await page.evaluate(() => navigator.clipboard.writeText('Before copy'));
    await page.keyboard.press('ControlOrMeta+c');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toMatch(/First body\s+Second body/);
    const copied = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      if (!item) throw new Error('Empty clipboard');
      const html = new DOMParser().parseFromString(
        await (await item.getType('text/html')).text(),
        'text/html',
      );
      return {
        plain: await (await item.getType('text/plain')).text(),
        rich: html.body.textContent,
        bold: html.querySelector('strong,b')?.textContent,
      };
    });
    expect(copied.rich).toMatch(/First body.*Second body/s);
    expect(copied.bold).toBe('Second body');
    expect(copied.plain).not.toMatch(/header|footer|Note entry/i);
    expect(copied.rich).not.toMatch(/header|footer|Note entry/i);

    await page.keyboard.type('Typed');
    await expectBodies(page, original, [['Typed'], []]);
    await expect(selected(page)).toHaveCount(0);
    await undo(page, original);
    await selectFromSecondBody(page);
    await page.keyboard.press('Backspace');
    await expectBodies(page, original, [[], []]);
    await undo(page, original);

    await selectFromSecondBody(page);
    await page.evaluate(() => navigator.clipboard.writeText('Before cut'));
    await page.keyboard.press('ControlOrMeta+x');
    await expectBodies(page, original, [[], []]);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(copied.plain);
    await undo(page, original);

    // Paste the rich cut back. Its body marker brings the footnote entry text with it.
    await selectFromSecondBody(page);
    await page.keyboard.press('ControlOrMeta+v');
    await expectBodies(page, original, [['First body', 'Second body'], []]);
    const pasted = await stored(page);
    expect(pasted?.sections[0]?.content[0]?.content).toContainEqual(
      expect.objectContaining({
        type: 'footnote',
        content: [text('Note entry')],
      }),
    );
    expect(pasted?.sections[0]?.content[1]?.content).toContainEqual(
      expect.objectContaining({
        text: 'Second body',
        marks: expect.arrayContaining([{ type: 'bold' }]),
      }),
    );
    await undo(page, original);
  });
}

test('DOCE-EDITOR-4.10 selects the page bodies from the Edit menu', async ({ lab, page }) => {
  await lab.open('full-editor');
  await bodies(page).locator('h1', { hasText: 'Timing' }).click();
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Edit' }).click();
  await page.getByRole('menuitem', { name: 'Select all' }).click();
  await expect(bodies(page).first()).toHaveAttribute('data-body-selected', 'true');
  await expect(selected(page)).toHaveCount(await bodies(page).count());
  await expect(page.locator('.ProseMirror:focus')).toHaveCount(1);
  const footer = page.locator('.pm-page-footer').first();
  expect(
    await footer.evaluate((node) => getComputedStyle(node, '::selection').backgroundColor),
  ).toBe('rgba(0, 0, 0, 0)');
  await bodies(page).locator('h1', { hasText: 'Timing' }).click();
  await expect(selected(page)).toHaveCount(0);
  await expect(page.locator('.ProseMirror-hideselection')).toHaveCount(0);
});
