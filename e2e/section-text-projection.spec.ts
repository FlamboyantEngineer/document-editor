import { expect, type Locator, type Page, test } from '@playwright/test';
import type { DocumentFile, StoredNode, TemplateFile } from '../src/model/index.js';
import { waitForLab } from './fixtures.js';

// A physical pointer endpoint inside a word, between two specific characters.
async function pointIn(body: Locator, word: string, offset: number) {
  return body.evaluate(
    (element, target) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(target.word) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at + target.offset);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        return { x: rect.left, y: rect.top + rect.height / 2 };
      }
      throw new Error(`Word not displayed: ${target.word}`);
    },
    { word, offset },
  );
}

const paragraph = (text: string): StoredNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

async function dragAcrossSections(page: Page, layout: 'page' | 'web') {
  // All four sheets fit together so the pointer crosses actual page boundaries during its drag.
  await page.setViewportSize({ width: 1280, height: 6000 });
  await page.goto(`regression.html?document=minimal-paragraph&layout=${layout}`);
  await waitForLab(page);
  const sections = ['first', 'optional', 'last'].map((name, index) => ({
    id: name,
    name,
    header: { content: [paragraph(`Header ${name}`)] },
    footer: { content: [paragraph(`Footer ${name}`)] },
    content:
      index === 0
        ? [paragraph('Leading'), { type: 'page_break' }, paragraph('Another page')]
        : [paragraph(index === 1 ? 'Whole optional body' : 'Following')],
  }));
  const file: DocumentFile = { formatVersion: 1, sections };
  const template: TemplateFile = {
    formatVersion: 1,
    id: 'dragged-sections',
    sections: [{ name: 'first' }, { name: 'optional', insertable: true }, { name: 'last' }],
  };
  await page.evaluate(([each, own]) => window.regressionLab.load(each, own), [
    file,
    template,
  ] as const);
  const content = page.locator('.de-document-editor__content').first();
  const bodies = content.locator('.pm-page-content');
  await expect(bodies).toHaveCount(layout === 'page' ? 4 : 3);
  if (layout === 'page')
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
  const stored = () => page.evaluate(() => window.regressionLab.stored());
  const before = await stored();
  if (!before) throw new Error('Missing document');
  const start = await pointIn(bodies.first(), 'Leading', 4);
  const end = await pointIn(bodies.last(), 'Following', 6);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await page.mouse.up();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const scope = window.regressionLab.selected();
        return scope && scope[0] < scope[1];
      }),
    )
    .toBe(true);
  return { stored, before };
}

test('DOCE-PAGINATION-7.11 DOCE-EDITING-2.6 composes at a pointer selection across split pages and an optional section', async ({
  page,
}) => {
  const { stored, before } = await dragAcrossSections(page, 'page');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.insertText', { text: '日本' });
  } finally {
    await cdp.detach();
  }
  await expect
    .poll(async () =>
      (await stored())?.sections.map(({ content }) =>
        content.map((block) => (block.content ?? []).map((node) => node.text ?? '').join('')),
      ),
    )
    .toEqual([['Lead日本'], [''], ['ing']]);
  const regions = (file: typeof before) =>
    file.sections.map(({ content: _content, ...section }) => section);
  const edited = await stored();
  expect(edited && regions(edited)).toEqual(regions(before));
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(stored).toEqual(before);
});

for (const layout of ['page', 'web'] as const) {
  test(`DOCE-PAGINATION-7.11 DOCE-EDITING-2.6 types after undoing and redoing a rule pasted over sections in ${layout} layout`, async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { stored, before } = await dragAcrossSections(page, layout);
    await page.evaluate(async () => {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob(['<hr>'], { type: 'text/html' }),
        }),
      ]);
    });
    await page.keyboard.press('ControlOrMeta+v');
    await expect
      .poll(async () => (await stored())?.sections[0]?.content.map((node) => node.type))
      .toContain('rule');
    const pasted = await stored();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(stored).toEqual(before);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(stored).toEqual(pasted);
    await page.keyboard.type('Next');
    await expect
      .poll(async () =>
        (await stored())?.sections.map((section) =>
          section.content.map((block) => [
            block.type,
            (block.content ?? []).map((node) => node.text ?? '').join(''),
          ]),
        ),
      )
      .toEqual([
        [
          ['paragraph', 'Lead'],
          ['rule', ''],
          ['paragraph', 'Next'],
        ],
        [['paragraph', '']],
        [['paragraph', 'ing']],
      ]);
    const regions = (file: typeof before) =>
      file.sections.map(({ content: _content, ...metadata }) => metadata);
    const edited = await stored();
    expect(edited && regions(edited)).toEqual(regions(before));
  });
}
