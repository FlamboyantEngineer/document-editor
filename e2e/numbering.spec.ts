import { expect, test, waitForLab } from './fixtures.js';

test.describe('numbering', () => {
  test('DOCE-NUMBERING-6.4 counts captioned objects on the pages', async ({ lab, page }) => {
    await lab.open('full-editor');
    const increments = (root: string) =>
      page.evaluate((selector) => {
        // A table is counted by what holds it with its caption.
        const tables = document.querySelectorAll(
          `${selector} .pm-page-content > .doc-table-figure`,
        );
        return [...tables].map((table) => getComputedStyle(table).counterIncrement);
      }, root);
    const shown = await increments('.de-document-editor__content');
    expect(shown.length).toBeGreaterThan(0);
    expect(shown[0]).toBe('table 1');
  });

  test('DOCE-NUMBERING-6.4 counts captioned tables and code blocks in the web layout too', async ({
    page,
  }) => {
    await page.goto('regression.html?layout=web');
    await waitForLab(page);
    await page.evaluate(() => {
      const text = (value: string) => ({ type: 'text', text: value });
      const cell = (id: string, value: string) => ({
        type: 'tableCell',
        attrs: { id },
        content: [{ type: 'paragraph', content: [text(value)] }],
      });
      const table = (id: string) => ({
        type: 'table',
        attrs: { id },
        content: [{ type: 'tableRow', content: [cell(`${id}a`, 'One'), cell(`${id}b`, 'Two')] }],
      });
      const code = (id: string) => ({
        type: 'codeBlock',
        attrs: { id },
        content: [text('run();')],
      });
      window.regressionLab.load({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              { type: 'heading', attrs: { level: 1 }, content: [text('Scope')] },
              table('t0000001'),
              code('k0000001'),
              table('t0000002'),
              code('k0000002'),
            ],
          },
        ],
      });
    });
    const content = page.locator('.lab-document-editor .de-document-editor__content');
    await expect(content.locator('.doc-code-figure')).toHaveCount(2);
    // Each view may hold the table or the code in an element of its own: each is still counted.
    const increments = await content
      .locator('.doc-table-figure, .doc-code-figure')
      .evaluateAll((all) => all.map((each) => getComputedStyle(each).counterIncrement));
    expect(increments).toEqual(['table 1', 'codeblock 1', 'table 1', 'codeblock 1']);
  });

  test('DOCE-NUMBERING-6.4 labels a caption without text alone in the web layout, as the pages do', async ({
    page,
  }) => {
    await page.goto('regression.html?layout=web');
    await waitForLab(page);
    await page.evaluate(() => {
      const text = (value: string) => ({ type: 'text', text: value });
      const caption = (value: string) => ({
        type: 'caption',
        content: value ? [text(value)] : [],
      });
      const figure = (id: string, value: string) => ({
        type: 'figure',
        attrs: {
          id,
          src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=',
          alt: '',
          width: 1,
          height: 1,
        },
        content: [caption(value)],
      });
      const table = (id: string) => ({
        type: 'table',
        attrs: { id },
        content: [
          {
            type: 'tableRow',
            content: [
              {
                type: 'tableCell',
                attrs: { id: `${id.slice(0, 7)}a` },
                content: [{ type: 'paragraph', content: [text('One')] }],
              },
            ],
          },
        ],
      });
      window.regressionLab.load({
        formatVersion: 1,
        sections: [
          {
            name: null,
            content: [
              figure('f0000001', ''),
              figure('f0000002', 'Site map'),
              table('t0000001'),
              { type: 'codeBlock', attrs: { id: 'k0000001' }, content: [text('run();')] },
            ],
          },
        ],
      });
    });
    const content = page.locator('.lab-document-editor .de-document-editor__content');
    await expect(content.locator('.doc-code-figure')).toHaveCount(1);
    // The separator belongs to the caption's text: a caption without any shows its label alone.
    const labels = await content
      .locator('.doc-caption-line')
      .evaluateAll((all) => all.map((each) => getComputedStyle(each, '::before').content));
    expect(labels.map((label) => label.endsWith('" - "'))).toEqual([false, true, false, false]);
    expect(labels[0]).toContain('counter(figure)');
  });

  test('DOCE-NUMBERING-6.5 DOCE-NUMBERING-3.4 numbers paragraphs after their heading, in a gutter before the text', async ({
    lab,
    page,
  }) => {
    await lab.open('sections');
    const appendix = page.locator('.de-document-editor__content .pm-section').nth(1);
    const numbered = appendix.locator('.pm-page-content > p[data-paragraph-number]');
    await expect(numbered.first()).toHaveAttribute('data-paragraph-number', 'A.1.');
    const under = appendix.locator('.pm-page-content > h2').first();
    await expect(under).toBeVisible();
    await expect
      .poll(() => numbered.evaluateAll((all) => all.map((each) => each.dataset.paragraphNumber)))
      .toContain('A.1.1.');
    // The label fits the gutter it reserves: the paragraph's first line starts at the gutter's end,
    // where its other lines start, so the label never pushes the text along.
    await expect(async () => {
      const geometry = await numbered.first().evaluate((element) => {
        const style = getComputedStyle(element);
        const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode();
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        return {
          margin: Number.parseFloat(style.marginLeft),
          indent: Number.parseFloat(style.textIndent),
          gutter: Number.parseFloat(getComputedStyle(element, '::before').minWidth),
          textStart: range.getBoundingClientRect().left - element.getBoundingClientRect().left,
        };
      });
      expect(geometry.gutter).toBeGreaterThan(0);
      expect(geometry.textStart).toBeCloseTo(0, 0);
      expect(geometry.margin).toBeCloseTo(geometry.gutter, 0);
      expect(geometry.indent).toBeCloseTo(-geometry.gutter, 0);
    }).toPass();
  });
});
