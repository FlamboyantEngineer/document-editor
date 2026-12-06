import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.js';

declare global {
  interface Window {
    keptSheets: Element[];
  }
}

const content = (page: Page) => page.locator('.de-document-editor__content');
const margin = (page: Page) => page.getByRole('list', { name: 'Comments' });

test.describe('full editor lab', () => {
  test('DOCE-LABS-3.2 brings comments, suggestions, proofing, find and the host together', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    // The comment thread in the margin, and the suggestion in the text.
    await expect(margin(page)).toContainText('Does normal operation include start-up?');
    await expect(content(page).locator('ins', { hasText: 'each' })).toHaveCount(1);
    // The two proofers' issues, counted in the status bar.
    await expect(page.locator('.de-document-editor__proofing-status')).toHaveText('3 issues');
    // Suggesting turns typing into a suggestion by the writer.
    await page.getByLabel('Suggesting', { exact: true }).check();
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' plan');
    await expect(content(page).locator('h1 ins', { hasText: 'plan' })).toHaveCount(1);
    // Find in the document.
    await page.keyboard.press('ControlOrMeta+f');
    await page
      .getByRole('searchbox', { name: 'Find in document' })
      .or(page.getByRole('textbox', { name: 'Find in document' }))
      .fill('Maintenance');
    await expect
      .poll(() => content(page).locator('[data-search-match]').count())
      .toBeGreaterThan(0);
    // The host's own toolbar item and the agent.
    await expect(
      page.getByRole('toolbar', { name: 'Formatting' }).locator('[data-item="insert-date"]'),
    ).toHaveCount(1);
    await page.getByRole('button', { name: 'Rewrite a phrase' }).click();
    await expect(content(page).locator('ins', { hasText: 'operating state' })).toHaveCount(1);
  });

  test('DOCE-EDITOR-5.8 keeps the status bar on one line from 320 px, moving items to its more popover', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const status = page.getByRole('group', { name: 'Document status' });
    const shown = () =>
      status
        .locator('.de-document-editor__status-item')
        .evaluateAll((items) => items.map((item) => item.getAttribute('data-status') ?? undefined));
    // The bar's items: everything at a wide window.
    await expect.poll(shown).toEqual(['page', 'words', 'proofing', 'mode', 'zoom']);
    const more = status.getByRole('button', { name: 'More status' });
    await expect(more).toHaveCount(0);
    // Narrower, they give way in order, and the bar stays one line inside the editor.
    const expected = [
      [700, ['page', 'mode', 'zoom']],
      [560, ['page', 'mode', 'zoom']],
      [380, ['page', 'mode']],
      [320, ['page', 'mode']],
    ] as const;
    for (const [width, items] of expected) {
      await page.setViewportSize({ width, height: 760 });
      await expect.poll(shown, `items at ${width} px`).toEqual(items);
      await expect(async () => {
        const fit = await page.evaluate(() => {
          const root = document.querySelector('.de-document-editor');
          const bar = document.querySelector('.de-document-editor__status-bar');
          return {
            root: root && root.scrollWidth - root.clientWidth,
            bar: bar && bar.scrollWidth - bar.clientWidth,
            height: bar?.getBoundingClientRect().height,
          };
        });
        expect(fit.root, `editor overflow at ${width} px`).toBe(0);
        expect(fit.bar, `bar overflow at ${width} px`).toBe(0);
        expect(fit.height, `bar height at ${width} px`).toBeLessThan(34);
      }).toPass();
    }
    // The items that gave way work from the popover.
    await more.click();
    const overflow = page.locator('.de-document-editor__status-overflow');
    await expect(overflow.locator('[data-status="words"]')).toContainText(/[\d,]+ words/);
    await expect(overflow.locator('.de-document-editor__proofing-status')).toHaveText('3 issues');
    await overflow.getByRole('button', { name: 'Zoom in' }).click();
    await expect(overflow.getByText('125%')).toBeVisible();
    await page.keyboard.press('Escape');
    // Wide again, every item comes back and the button goes.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(shown).toEqual(['page', 'words', 'proofing', 'mode', 'zoom']);
    await expect(more).toHaveCount(0);
  });

  test('DOCE-EDITOR-6.9 exports a snapshot of the pages for printing', async ({ lab, page }) => {
    await lab.open('full-editor');
    const pages = await content(page).locator('.pm-page').count();
    await page.getByRole('button', { name: 'Export a snapshot' }).click();
    await expect(
      page
        .getByRole('status', { name: 'Snapshot' })
        .or(page.locator('output[aria-label="Snapshot"]')),
    ).toHaveText(`${String(pages)} pages`);
  });

  test('DOCE-AUTOMATION-3.3 offers the provider completion after a pause, taken with Tab', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Recovery takes');
    // The offer is drawn word by word.
    await expect
      .poll(() => content(page).locator('.de-inline-completion').allTextContents())
      .toEqual([' less ', 'than ', 'one ', 'second.']);
    await page.keyboard.press('Tab');
    await expect(content(page).locator('.de-inline-completion')).toHaveCount(0);
    await expect(
      content(page).locator('p', { hasText: 'Recovery takes less than one second.' }),
    ).toHaveCount(1);
  });

  test('DOCE-AUTOMATION-3.5 DOCE-AUTOMATION-3.9 credits a taken completion to the writer marked as generated, and turns off from the toolbar', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Recovery takes');
    await expect(content(page).locator('.de-inline-completion').first()).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(
      content(page).locator('span[data-au="ada"][data-ai="lab-completion"]', {
        hasText: 'less than one second.',
      }),
    ).toHaveCount(1);
    const toggle = page
      .getByRole('toolbar', { name: 'Formatting' })
      .locator('[data-item="inline-completion"]');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await content(page).locator('p', { hasText: 'Recovery takes less' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Recovery takes');
    await page.waitForTimeout(600);
    await expect(content(page).locator('.de-inline-completion')).toHaveCount(0);
  });

  test('DOCE-FORMAT-6.2 pastes word processor lists as lists', async ({ lab, page }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    const html = [
      '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body>',
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">1.<span> </span></span><![endif]>Charge<o:p></o:p></p>',
      '<p class="MsoListParagraph" style="mso-list:l0 level1 lfo1"><![if !supportLists]><span style="mso-list:Ignore">2.<span> </span></span><![endif]>Discharge<o:p></o:p></p>',
      '</body></html>',
    ].join('');
    await content(page).evaluate((element, markup) => {
      const data = new DataTransfer();
      data.setData('text/html', markup);
      data.setData('text/plain', 'Charge Discharge');
      const target = element.querySelector('[contenteditable="true"]') ?? element;
      target.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, html);
    const list = content(page).locator('ol', { hasText: 'Discharge' });
    await expect(list.locator('li')).toHaveCount(2);
    await expect(content(page)).not.toContainText('mso');
  });

  test('DOCE-EDITOR-6.10 tells the host the suggestions as they change', async ({ lab, page }) => {
    await lab.open('full-editor');
    const report = page.locator('output[aria-label="Host report"]');
    await expect(report).toContainText('1 suggestions');
    await page.getByLabel('Suggesting', { exact: true }).check();
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' plan');
    await expect(report).toContainText('2 suggestions');
  });

  test('DOCE-EDITOR-6.1 tells the host a comment is a review change, not a suggestion', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const report = page.locator('output[aria-label="Host report"]');
    await expect(report).toContainText('blocks measured');
    await expect(report).not.toContainText('review changes');
    await page.getByLabel('Suggesting', { exact: true }).check();
    await page.getByRole('button', { name: 'Comment on a sentence' }).click();
    await expect(page.locator('output[aria-label="Agent report"]')).toContainText('Commented on');
    await expect(report).toContainText('1 review changes');
    await expect(report).toContainText('1 suggestions');
    // A thread started in the margin is a review change too.
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('ControlOrMeta+Alt+m');
    const composer = margin(page).getByRole('textbox', { name: 'Add a comment' });
    await expect(composer).toBeFocused();
    await page.keyboard.type('Which timing?');
    await margin(page)
      .getByRole('group', { name: 'Comment thread' })
      .filter({ has: page.getByRole('textbox', { name: 'Add a comment' }) })
      .getByRole('button', { name: 'Comment' })
      .click();
    await expect(content(page).locator('h1 mark[data-comment-id]')).toHaveText('Timing');
    await expect(report).toContainText('2 review changes');
    await expect(report).toContainText('1 suggestions');
  });

  test('DOCE-COLLAB-3.2 shows who wrote what while asked', async ({ lab, page }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Written by Ada');
    const written = content(page).locator('p', { hasText: 'Written by Ada' });
    await expect(written.locator('[data-author-slot]')).toHaveCount(0);
    await page.getByLabel('Authorship').check();
    await expect(page.locator('.de-document-editor')).toHaveAttribute('data-authorship', 'true');
    await expect(written.locator('[data-author="ada"]')).toHaveCount(1);
    await page.getByLabel('Authorship').uncheck();
    await expect(written.locator('[data-author-slot]')).toHaveCount(0);
  });

  test('DOCE-COLLAB-3.2 DOCE-COLLAB-3.1 tints each writer apart and stripes generated text, without drawing the pages again', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Power' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Written by Ada');
    // Keep the page elements: the same ones must stay while authorship shows and hides. (A
    // property, not an attribute, which the editor would take for a change to its pages.)
    const sheets = content(page).locator('.pm-page');
    const kept = await sheets.evaluateAll((all) => {
      Object.assign(window, { keptSheets: all });
      return all.length;
    });
    await page.getByLabel('Authorship').check();
    const look = (selector: string) =>
      content(page)
        .locator(selector)
        .first()
        .evaluate((element) => {
          const style = getComputedStyle(element);
          return { tint: style.backgroundColor, stripes: style.backgroundImage };
        });
    const ada = await look('[data-author="ada"]');
    const grace = await look('[data-author="grace"]');
    const generated = await look('[data-author-source="generated"]');
    for (const each of [ada, grace]) expect(each.tint).not.toBe('rgba(0, 0, 0, 0)');
    expect(ada.tint).not.toBe(grace.tint);
    expect(ada.stripes).toBe('none');
    expect(generated.stripes).toContain('repeating-linear-gradient');
    await expect(content(page).locator('[data-author-source="generated"]')).toHaveText(
      'The agent drafted this sentence.',
    );
    await page.getByLabel('Authorship').uncheck();
    await expect(content(page).locator('[data-author-slot]')).toHaveCount(0);
    await expect(content(page).locator('[data-author-source]')).toHaveCount(0);
    const same = await sheets.evaluateAll((all) => {
      const before = window.keptSheets;
      return all.filter((sheet) => before.includes(sheet)).length;
    });
    expect(same).toBe(kept);
  });

  test('DOCE-EDITOR-4.8 DOCE-OBJECTS-4.3 runs the host scripts into their blocks', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    // Opening runs nothing: the block shows the output saved with the document.
    const blocks = content(page).locator('.script-block');
    const status = blocks.first();
    await expect(status.locator('.script-output')).toHaveText('Status: saved with the document.');
    // A block that produced nothing says so.
    const chart = blocks.nth(1);
    await expect(chart.locator('[data-script-message="empty"]')).toBeVisible();
    // The writer cannot edit the output.
    await status.locator('.script-output p').click();
    await page.keyboard.type('xyz');
    await expect(status).not.toContainText('xyz');
    // Running every script puts the outputs in; the one that fails says why, on its block and in
    // a banner, and keeps what it showed.
    await status.locator('.script-output p').click({ button: 'right' });
    await page.getByRole('menu').last().getByRole('menuitem', { name: 'Run all scripts' }).click();
    await expect(status.locator('.script-output')).toContainText(/^Status: \d+ blocks\.$/);
    await expect(chart.locator('[data-script-message="error"]')).toHaveText(
      'Not a statement the lab knows: render.chart()',
    );
    await expect(page.locator('[data-banner="script-error"]')).toContainText('Script error:');
    await expect(page.locator('[data-banner="scripts-running"]')).toHaveCount(0);
    // A script inserted from the toolbar runs at once.
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.getByRole('toolbar', { name: 'Formatting' }).locator('[data-item="script"]').click();
    const dialog = page.getByRole('dialog');
    const source = dialog.getByRole('textbox', { name: 'Script' });
    await source.fill('render.paragraph("Summary: ${document.blocks} blocks.")');
    await dialog.getByRole('button', { name: 'Apply and run' }).click();
    const summary = content(page).locator('.script-block', { hasText: 'Summary:' });
    await expect(summary.locator('.script-output')).toContainText(/^Summary: \d+ blocks\.$/);
    // The context menu edits a script; a problem the host's check finds keeps it from applying.
    await summary.locator('.script-output p').click({ button: 'right' });
    await page.getByRole('menu').last().getByRole('menuitem', { name: 'Edit script…' }).click();
    await source.fill('render.table()');
    await expect(dialog.getByText(/Not a statement the lab knows/).first()).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Apply and run' })).toBeDisabled();
    // A check that fails says so, and leaves the script free to apply (DOCE-HOST-1.29).
    await source.fill('checker.offline()');
    await expect(dialog.getByText('The script could not be checked.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Apply and run' })).toBeEnabled();
  });

  test('DOCE-EDITOR-4.9 previews, completes and documents a script in its editor', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.getByRole('toolbar', { name: 'Formatting' }).locator('[data-item="script"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const source = dialog.getByRole('textbox', { name: 'Script' });
    // The names after an object's dot complete.
    await source.fill('render.');
    await source.press('End');
    await page.keyboard.press('Control+Space');
    await expect(page.getByRole('option', { name: /paragraph/ }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    // The preview runs the script on asking, without changing the document.
    await source.fill('render.heading("Preview heading", 2)');
    await expect(dialog.getByText('Refresh the preview to run the script.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Refresh preview' }).click();
    await expect(dialog.locator('h2', { hasText: 'Preview heading' })).toBeVisible();
    // The document's own content comes first; the preview's is in the dialog.
    await expect(content(page).first().locator('h2', { hasText: 'Preview heading' })).toHaveCount(
      0,
    );
    // The preview draws the output as the editor does: an equation typeset.
    await source.fill('render.equation("x^2")');
    await dialog.getByRole('button', { name: 'Refresh preview' }).click();
    await expect(dialog.locator('.de-math[data-state="ready"] math')).toBeVisible();
    // The reference lists the names a script can use, by object.
    await dialog.getByRole('tab', { name: 'Reference' }).click();
    await expect(dialog.getByText('render.heading(text, level)')).toBeVisible();
    await dialog.getByRole('searchbox', { name: 'Filter the reference' }).fill('blocks');
    await expect(dialog.getByText('render.heading(text, level)')).toBeHidden();
    await expect(dialog.getByText('How many blocks the document holds.')).toBeVisible();
  });

  test("DOCE-EDITOR-4.10 lines up each menu's labels and opens the find bar at Replace from Edit", async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await content(page).locator('p').filter({ hasText: 'Each requirement names' }).first().click();
    const menubar = page.getByRole('menubar');
    // Where each item's label text starts, for the menu open.
    const starts = () =>
      page
        .getByRole('menu')
        .last()
        .locator('.ui-menu-item__label')
        .evaluateAll((labels) =>
          labels.map((label) => {
            const range = document.createRange();
            range.selectNodeContents(label);
            return Math.round(range.getBoundingClientRect().left);
          }),
        );
    for (const name of ['Edit', 'Insert', 'Format', 'View', 'Tools']) {
      await menubar.getByRole('menuitem', { name }).click();
      const shown = await starts();
      expect(shown.length, name).toBeGreaterThan(2);
      expect(new Set(shown).size, `${name} starts its labels at ${shown.join(', ')}`).toBe(1);
      await page.keyboard.press('Escape');
    }
    await menubar.getByRole('menuitem', { name: 'Edit' }).click();
    const edit = page.getByRole('menu').last();
    for (const label of ['Cut', 'Copy', 'Paste', 'Paste as plain text'])
      await expect(
        edit.getByRole('menuitem', { name: new RegExp(`^${label} Control`) }),
      ).toHaveCount(1);
    await edit.getByRole('menuitem', { name: /^Replace in document/ }).click();
    await expect(page.getByRole('textbox', { name: 'Replace with' })).toBeFocused();
  });

  test('DOCE-EDITOR-4.10 offers the editor commands and the host File menu in a menubar', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await expect(menubar.getByRole('menuitem')).toHaveText([
      'File',
      'Edit',
      'View',
      'Insert',
      'Format',
      'Tools',
    ]);
    // Format runs the toolbar's commands.
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('Bold words');
    await page.keyboard.press('Shift+Home');
    await menubar.getByRole('menuitem', { name: 'Format' }).click();
    await page.getByRole('menuitem', { name: 'Bold' }).click();
    await expect(content(page).locator('strong', { hasText: 'Bold words' })).toHaveCount(1);
    // View switches the layout; the host's File menu saves.
    await menubar.getByRole('menuitem', { name: 'View' }).click();
    await page.getByRole('menuitem', { name: 'Zoom in' }).click();
    await expect(page.locator('.de-document-editor__zoom')).toContainText('125');
    await menubar.getByRole('menuitem', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'Save' }).click();
    await expect(page.getByRole('status', { name: 'Host feedback' })).toHaveText('Saved');
  });

  test("DOCE-EDITOR-4.10 inserts a link, a symbol and the host's items from Insert, and formats code from Format", async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const paragraph = content(page)
      .locator('p')
      .filter({ hasText: 'Each requirement names' })
      .first();
    await paragraph.click();
    await page.keyboard.press('End');
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await menubar.getByRole('menuitem', { name: 'Insert' }).click();
    const insert = page.getByRole('menu').last();
    // The table is named once, by its menu; its key shows beside it.
    await expect(insert.getByRole('menuitem', { name: /^Table Control Alt T/ })).toHaveCount(1);
    for (const name of [/^Link/, /^Symbol…/, /^Insert date/])
      await expect(insert.getByRole('menuitem', { name })).toHaveCount(1);
    // The symbol picker opens as a dialog and inserts the character picked.
    await insert.getByRole('menuitem', { name: /^Symbol…/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Symbol' });
    await dialog
      .getByRole('row', { name: 'Section sign', exact: true })
      .getByRole('gridcell')
      .click();
    await expect(dialog).toBeHidden();
    await expect(paragraph).toContainText('§');
    // Format offers inline code and clearing the formats, and no link, which Insert offers.
    await menubar.getByRole('menuitem', { name: 'Format' }).click();
    const format = page.getByRole('menu').last();
    await expect(format.getByRole('menuitem', { name: /^Inline code Control Alt I/ })).toHaveCount(
      1,
    );
    await expect(format.getByRole('menuitem', { name: /^Clear formatting/ })).toHaveCount(1);
    await expect(format.getByRole('menuitem', { name: /^Link/ })).toHaveCount(0);
  });

  test('DOCE-EDITOR-4.12 DOCE-EDITOR-4.4 switches the editing mode and the markup', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const root = page.locator('.de-document-editor');
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await toolbar.locator('[data-item="mode"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Suggesting' }).click();
    await expect(root).toHaveAttribute('data-suggesting', 'true');
    await expect(page.getByLabel('Suggesting', { exact: true })).toBeChecked();
    await toolbar.locator('[data-item="mode"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Reading' }).click();
    await expect(root).toHaveAttribute('data-mode', 'reading');
    await toolbar.locator('[data-item="mode"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Editing' }).click();
    await expect(root).toHaveAttribute('data-mode', 'authoring');
    // A mode the host does not offer now is disabled, saying why.
    await page.getByLabel('Restrict editing').check();
    await toolbar.locator('[data-item="mode"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Suggesting' }).click();
    await toolbar.locator('[data-item="mode"]').click();
    const editing = page.getByRole('menuitemcheckbox', { name: /Editing/ });
    await expect(editing).toBeDisabled();
    await expect(editing).toContainText('The host lets this writer only suggest');
    await page.keyboard.press('Escape');
    // The markup control, from no markup to inline.
    await toolbar.locator('[data-item="markup"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Change bars' }).click();
    await expect(root).toHaveAttribute('data-markup', 'simple');
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await menubar.getByRole('menuitem', { name: 'View' }).click();
    await page.getByRole('menuitem', { name: 'Markup' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'No markup' }).click();
    await expect(root).toHaveAttribute('data-markup', 'final');
  });

  test('DOCE-EDITOR-4.13 DOCE-EDITOR-4.14 lays out columns and says why a control is off', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await toolbar.getByRole('button', { name: 'Layout' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Three columns' }).click();
    await expect(content(page).locator('[data-layout-preset="thirds"]')).toHaveCount(1);
    await toolbar.getByRole('button', { name: 'Layout' }).click();
    await page.getByRole('menuitem', { name: 'Remove the layout section' }).click();
    await expect(content(page).locator('[data-layout-preset="thirds"]')).toHaveCount(0);
    // In a locked paragraph, a control stays focusable and says why it is off.
    await content(page).getByText('Locked by its workflow state').click();
    const bold = toolbar.getByRole('button', { name: 'Bold' });
    await expect(bold).toBeDisabled();
    await bold.hover();
    await expect(page.getByRole('tooltip')).toContainText('This part of the document is locked');
  });

  test('DOCE-EDITOR-4.32 shows only what can apply while reading, and switches back from the status bar', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const root = page.locator('.de-document-editor');
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await expect(toolbar.getByRole('button', { name: 'Bold' })).toBeVisible();
    await expect(menubar.getByRole('menuitem', { name: 'Format' })).toBeVisible();
    await toolbar.locator('[data-item="mode"]').click();
    await page.getByRole('menuitemcheckbox', { name: 'Reading' }).click();
    await expect(root).toHaveAttribute('data-mode', 'reading');
    await expect(toolbar.getByRole('button', { name: 'Bold' })).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Undo' })).toHaveCount(0);
    await expect(menubar.getByRole('menuitem', { name: 'Format' })).toHaveCount(0);
    await expect(menubar.getByRole('menuitem', { name: 'View' })).toBeVisible();
    await expect(toolbar.locator('[data-item="mode"]')).toBeVisible();
    // The status bar's mode is the way back.
    const status = page.getByRole('group', { name: 'Document status' });
    await status.getByRole('button', { name: /Reading/ }).click();
    await page.getByRole('menuitemcheckbox', { name: /Editing/ }).click();
    await expect(root).toHaveAttribute('data-mode', 'authoring');
    await expect(toolbar.getByRole('button', { name: 'Bold' })).toBeVisible();
    await expect(menubar.getByRole('menuitem', { name: 'Format' })).toBeVisible();
  });

  test('DOCE-EDITOR-4.15 DOCE-EDITOR-4.16 scrolls the toolbar and opens the host dialogs', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    await expect(page.locator('.de-document-editor__toolbar')).toHaveAttribute(
      'data-overflow',
      'scroll',
    );
    await content(page).locator('h1', { hasText: 'Timing' }).click();
    await page.keyboard.press('End');
    await page.getByRole('button', { name: 'Insert note' }).click();
    const dialog = page.getByRole('dialog', { name: 'Note' });
    await expect(dialog.getByRole('textbox', { name: 'Note' })).toHaveValue('Check');
    await dialog.getByRole('button', { name: 'Insert' }).click();
    await expect(content(page).locator('h1', { hasText: 'Note: Check' })).toHaveCount(1);
    await expect(content(page)).toBeFocused();
  });

  test('DOCE-COMMENTS-3.5 keeps each card beside its own page, portrait or landscape', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    // The gap between a thread's page and its card, once both are in view.
    const gap = async (quote: string) => {
      const mark = content(page).locator('mark[data-comment-id]', { hasText: quote });
      await mark.scrollIntoViewIfNeeded();
      const card = margin(page)
        .locator(':scope > [role="listitem"]')
        .filter({ hasText: quote })
        .locator('.de-document-comments__card');
      await expect(card).toBeVisible();
      const edge = await mark.evaluate(
        (element) => element.closest('.pm-page')?.getBoundingClientRect().right ?? 0,
      );
      return { edge, start: (await card.boundingBox())?.x ?? 0 };
    };
    await expect
      .poll(async () => {
        const { edge, start } = await gap('landscape pages');
        return Math.round(start - edge);
      })
      .toBe(20);
    const landscape = await gap('landscape pages');
    await expect
      .poll(async () => {
        const { edge, start } = await gap('portrait pages again');
        return Math.round(start - edge);
      })
      .toBe(20);
    const portrait = await gap('portrait pages again');
    expect(landscape.edge - portrait.edge).toBeGreaterThan(100);
    // Markers instead of cards, each opening its card.
    await page.getByLabel('Comment markers').check();
    const markers = margin(page).getByRole('button', { name: /annotation|comment|\d/i });
    await expect(markers.first()).toBeVisible();
    await expect(margin(page).getByText('This card sits beside the landscape page')).toHaveCount(0);
  });

  test('DOCE-EDITOR-4.30 leaves the document menu to the menubar, and DOCE-EDITOR-4.3 keeps the document usable while the table grid is open', async ({
    lab,
    page,
  }) => {
    await lab.open('full-editor');
    const toolbar = page.getByRole('toolbar', { name: 'Formatting' });
    // The menubar's Tools and File menus hold what the document menu would.
    await expect(toolbar.getByRole('button', { name: 'Document menu' })).toHaveCount(0);
    const menubar = page.getByRole('menubar', { name: 'Menu' });
    await menubar.getByRole('menuitem', { name: 'Tools' }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Run all scripts' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Update all references' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    const heading = content(page).locator('h1', { hasText: 'Timing' });
    await heading.click();
    await toolbar.getByRole('button', { name: 'Insert table' }).click();
    await expect(page.getByRole('dialog', { name: 'Insert table' })).toBeVisible();
    // A press elsewhere in the document closes the grid and still places the caret there.
    const paragraph = content(page).locator('p', { hasText: 'Maintenance' }).first();
    await paragraph.click();
    await expect(page.getByRole('dialog', { name: 'Insert table' })).toHaveCount(0);
    await page.keyboard.press('End');
    await page.keyboard.type(' grid');
    await expect(content(page).locator('p', { hasText: 'Maintenance' }).first()).toContainText(
      ' grid',
    );
    await expect(heading).not.toContainText('grid');
  });
});
