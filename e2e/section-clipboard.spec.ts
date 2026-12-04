import type { Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { DocumentFile, StoredNode } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';

declare global {
  interface Window {
    regressionLab: RegressionProbe;
  }
}

const text = (value: string, mark?: string): StoredNode => {
  const node: StoredNode = { type: 'text', text: value };
  if (mark) node.marks = [{ type: mark }];
  return node;
};
const paragraph = (...content: StoredNode[]): StoredNode => ({ type: 'paragraph', content });
const region = (name: string) => ({ content: [paragraph(text(name))] });
const file: DocumentFile = {
  formatVersion: 1,
  sections: [
    {
      id: 'first',
      name: 'first',
      header: region('First header'),
      footer: region('First footer'),
      content: [
        paragraph(text('Earlier intact')),
        paragraph(text('START '), text('Xalpha END', 'bold'), {
          type: 'footnote',
          attrs: { id: 'n1' },
          content: [text('First note')],
        }),
      ],
    },
    {
      id: 'middle',
      name: 'middle',
      header: region('Middle header'),
      footer: region('Middle footer'),
      content: [paragraph(text('Entire middle body'))],
    },
    {
      id: 'second',
      name: 'second',
      header: region('Second header'),
      footer: region('Second footer'),
      content: [
        paragraph(text('START betaX', 'italic'), text(' END')),
        paragraph(text('Later intact'), {
          type: 'footnote',
          attrs: { id: 'kept' },
          content: [text('Kept note')],
        }),
      ],
    },
  ],
};

const body = '.de-document-editor__content .pm-page-content';

// Select the same partial runs in either direction through the lab's public editor handle. Each
// body paragraph has a unique content length here; the footnote marker occupies one position.
async function selectSectionText(page: Page, forward: boolean) {
  const expected = await page.evaluate((forward) => {
    const probe = window.regressionLab;
    const ranges = probe.textRanges();
    function paragraphStart(length: number): number {
      const matching = ranges.filter(([from, to]) => to - from === length);
      const [only] = matching;
      if (matching.length !== 1 || !only)
        throw new Error(`Expected one paragraph of length ${String(length)}`);
      return only[0];
    }
    const start = paragraphStart('START Xalpha END'.length + 1) + 'START X'.length;
    const end = paragraphStart('START betaX END'.length) + 'START beta'.length;
    probe.selectJoined(forward ? start : end, forward ? end : start);
    return [start, end];
  }, forward);
  await expect.poll(() => page.evaluate(() => window.regressionLab.selected())).toEqual(expected);
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.anchorNode?.textContent))
    .toContain(forward ? 'alpha' : 'beta');
}

// Give native selection a known color so a transparent highlight can be distinguished from the
// browser's default, whose computed background may also be transparent.
const highlight = 'rgb(10, 100, 180)';
const regionText = '.pm-page-header p, .pm-page-footer p, .pm-footnote-entry-content';

async function expectBodyHighlight(page: Page) {
  const editor = page.getByRole('textbox', { name: 'Regression document' });
  await expect(editor).toHaveAttribute('data-section-text-selection', 'true');
  const color = await editor
    .locator('.pm-page-content strong')
    .first()
    .evaluate((node) => getComputedStyle(node, '::selection').backgroundColor);
  expect(color).toBe(highlight);
  const regionColors = await editor
    .locator(regionText)
    .evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node, '::selection').backgroundColor),
    );
  expect(regionColors.length).toBeGreaterThan(0);
  expect(new Set(regionColors)).toEqual(new Set(['rgba(0, 0, 0, 0)']));
}

const readClipboard = (page: Page) =>
  page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    if (!item || !item.types.includes('text/html')) return null;
    const html = new DOMParser().parseFromString(
      await (await item.getType('text/html')).text(),
      'text/html',
    );
    return {
      plain: await (await item.getType('text/plain')).text(),
      text: html.body.textContent,
      bold: html.querySelector('strong')?.textContent,
      italic: html.querySelector('em')?.textContent,
      note: html.querySelector('sup')?.getAttribute('data-footnote-id'),
      wrappers: html.querySelectorAll('.pm-section,.pm-page,.pm-page-content,.pm-page-footnotes')
        .length,
    };
  });

const stored = (page: Page) =>
  page.evaluate(() => {
    const result = window.regressionLab.stored();
    if (!result) throw new Error('Missing stored document');
    return result;
  });

async function open(page: Page, layout: string) {
  await page.goto(`regression.html?document=minimal-paragraph&layout=${layout}`);
  await waitForLab(page);
  await page.evaluate(
    (file) =>
      window.regressionLab.load(file, {
        formatVersion: 1,
        id: 'partial-selection',
        sections: [
          { name: 'first', required: true },
          { name: 'middle', required: false, insertable: true, restartNumbering: true },
          { name: 'second', required: false, insertable: true, page: { orientation: 'landscape' } },
        ],
      }),
    file,
  );
  await expect(page.locator(body).last()).toContainText('beta');
  if (layout === 'page') {
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
    await expect(page.locator('.pm-page-header')).toHaveText([
      'First header',
      'Middle header',
      'Second header',
    ]);
    await expect(page.locator('.pm-page-footer')).toHaveText([
      'First footer',
      'Middle footer',
      'Second footer',
    ]);
  }
  return stored(page);
}

// Preserve settings and section identity, allowing either stored representation of an empty body.
function sectionBodies(doc: DocumentFile) {
  return doc.sections.map(({ content, ...section }) => ({
    ...section,
    body:
      content.length === 1 && content[0]?.type === 'paragraph' && !content[0].content?.length
        ? []
        : content.map((block) => (block.content ?? []).map((node) => node.text ?? '').join('')),
  }));
}

async function verifyEdit(page: Page, original: DocumentFile, firstBody: string[]) {
  const expected = sectionBodies(original);
  const after = [['Earlier intact', ...firstBody], [], ['X END', 'Later intact']];
  await expect
    .poll(async () => sectionBodies(await stored(page)))
    .toEqual(
      expected.map((section, i) => ({
        ...section,
        body: after[i],
      })),
    );
  const changed = await stored(page);
  expect(changed.sections[0]?.content[0]).toEqual(original.sections[0]?.content[0]);
  const prefix = changed.sections[0]?.content[1]?.content;
  expect(prefix?.[0]).toEqual(text('START '));
  expect(prefix?.[1]?.text).toMatch(/^X/);
  expect(prefix?.[1]?.marks).toEqual([{ type: 'bold' }]);
  expect(changed.sections[2]?.content.at(-1)).toEqual(original.sections[2]?.content.at(-1));
  expect(changed.sections[2]?.content[0]?.content).toEqual([text('X', 'italic'), text(' END')]);
  // Reconciliation removes the deleted note's entry with its marker; the later note keeps its text.
  await expect(page.locator('.pm-footnote-entry[data-footnote-id="n1"]')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => stored(page)).toEqual(original);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(() => stored(page)).toEqual(changed);
  return changed;
}

for (const layout of ['page', 'web']) {
  for (const action of ['copy', 'cut']) {
    test(`DOCE-PAGINATION-7.11 keeps a partial cross-section selection's ${action} payload in ${layout} layout`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const original = await open(page, layout);
      const forward = action === 'copy';
      if (forward) {
        if (layout === 'web') {
          await page.getByRole('combobox', { name: 'Stylesheet' }).selectOption('shadcn');
          await expect(page.locator('link#ui-lab-stylesheet')).toHaveAttribute(
            'href',
            'build/shadcn.css',
          );
          await waitForLab(page);
        }
        await page.addStyleTag({
          content: `@layer document-reference { :where(.de-document-editor) ::selection { background-color: ${highlight} } }`,
        });
      }
      await selectSectionText(page, forward);
      if (forward) await expectBodyHighlight(page);
      await expect
        .poll(() => page.evaluate(() => window.getSelection()?.toString()))
        .toMatch(/alpha END[\s\S]*START beta/);
      await page.evaluate(() => navigator.clipboard.writeText('Before selection'));
      await page.keyboard.press(forward ? 'ControlOrMeta+c' : 'ControlOrMeta+x');
      await expect
        .poll(() => readClipboard(page))
        .toEqual({
          plain: 'alpha END\nEntire middle body\nSTART beta',
          text: 'alpha ENDEntire middle bodySTART beta',
          bold: 'alpha END',
          italic: 'START beta',
          note: 'n1',
          wrappers: 0,
        });
      if (action === 'cut') await verifyEdit(page, original, ['START X']);
      else {
        expect(await stored(page)).toEqual(original);
        const note = page.locator(
          '.pm-footnote-entry[data-footnote-id="n1"] .pm-footnote-entry-content',
        );
        await note.click();
        await page.keyboard.press('ControlOrMeta+a');
        await expect(
          page.getByRole('textbox', { name: 'Regression document' }),
        ).not.toHaveAttribute('data-section-text-selection', 'true');
        expect(
          await note.evaluate((node) => getComputedStyle(node, '::selection').backgroundColor),
        ).toBe(highlight);
      }
    });
  }

  for (const action of ['Backspace', 'Delete', 'type', 'paste']) {
    test(`DOCE-EDITING-2.6 preserves all three sections on ${action} across body text in ${layout} layout`, async ({
      page,
      context,
    }) => {
      const original = await open(page, layout);
      await selectSectionText(page, action !== 'Backspace');
      if (action === 'paste') {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.evaluate(() =>
          navigator.clipboard.write([
            new ClipboardItem({
              'text/html': new Blob(
                ['<p><em>First paste</em></p><p><strong>Second paste</strong></p>'],
                { type: 'text/html' },
              ),
              'text/plain': new Blob(['Plain fallback'], { type: 'text/plain' }),
            }),
          ]),
        );
        await page.keyboard.press('ControlOrMeta+v');
        const changed = await verifyEdit(page, original, ['START XFirst paste', 'Second paste']);
        expect(changed.sections[0]?.content[1]?.content).toContainEqual(
          text('First paste', 'italic'),
        );
        expect(changed.sections[0]?.content[2]?.content).toContainEqual(
          text('Second paste', 'bold'),
        );
      } else if (action === 'type') {
        await page.keyboard.type('Typed');
        await verifyEdit(page, original, ['START XTyped']);
      } else {
        await page.keyboard.press(action);
        await verifyEdit(page, original, ['START X']);
      }
    });
  }
}
