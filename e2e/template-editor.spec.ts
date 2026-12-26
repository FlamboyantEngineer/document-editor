import type { Locator, Page } from '@playwright/test';
import { expect, type LabFixture, test } from './fixtures.js';
import { openSection, openSections, sectionOf } from './template-settings-steps.js';

const panel = (page: Page) =>
  page.getByRole('region', { name: 'Template settings' }).or(page.locator('.de-template-editor'));
const content = (page: Page) => page.locator('.de-document-editor__content');
const style = (page: Page, selector: string, property: string) =>
  content(page)
    .locator('.pm-page-content')
    .locator(selector)
    .first()
    .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property);

// The landscape segment of the orientation choice.
// Every page's header or footer.
const regions = (page: Page, kind: 'header' | 'footer') =>
  content(page).locator(`.pm-page-${kind}`);
// The text of every page's header or footer.
const regionTexts = (page: Page, kind: 'header' | 'footer') =>
  regions(page, kind).evaluateAll((all) => all.map((one) => one.textContent ?? ''));
// Clicks into the end of a block of one page's header or footer, its page scrolled to it, and
// returns the block.
async function clickRegion(
  page: Page,
  at: { kind: 'header' | 'footer'; page: number; block?: string; last?: boolean },
) {
  const blocks = regions(page, at.kind)
    .nth(at.page)
    .locator(at.block ?? 'p');
  const target = at.last === false ? blocks.first() : blocks.last();
  await target.scrollIntoViewIfNeeded();
  await target.click();
  await page.keyboard.press('End');
  return target;
}
// Types text key by key, each key's text shown in the block before the next key.
async function typeInto(page: Page, block: Locator, text: string) {
  const before = (await block.textContent()) ?? '';
  for (let index = 1; index <= text.length; index += 1) {
    await page.keyboard.type(text.charAt(index - 1));
    await expect(block).toHaveText(before + text.slice(0, index));
  }
}
// The template the editor holds, shown read only as JSON beside it.
const templateJson = (page: Page) => page.getByLabel('Template JSON');
const landscape = (page: Page) =>
  panel(page)
    .first()
    .getByRole('radio', { name: 'Landscape' })
    .or(panel(page).first().getByRole('button', { name: 'Landscape', exact: true }))
    .first();

// Opens a style's card and returns it.
async function card(page: Page, name: string) {
  const found = panel(page)
    .first()
    .locator('.ui-property-card', {
      has: page.getByRole('button', { name: new RegExp(`^${name}\\b`) }),
    });
  await found
    .getByRole('button', { name: new RegExp(`^${name}\\b`) })
    .first()
    .click();
  return found.first();
}

// Commits a value to a field, as pressing Enter does.
async function commit(field: Locator, value: string) {
  await field.fill(value);
  await field.press('Enter');
}

// Opens the lab with every section of the settings expanded, as a person reading all of it does.
async function openLab(lab: LabFixture, page: Page) {
  await lab.open('template-editor');
  await openSections(panel(page).first());
}

test.describe('template editor lab', () => {
  test('DOCE-TEMPLATE-EDITOR-1.1 DOCE-TEMPLATE-EDITOR-1.2 DOCE-LABS-3.1 restyles the document as settings change', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    // DOCE-TEMPLATE-EDITOR-1.7: a size in points.
    const paragraph = await card(page, 'Paragraph');
    const size = paragraph.getByRole('textbox', { name: 'Size' });
    await expect(size).toHaveAttribute('placeholder', /^\d/);
    await size.fill('12');
    await size.press('Enter');
    await expect.poll(() => style(page, 'p', 'font-size')).toBe('16px');
    await size.fill('');
    await size.press('Enter');
    await expect.poll(() => style(page, 'p', 'font-size')).not.toBe('16px');

    const heading = await card(page, 'Heading 1');
    const colour = heading.getByRole('textbox', { name: 'Color' });
    await colour.fill('#cc0000');
    await colour.press('Enter');
    await expect.poll(() => style(page, 'h1', 'color')).toBe('rgb(204, 0, 0)');

    await landscape(page).click();
    await expect
      .poll(() =>
        content(page)
          .locator('.pm-page')
          .first()
          .evaluate(
            (element) =>
              element.getBoundingClientRect().width > element.getBoundingClientRect().height,
          ),
      )
      .toBe(true);
  });

  test('DOCE-TEMPLATE-EDITOR-1.3 adds a section and sets its own settings', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    await settings.getByRole('button', { name: 'Add a section' }).click();
    await openSections(panel(page).first());
    await expect(settings).toHaveAttribute('data-scope', 'section');
    const name = settings.getByRole('textbox', { name: 'Label' });
    await name.fill('Appendix');
    await landscape(page).click();
    // The template holds the section.
    await page.getByLabel('Show as JSON').check();
    const json = templateJson(page);
    await expect(json).toContainText('"label": "Appendix"');
    await expect(json).toContainText('"orientation": "landscape"');
  });

  test('DOCE-TEMPLATE-EDITOR-1.4 DOCE-SECTIONS-5.1 edits the header in place on the pages', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const headers = content(page).locator('.pm-page-header');
    await expect(headers.first()).not.toHaveAttribute('contenteditable', 'false');
    await headers.first().locator('p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Programme review');
    // Every page of the section shows it, and the template holds it.
    await expect(headers.nth(1)).toContainText('Programme review');
    await page.getByLabel('Show as JSON').check();
    await expect(templateJson(page)).toContainText('Programme review');
  });

  test('DOCE-TEMPLATE-EDITOR-1.4 DOCE-FORMAT-6.3 edits the header as HTML in a dialog', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const regionsSection = await openSection(panel(page).first(), 'Header & footer');
    await regionsSection.getByRole('button', { name: 'Header HTML' }).click();
    const dialog = page.getByRole('dialog', { name: 'Header HTML' });
    const field = dialog.getByRole('textbox', { name: 'HTML' });
    // The lab's template takes the base template's empty header.
    await expect(field).toHaveValue('');
    await field.fill(
      '<p onclick="window.hit = 1">Source review</p><script>window.hit = 1</script>',
    );
    await dialog.getByRole('button', { name: 'Apply' }).click();
    await expect(dialog).toBeHidden();
    await expect(content(page).locator('.pm-page-header').first()).toHaveText('Source review');
    expect(await page.evaluate(() => 'hit' in window)).toBe(false);
    // Opened again, it shows the header's own content as the schema wrote it.
    await regionsSection.getByRole('button', { name: 'Header HTML' }).click();
    await expect(field).toHaveValue('<p>Source review</p>');
  });

  test('DOCE-TEMPLATE-EDITOR-1.6 DOCE-TEMPLATES-7.1 DOCE-TEMPLATE-EDITOR-1.10 adds a custom style and applies it to a paragraph', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    await settings.getByRole('button', { name: 'Add a style' }).click();
    const paragraph = content(page).locator('.pm-page-content p').nth(2);
    await paragraph.click();
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await toolbar.getByRole('button', { name: /Text style/ }).click();
    await page.getByRole('option', { name: 'custom_style_1' }).click();
    await expect(paragraph).toHaveAttribute('data-custom-style', 'custom_style_1');
    await expect
      .poll(() =>
        paragraph.evaluate((element) =>
          Math.round(Number.parseFloat(getComputedStyle(element).fontSize)),
        ),
      )
      // A new style is 12pt: 16 pixels.
      .toBe(16);
    await toolbar.getByRole('button', { name: /Text style/ }).click();
    await page.getByRole('option', { name: 'Paragraph' }).click();
    await expect(paragraph).not.toHaveAttribute('data-custom-style');
    // The style's card renames it, and deletes it.
    await card(page, 'custom_style_1');
    // The style's name is the last one; the template's is first.
    const name = panel(page).first().getByRole('textbox', { name: 'Name' }).last();
    await name.fill('note');
    await name.press('Enter');
    await expect(
      panel(page)
        .first()
        .getByRole('button', { name: /^note\b/ }),
    ).toHaveCount(1);
    await panel(page).first().getByRole('button', { name: 'Delete the style' }).click();
    await expect(panel(page).first().getByText('No custom styles yet.')).toBeVisible();
  });

  test('DOCE-TEMPLATE-EDITOR-1.7 DOCE-TEMPLATE-EDITOR-1.9 offers fields for sizes, fonts, numbering and page sizes', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    // A page size with its dimensions.
    await expect(settings.getByRole('button', { name: /Page size$/ })).toContainText(
      'A4 (210 × 297 mm)',
    );
    // The inherited value names where it comes from.
    await expect(settings.getByRole('textbox', { name: 'Top margin' })).toBeVisible();
    await expect(
      settings.getByText(/^Inherited from Base template: /, { exact: false }).first(),
    ).toBeAttached();
    // A font picked from those offered, each drawn in its own font.
    const paragraph = await card(page, 'Paragraph');
    await paragraph.getByRole('button', { name: /Font$/ }).click();
    const georgia = page.getByRole('option', { name: 'Georgia', exact: true });
    expect(
      await georgia
        .locator('.de-template-editor__font-option')
        .evaluate((element) => getComputedStyle(element).fontFamily),
    ).toContain('Georgia');
    await georgia.click();
    await expect.poll(() => style(page, 'p', 'font-family')).toContain('Georgia');
    // Space before and after, in points, typed as numbers.
    const after = paragraph.getByRole('textbox', { name: 'Space after' });
    await after.fill('20');
    await after.press('Enter');
    await expect.poll(() => style(page, 'p', 'margin-bottom')).toBe('26.6667px');
    // Bold, italic and underline toggle on, off and back to inherited.
    const bold = paragraph.getByRole('button', { name: 'Bold' });
    await bold.click();
    await expect.poll(() => style(page, 'p', 'font-weight')).toBe('700');
    await paragraph.getByRole('button', { name: 'Italic' }).click();
    await expect.poll(() => style(page, 'p', 'font-style')).toBe('italic');
    await paragraph.getByRole('button', { name: 'Underline' }).click();
    await expect.poll(() => style(page, 'p', 'text-decoration-line')).toBe('underline');
    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'false');
    await bold.click();
    await expect(bold).toHaveAttribute('aria-pressed', 'mixed');
    // A numbering format keeps only what numbers, and offers formats with the numbers they give.
    const heading = await card(page, 'Heading 1');
    const numbering = heading.getByRole('combobox', { name: 'Numbering', exact: true });
    await numbering.fill('Ab.1x');
    // Enter commits the draft while no format in the list the typing opened is picked; the open
    // list hides the rest of the panel, so Enter goes to the page.
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(numbering).toHaveValue('A.1');
    await numbering.fill('');
    await page.getByRole('option', { name: /^I\.\s*I\., II\., III\./ }).click();
    await expect(numbering).toHaveValue('I.');
    await expect(heading.getByText('1, a, A, i or I for each level')).toBeVisible();
    // A heading follows the paragraph's line height: it has none of its own.
    await expect(heading.getByRole('textbox', { name: 'Line height' })).toHaveCount(0);
    // The margins, one row of four sides, in millimetres on an A4 page.
    const top = settings.getByRole('textbox', { name: 'Top margin' });
    // The four sides fit across the settings panel.
    const margins = sectionOf(settings, 'Page setup').locator('.ui-four-side-property-strip');
    expect(await margins.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await expect(top).toHaveAttribute('placeholder', '25.4');
    await top.fill('40');
    await top.press('Enter');
    await expect
      .poll(() =>
        content(page)
          .locator('.pm-page-content')
          .first()
          .evaluate((element) =>
            Math.round(
              element.getBoundingClientRect().top -
                (element.closest('.pm-page')?.getBoundingClientRect().top ?? 0),
            ),
          ),
      )
      .toBeGreaterThan(140);
  });

  test('DOCE-TEMPLATE-EDITOR-1.8 DOCE-TEMPLATES-8.2 previews every style and section of the template', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    await panel(page).first().getByRole('button', { name: 'Add a section' }).click();
    await openSections(panel(page).first());
    await page.getByRole('button', { name: 'Preview the template' }).click();
    await expect(content(page).locator('h1').first()).toHaveText('Lab template');
    for (const level of [1, 2, 3, 4, 5, 6]) {
      await expect(
        content(page).locator(`h${String(level)}`, { hasText: `Heading ${String(level)}` }),
      ).toHaveCount(1);
    }
    // The table and the code block go on over a page, each in two parts or more.
    await expect.poll(() => content(page).locator('table').count()).toBeGreaterThan(1);
    await expect.poll(() => content(page).locator('pre').count()).toBeGreaterThan(1);
    await expect(content(page).locator('[data-section-name]')).not.toHaveCount(0);
  });

  test('DOCE-TEMPLATE-EDITOR-1.8 DOCE-TEMPLATES-8.2 spaces the preview by the template on its first load', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    await page.getByRole('button', { name: 'Preview the template' }).click();
    const heading = content(page).locator('h2', { hasText: 'Heading 2' });
    await expect(heading).toHaveCount(1);
    const margins = (locator: ReturnType<typeof content>) =>
      locator.evaluate((element) => {
        const computed = getComputedStyle(element);
        return [computed.marginTop, computed.marginBottom];
      });
    const css = (locator: ReturnType<typeof content>, name: string) =>
      locator.evaluate(
        (element, property) => getComputedStyle(element).getPropertyValue(property),
        name,
      );
    // The pages may still be drawn again as they settle, which replaces their blocks, so each
    // reading is polled: a block read while it is replaced has no computed style.
    // The base template's spacing, in CSS pixels: a heading 2 at 14pt and 7pt, a paragraph at 0pt
    // and 6pt, and a list at 0pt and 6pt.
    const paragraph = heading.locator('xpath=following-sibling::p[1]');
    await expect.poll(() => margins(heading)).toEqual(['18.6667px', '9.33333px']);
    await expect.poll(() => margins(paragraph)).toEqual(['0px', '8px']);
    const list = content(page).locator('.pm-page-content > ul').first();
    await expect.poll(() => margins(list)).toEqual(['0px', '8px']);
    // Its typography and list metrics: a heading 2 of 20px, text of 12px, a list indented 24pt.
    await expect.poll(() => css(heading, 'font-size')).toBe('20px');
    await expect.poll(() => css(paragraph, 'font-size')).toBe('12px');
    await expect.poll(() => css(list, 'padding-left')).toBe('32px');
  });

  test('DOCE-TEMPLATE-EDITOR-2.1 DOCE-TEMPLATE-EDITOR-2.3 DOCE-TEMPLATE-EDITOR-2.4 renames, moves and deletes a section, the scope following it by name', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    const add = settings.getByRole('button', { name: 'Add a section' });
    await add.click();
    const name = settings.getByRole('textbox', { name: 'Section name' });
    await name.fill('Annex A');
    await name.press('Enter');
    await expect(name).toHaveValue('annex_a');
    // Adding from a section adds after it, and a taken name is refused.
    await add.click();
    await name.fill('annex_a');
    await name.press('Enter');
    await expect(settings.getByText('Another section has this name.')).toBeVisible();
    await name.fill('Annex B');
    await name.press('Enter');
    await settings.getByRole('button', { name: 'Move the section earlier' }).click();
    // The scope stays on the moved section.
    await expect(name).toHaveValue('annex_b');
    await page.getByLabel('Show as JSON').check();
    const json = templateJson(page);
    await expect
      .poll(async () => {
        const text = (await json.textContent()) ?? '';
        return [...text.matchAll(/"name": "(annex_\w)"/g)].map((match) => match[1]);
      })
      .toEqual(['annex_b', 'annex_a']);
    await page.getByLabel('Show as JSON').uncheck();
    // Deleting asks first.
    await settings.getByRole('button', { name: 'Delete the section' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('annex_b');
    await dialog.getByRole('button', { name: 'Delete the section' }).click();
    await expect(settings).toHaveAttribute('data-scope', 'document');
    await page.getByLabel('Show as JSON').check();
    await expect(json).not.toContainText('annex_b');
    await expect(json).toContainText('annex_a');
  });

  test('DOCE-TEMPLATE-EDITOR-2.2 edits a host setting in an extension slot', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const folder = panel(page).first().getByRole('textbox', { name: 'Folder' });
    await folder.fill('Reports');
    await folder.press('Enter');
    await page.getByLabel('Show as JSON').check();
    await expect(templateJson(page)).toContainText('"folder": "Reports"');
  });

  test('DOCE-TEMPLATE-EDITOR-2.2 DOCE-EDITOR-1.3 lays the preview out again only for a setting that reaches the page', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    // The layouts after the change reaches the editor and its pages settle.
    const layouts = () =>
      page.evaluate(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 300);
        });
        await window.templateEditorLab?.whenSettled();
        return window.templateEditorLab?.layouts() ?? null;
      });
    const before = await layouts();
    expect(before).toBeGreaterThan(0);
    await commit(panel(page).first().getByRole('textbox', { name: 'Name' }).first(), 'Renamed');
    await commit(panel(page).first().getByRole('textbox', { name: 'Folder' }), 'Reports');
    await page.getByLabel('Show as JSON').check();
    await expect(templateJson(page)).toContainText('"name": "Renamed"');
    await expect(templateJson(page)).toContainText('"folder": "Reports"');
    expect(await layouts()).toBe(before);
    await commit((await card(page, 'Paragraph')).getByRole('textbox', { name: 'Size' }), '12');
    await expect.poll(() => style(page, 'p', 'font-size')).toBe('16px');
    expect(await layouts()).toBeGreaterThan(before ?? 0);
  });

  test('DOCE-TEMPLATE-EDITOR-2.8 scrolls the preview to the section picked', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    for (const _ of [1, 2]) await settings.getByRole('button', { name: 'Add a section' }).click();
    await openSections(panel(page).first());
    await page.getByRole('button', { name: 'Preview the template' }).click();
    const last = content(page).locator('[data-section-name="section_2"]').first();
    await expect(last).toBeInViewport();
    await settings
      .getByRole('group', { name: /^Settings of/ })
      .getByRole('button', { name: /section_2/ })
      .click();
    await page.getByRole('option', { name: 'section_1' }).click();
    await expect(content(page).locator('[data-section-name="section_1"]').first()).toBeInViewport();
  });

  test('DOCE-LABS-3.1 follows the host options', async ({ lab, page }) => {
    await openLab(lab, page);
    await page.getByLabel('Parent fails to load').check();
    await expect(panel(page)).toContainText('The base template could not be loaded.');
    await page.getByLabel('Disable the template editor').check();
    await expect(panel(page).first().getByRole('textbox', { name: 'Name' })).toBeDisabled();
  });

  test('DOCE-SECTIONS-5.1 DOCE-PAGINATION-8.7 types in headers and footers, in a paragraph and a table cell, on the first and a later page', async ({
    lab,
    page,
  }) => {
    test.slow();
    await openLab(lab, page);
    // Each region holds a paragraph and a table of two cells.
    await page.getByRole('button', { name: 'Put a table in the header and footer' }).click();
    await expect(regions(page, 'footer').first().locator('td')).toHaveCount(2);
    await expect(page.locator('.de-document-editor')).toHaveAttribute(
      'data-layout-state',
      'settled',
    );
    const later = (await regions(page, 'footer').count()) - 1;
    expect(later).toBeGreaterThan(0);
    for (const kind of ['header', 'footer'] as const) {
      // A paragraph, on a later page and then on the first: every page shows the text.
      await typeInto(page, await clickRegion(page, { kind, page: later }), ' later');
      await typeInto(page, await clickRegion(page, { kind, page: 0 }), ' first');
      await expect
        .poll(() => regionTexts(page, kind))
        .toEqual(Array(later + 1).fill(expect.stringMatching(/ later first/)));
      // A table cell, on the first page and then on a later one.
      const first = await clickRegion(page, { kind, page: 0, block: 'td', last: false });
      await typeInto(page, first, 'Cell one');
      await typeInto(page, await clickRegion(page, { kind, page: later, block: 'td' }), 'Cell two');
      for (const index of [0, later]) {
        for (const value of ['Cell one', 'Cell two']) {
          const cells = regions(page, kind).nth(index).locator('td', { hasText: value });
          await expect(cells).toHaveCount(1);
        }
      }
    }
  });
});

// A host option of the lab, by its label.
const hostOption = (page: Page, name: string) =>
  page.getByRole('group', { name: 'Host options' }).getByRole('checkbox', { name });

test.describe('template editor lab host options', () => {
  test('DOCE-TEMPLATE-EDITOR-2.6 DOCE-LABS-3.1 says under the id why the host cannot save, and focuses it', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    await hostOption(page, 'Never saved').check();
    const settings = panel(page).first();
    const id = settings.getByRole('textbox', { name: 'Id', exact: true });
    await id.fill('');
    await id.press('Enter');
    const save = page.getByRole('button', { name: 'Save the template' });
    await save.click();
    await expect(settings.getByText('Give the template an id before saving it.')).toBeVisible();
    await expect(id).toBeFocused();
    await id.fill('Quarterly report');
    await id.press('Enter');
    await expect(id).toHaveValue('Quarterly_report');
    await expect(settings.getByText('Give the template an id before saving it.')).toBeHidden();
    await save.click();
    await expect(page.getByRole('status', { name: 'Template report' })).toHaveText(
      'Saved Quarterly_report',
    );
  });

  test('DOCE-TEMPLATE-EDITOR-1.13 DOCE-LABS-3.1 reports its drafts to the host as pending, invalid and clean', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const drafts = page.getByRole('status', { name: 'Drafts' });
    await expect(drafts).toHaveText('clean');
    const tables = await openSection(panel(page).first(), 'Tables');
    const padding = tables.getByRole('textbox', { name: 'Cell padding' });
    await padding.fill('6pt');
    await expect(drafts).toHaveText('pending');
    await padding.fill('-2pt');
    await expect(drafts).toHaveText('invalid');
    await padding.press('Escape');
    await expect(drafts).toHaveText('clean');
    await padding.fill('6pt');
    await padding.press('Enter');
    await expect(drafts).toHaveText('clean');
    await expect(padding).toHaveValue('6pt');
  });

  test('DOCE-TEMPLATE-EDITOR-1.7 DOCE-LABS-3.1 offers the host’s code fonts in the code font field', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const code = await openSection(panel(page).first(), 'Code blocks');
    const text = code.locator('.ui-property-card', {
      has: page.getByRole('button', { name: /^Text\b/ }),
    });
    await text
      .getByRole('button', { name: /^Text\b/ })
      .first()
      .click();
    await text.getByRole('button', { name: /Font$/ }).click();
    const options = page.getByRole('listbox').getByRole('option');
    await expect(options.filter({ hasText: /^Cousine$/ })).toHaveCount(1);
    await expect(options.filter({ hasText: /^Courier New$/ })).toHaveCount(1);
    // The default monospace list is not offered.
    await expect(options.filter({ hasText: /^Consolas$/ })).toHaveCount(0);
    await options.filter({ hasText: /^Cousine$/ }).click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
  });

  test('DOCE-TEMPLATE-EDITOR-2.1 DOCE-TEMPLATE-EDITOR-3.10 DOCE-LABS-3.1 leaves the scope to the editor and hides its picker', async ({
    lab,
    page,
  }) => {
    await openLab(lab, page);
    const settings = panel(page).first();
    const add = settings.getByRole('button', { name: 'Add a section' });
    const name = settings.getByRole('textbox', { name: 'Section name' });
    await add.click();
    await add.click();
    // The lab holds the scope, which follows each section added.
    await expect(name).toHaveValue('section_2');
    // Left to the editor, the scope starts at the first section (`defaultScope`).
    await hostOption(page, 'Editor holds the scope, from the first section').check();
    await expect(panel(page).first()).toHaveAttribute('data-scope', 'section');
    await expect(panel(page).first().getByRole('textbox', { name: 'Section name' })).toHaveValue(
      'section_1',
    );
    // A host that draws the scopes itself hides the picker and the section actions.
    await hostOption(page, 'Hide the scope picker').check();
    await expect(panel(page).first().getByRole('button', { name: 'Add a section' })).toBeHidden();
    await expect(
      panel(page)
        .first()
        .getByRole('heading', { name: /^Settings of/ }),
    ).toBeHidden();
    await hostOption(page, 'Hide the scope picker').uncheck();
    await expect(panel(page).first().getByRole('button', { name: 'Add a section' })).toBeVisible();
  });
});
