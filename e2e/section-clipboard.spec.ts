import type { Page } from '@playwright/test';
import type { RegressionProbe } from '../labs/src/regression/regression-probe.js';
import type { DocumentFile, StoredNode } from '../src/model/index.js';
import { expect, test, waitForLab } from './fixtures.js';

declare global {
  interface Window {
    regressionLab: RegressionProbe;
  }
}

const text = (value: string, mark?: string): StoredNode => ({
  type: 'text',
  text: value,
  ...(mark ? { marks: [{ type: mark }] } : {}),
});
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
        paragraph(text('START '), text('Xalpha END', 'bold'), {
          type: 'footnote',
          attrs: { id: 'n1' },
          content: [text('First note')],
        }),
      ],
    },
    {
      id: 'second',
      name: 'second',
      header: region('Second header'),
      footer: region('Second footer'),
      content: [paragraph(text('START betaX', 'italic'), text(' END'))],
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

for (const layout of ['page', 'web']) {
  for (const action of ['copy', 'cut']) {
    test(`DOCE-PAGINATION-7.11 keeps a partial cross-section selection's ${action} payload in ${layout} layout`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.goto(`regression.html?document=minimal-paragraph&layout=${layout}`);
      await waitForLab(page);
      await page.evaluate(
        (stored) =>
          window.regressionLab.load(stored, {
            formatVersion: 1,
            id: 'partial-selection',
            sections: [{ name: 'first' }, { name: 'second' }],
          }),
        file,
      );
      await expect(page.locator(body).last()).toContainText('beta');
      if (layout === 'page')
        await expect(page.locator('.de-document-editor')).toHaveAttribute(
          'data-layout-state',
          'settled',
        );
      const original = await page.evaluate(() => window.regressionLab.stored());
      const forward = action === 'copy';
      await selectSectionText(page, forward);
      await expect
        .poll(() => page.evaluate(() => window.getSelection()?.toString()))
        .toMatch(/alpha END[\s\S]*START beta/);
      await page.evaluate(() => navigator.clipboard.writeText('Before selection'));
      await page.keyboard.press(forward ? 'ControlOrMeta+c' : 'ControlOrMeta+x');
      await expect
        .poll(() => readClipboard(page))
        .toEqual({
          plain: 'alpha END\nSTART beta',
          text: 'alpha ENDSTART beta',
          bold: 'alpha END',
          italic: 'START beta',
          note: 'n1',
          wrappers: 0,
        });
      if (action === 'cut') {
        await expect
          .poll(() => page.evaluate(() => window.regressionLab.stored()))
          .not.toEqual(original);
        await page.keyboard.press('ControlOrMeta+z');
        await expect
          .poll(() => page.evaluate(() => window.regressionLab.stored()))
          .toEqual(original);
      }
    });
  }
}
